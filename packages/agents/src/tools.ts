import fs from 'node:fs';
import path from 'node:path';
import type { LlmTool, LlmToolCall, ToolResult } from '@shipyard/shared';
import { newId, nowIso, tail } from '@shipyard/shared';
import type { LocalGit } from '@shipyard/git';
import { commandSummary, type RunCommandResult, type SandboxDriver } from '@shipyard/sandbox';
import type { ShipyardStore } from '@shipyard/store';
import type { EventBus } from '@shipyard/shared';
import { fetchIssue } from './web.js';

export interface ToolContext {
  taskId: string;
  repositoryId: string | null;
  workspace: string;
  artifactsDir: string;
  sandbox: SandboxDriver;
  git: LocalGit;
  store: ShipyardStore;
  bus: EventBus;
  agentRunId: string | null;
  signal?: AbortSignal;
  maxFileBytes?: number;
  maxSearchResults?: number;
}

export interface ToolRegistryOptions {
  allowedTools?: string[];
  readOnly?: boolean;
}

interface RegisteredTool {
  definition: LlmTool;
  mutating?: boolean;
  handler: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', '.next', '.turbo', '__pycache__', '.venv', 'venv']);

/** Workspace-scoped tools exposed to models. Every call is persisted and streamed. */
export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();
  private readonly allowed: Set<string> | null;
  private readonly readOnly: boolean;

  constructor(private readonly ctx: ToolContext, options: ToolRegistryOptions = {}) {
    this.readOnly = options.readOnly ?? false;
    this.allowed = options.allowedTools ? new Set(options.allowedTools) : null;
    for (const tool of buildTools()) this.tools.set(tool.definition.name, tool);
  }

  definitions(): LlmTool[] {
    return [...this.tools.values()]
      .filter((tool) => !this.allowed || this.allowed.has(tool.definition.name))
      .map((tool) => tool.definition);
  }

  has(name: string): boolean {
    return this.tools.has(name) && (!this.allowed || this.allowed.has(name));
  }

  async execute(call: LlmToolCall): Promise<ToolResult> {
    const started = Date.now();
    const tool = this.tools.get(call.name);
    if (!tool || (this.allowed && !this.allowed.has(call.name))) {
      const content = `Unknown or disallowed tool: ${call.name}. Available: ${this.definitions().map((definition) => definition.name).join(', ')}`;
      this.record(call, content, true, Date.now() - started);
      return { content, isError: true };
    }
    const args = call.arguments ?? {};
    this.ctx.bus.emit({
      type: 'tool.invoked',
      taskId: this.ctx.taskId,
      repositoryId: this.ctx.repositoryId,
      message: `${call.name}(${summarizeArgs(args)})`,
      data: { tool: call.name, args: redactArgs(args), callId: call.id },
    });
    try {
      if (this.readOnly && tool.mutating) throw new Error(`tool ${call.name} is not allowed in read-only mode`);
      const result = await withTimeout(tool.handler(args, this.ctx), 3_700_000, `tool ${call.name} timed out`);
      this.record(call, result.content, Boolean(result.isError), Date.now() - started);
      this.ctx.bus.emit({
        type: 'tool.result',
        taskId: this.ctx.taskId,
        repositoryId: this.ctx.repositoryId,
        level: result.isError ? 'warning' : 'info',
        message: `${call.name} ${result.isError ? 'failed' : 'completed'}`,
        data: { tool: call.name, isError: Boolean(result.isError), summary: tail(result.content, 12) },
      });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.record(call, message, true, Date.now() - started);
      this.ctx.bus.emit({
        type: 'tool.result',
        taskId: this.ctx.taskId,
        repositoryId: this.ctx.repositoryId,
        level: 'warning',
        message: `${call.name} failed: ${message}`,
        data: { tool: call.name, isError: true },
      });
      return { content: `Tool ${call.name} failed: ${message}`, isError: true };
    }
  }

  private record(call: LlmToolCall, content: string, isError: boolean, durationMs: number): void {
    try {
      this.ctx.store.insertToolInvocation({
        id: newId('tool'),
        taskId: this.ctx.taskId,
        agentRunId: this.ctx.agentRunId,
        tool: call.name,
        args: redactArgs(call.arguments ?? {}),
        resultSummary: content.slice(0, 2000),
        isError,
        durationMs,
        createdAt: nowIso(),
      });
    } catch {
      /* telemetry must never break an agent */
    }
  }
}

function buildTools(): RegisteredTool[] {
  return [
    {
      definition: {
        name: 'read_file',
        description: 'Read a UTF-8 text file from the task workspace. Returns numbered lines. Use start_line/end_line for large files.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Workspace-relative path' },
            start_line: { type: 'integer', description: 'First line (1-based)' },
            end_line: { type: 'integer', description: 'Last line (inclusive)' },
          },
          required: ['path'],
        },
      },
      handler: async (args, ctx) => readFile(ctx, args),
    },
    {
      definition: {
        name: 'list_files',
        description: 'List files and directories in the workspace, skipping dependency and build directories.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Subdirectory (default: workspace root)' },
            depth: { type: 'integer', description: 'Max depth, 1-5 (default 2)' },
            limit: { type: 'integer', description: 'Max entries (default 300)' },
          },
        },
      },
      handler: async (args, ctx) => listFiles(ctx, args),
    },
    {
      definition: {
        name: 'search',
        description: 'Search text files in the workspace for a literal string or regular expression. Returns path:line: text.',
        parameters: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Literal text, or a regex when regex=true' },
            path: { type: 'string', description: 'Subdirectory to search' },
            glob: { type: 'string', description: 'Optional extension filter such as ts,tsx or *.py' },
            regex: { type: 'boolean', description: 'Treat pattern as a regular expression' },
            case_sensitive: { type: 'boolean', description: 'Case sensitive search (default false)' },
            max_results: { type: 'integer', description: 'Maximum matches (default 100, max 300)' },
          },
          required: ['pattern'],
        },
      },
      handler: async (args, ctx) => searchFiles(ctx, args),
    },
    {
      definition: {
        name: 'fetch_url',
        description:
          'Retrieve an http(s) URL and return readable text. Use it for issue and pull-request links, bug reports, specs and documentation. GitHub and GitLab issue/PR URLs return the full description and comments through their APIs. Private and internal hosts are refused.',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Absolute http(s) URL' },
            max_chars: { type: 'integer', description: 'Maximum characters to return (default 20000, max 40000)' },
          },
          required: ['url'],
        },
      },
      handler: async (args, ctx) => fetchUrlTool(args, ctx),
    },
    {
      definition: {
        name: 'write_file',
        description: 'Create or overwrite a file in the workspace. Parent directories are created. Prefer edit_file for small changes.',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' }, content: { type: 'string' } },
          required: ['path', 'content'],
        },
      },
      mutating: true,
      handler: async (args, ctx) => writeFile(ctx, args),
    },
    {
      definition: {
        name: 'edit_file',
        description: 'Replace an exact text block in a file. old_text must match exactly once unless replace_all is true.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            old_text: { type: 'string' },
            new_text: { type: 'string' },
            replace_all: { type: 'boolean' },
          },
          required: ['path', 'old_text', 'new_text'],
        },
      },
      mutating: true,
      handler: async (args, ctx) => editFile(ctx, args),
    },
    {
      definition: {
        name: 'run_command',
        description: 'Run a shell command in the workspace sandbox. Use for tests, builds, linters and inspection. Never use it to push or publish.',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string' },
            timeout_seconds: { type: 'integer', description: 'Timeout, default 900' },
            purpose: { type: 'string', description: 'Why this command is needed' },
          },
          required: ['command'],
        },
      },
      mutating: true,
      handler: async (args, ctx) => runCommand(ctx, args),
    },
    {
      definition: {
        name: 'git_status',
        description: 'Show the working tree status and current branch.',
        parameters: { type: 'object', properties: {} },
      },
      handler: async (_args, ctx) => {
        const status = await ctx.git.status();
        return {
          content: `branch: ${status.branch}\nclean: ${status.clean}\n${status.files.map((file) => `${file.status} ${file.path}`).join('\n')}`.trim(),
        };
      },
    },
    {
      definition: {
        name: 'git_diff',
        description: 'Show the current diff against a base ref (default: base branch merge-base or HEAD).',
        parameters: {
          type: 'object',
          properties: {
            base: { type: 'string', description: 'Base ref, e.g. main' },
            path: { type: 'string', description: 'Optional path filter' },
          },
        },
      },
      handler: async (args, ctx) => {
        const base = typeof args.base === 'string' && args.base ? args.base : 'HEAD';
        const pathFilter = typeof args.path === 'string' && args.path ? args.path : null;
        const diff = pathFilter
          ? (await ctx.git.exec(['diff', '--no-color', base, '--', pathFilter], { allowFailure: true })).stdout
          : await ctx.git.diff(base);
        return { content: diff || '(no diff)' };
      },
    },
    {
      definition: {
        name: 'git_log',
        description: 'Show recent commits and their subjects.',
        parameters: { type: 'object', properties: { limit: { type: 'integer' } } },
      },
      handler: async (args, ctx) => {
        const commits = await ctx.git.log(null, Math.min(Number(args.limit ?? 15), 50));
        return { content: commits.map((commit) => `${commit.sha.slice(0, 8)} ${commit.author}: ${commit.subject}`).join('\n') || '(no commits)' };
      },
    },
    {
      definition: {
        name: 'git_commit',
        description: 'Stage all workspace changes and commit them with a message.',
        parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] },
      },
      mutating: true,
      handler: async (args, ctx) => {
        const message = String(args.message ?? '').trim();
        if (!message) return { content: 'message is required', isError: true };
        const result = await ctx.git.commitAll(message);
        return { content: result.committed ? `committed ${result.sha.slice(0, 8)}: ${result.message}` : 'nothing to commit' };
      },
    },
    {
      definition: {
        name: 'git_branch',
        description: 'Create and check out a new git branch in the workspace.',
        parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      },
      mutating: true,
      handler: async (args, ctx) => {
        const name = String(args.name ?? '').trim();
        if (!/^[a-zA-Z0-9._/-]{2,120}$/.test(name)) return { content: 'invalid branch name', isError: true };
        await ctx.git.createBranch(name);
        return { content: `switched to branch ${name}` };
      },
    },
  ];
}

async function readFile(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolResult> {
  const file = safePath(ctx.workspace, String(args.path ?? ''));
  const stat = fs.statSync(file);
  if (!stat.isFile()) return { content: `${args.path} is not a file`, isError: true };
  const maxBytes = ctx.maxFileBytes ?? 400_000;
  if (stat.size > maxBytes) return { content: `file is too large (${stat.size} bytes, limit ${maxBytes}); use search or read a smaller range`, isError: true };
  const buffer = fs.readFileSync(file);
  if (buffer.includes(0)) return { content: `${args.path} appears to be binary`, isError: true };
  const allLines = buffer.toString('utf8').split('\n');
  const start = Math.max(1, Number(args.start_line ?? 1));
  const end = Math.min(allLines.length, Number(args.end_line ?? start + 399));
  const selected = allLines.slice(start - 1, end);
  const width = String(end).length;
  const content = selected.map((line, index) => `${String(start + index).padStart(width, ' ')}| ${line}`).join('\n');
  return {
    content: `${args.path} (lines ${start}-${end} of ${allLines.length})\n${content}`,
    data: { lines: allLines.length },
  };
}

async function listFiles(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolResult> {
  const start = args.path ? safePath(ctx.workspace, String(args.path)) : ctx.workspace;
  const depth = Math.min(Math.max(Number(args.depth ?? 2), 1), 5);
  const limit = Math.min(Math.max(Number(args.limit ?? 300), 1), 1000);
  const entries: string[] = [];
  const walk = (dir: string, level: number) => {
    if (entries.length >= limit || level > depth) return;
    let children: fs.Dirent[];
    try {
      children = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entries.length >= limit) return;
      if (IGNORED_DIRS.has(child.name)) continue;
      const relative = path.relative(ctx.workspace, path.join(dir, child.name)).split(path.sep).join('/');
      entries.push(child.isDirectory() ? `${relative}/` : relative);
      if (child.isDirectory()) walk(path.join(dir, child.name), level + 1);
    }
  };
  walk(start, 1);
  return { content: entries.join('\n') || '(empty)', data: { count: entries.length } };
}

async function searchFiles(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolResult> {
  const pattern = String(args.pattern ?? '');
  if (!pattern) return { content: 'pattern is required', isError: true };
  let matcher: (line: string) => boolean;
  try {
    const regex = args.regex ? new RegExp(pattern, args.case_sensitive ? '' : 'i') : null;
    const needle = args.case_sensitive ? pattern : pattern.toLowerCase();
    matcher = regex ? (line) => regex.test(line) : (line) => (args.case_sensitive ? line : line.toLowerCase()).includes(needle);
  } catch (error) {
    return { content: `invalid regular expression: ${(error as Error).message}`, isError: true };
  }
  const start = args.path ? safePath(ctx.workspace, String(args.path)) : ctx.workspace;
  const max = Math.min(Math.max(Number(args.max_results ?? ctx.maxSearchResults ?? 100), 1), 300);
  const glob = typeof args.glob === 'string' && args.glob.trim() ? args.glob.trim() : null;
  const results: string[] = [];
  let scanned = 0;
  const visit = (dir: string) => {
    if (results.length >= max || scanned > 30_000) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= max) return;
      if (IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        if (glob && !matchesGlob(entry.name, glob)) continue;
        const stat = fs.statSync(full);
        if (stat.size > 300_000) continue;
        scanned += 1;
        let text: string;
        try {
          const buffer = fs.readFileSync(full);
          if (buffer.includes(0)) continue;
          text = buffer.toString('utf8');
        } catch {
          continue;
        }
        const relative = path.relative(ctx.workspace, full).split(path.sep).join('/');
        const lines = text.split('\n');
        for (let index = 0; index < lines.length; index += 1) {
          if (matcher(lines[index])) {
            results.push(`${relative}:${index + 1}: ${lines[index].trim().slice(0, 240)}`);
            if (results.length >= max) return;
          }
        }
      }
    }
  };
  visit(start);
  return { content: results.join('\n') || `No matches for ${pattern}`, data: { matches: results.length } };
}

async function fetchUrlTool(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const url = String(args.url ?? '').trim();
  if (!url) return { content: 'url is required', isError: true };
  const maxChars = Math.min(Math.max(Number(args.max_chars ?? 20_000), 1_000), 40_000);
  try {
    const page = await fetchIssue(url, { maxChars, timeoutMs: 25_000, signal: ctx.signal });
    return {
      content: `Fetched ${page.finalUrl} (${page.kind}, HTTP ${page.status})\n\n${page.text}`,
      data: { url: page.finalUrl, kind: page.kind, title: page.title, chars: page.text.length, truncated: page.truncated },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: `fetch_url failed: ${message}`, isError: true };
  }
}

async function writeFile(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolResult> {  const file = safePath(ctx.workspace, String(args.path ?? ''));
  const content = String(args.content ?? '');
  if (content.length > 1_000_000) return { content: 'file content exceeds 1MB limit', isError: true };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return { content: `wrote ${Buffer.byteLength(content)} bytes to ${args.path}`, data: { path: args.path, bytes: Buffer.byteLength(content) } };
}

async function editFile(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolResult> {
  const file = safePath(ctx.workspace, String(args.path ?? ''));
  if (!fs.existsSync(file)) return { content: `file not found: ${args.path}`, isError: true };
  const original = fs.readFileSync(file, 'utf8');
  const oldText = String(args.old_text ?? '');
  const newText = String(args.new_text ?? '');
  if (!oldText) return { content: 'old_text must not be empty', isError: true };
  const first = original.indexOf(oldText);
  if (first < 0) return { content: 'old_text was not found in the file; read the file and match it exactly', isError: true };
  if (!args.replace_all && original.indexOf(oldText, first + oldText.length) >= 0) {
    return { content: 'old_text matches multiple locations; include more context or set replace_all', isError: true };
  }
  const updated = args.replace_all ? original.split(oldText).join(newText) : original.slice(0, first) + newText + original.slice(first + oldText.length);
  fs.writeFileSync(file, updated, 'utf8');
  return { content: `edited ${args.path} (${oldText.length} -> ${newText.length} chars)`, data: { path: args.path } };
}

async function runCommand(ctx: ToolContext, args: Record<string, unknown>): Promise<ToolResult> {
  const command = String(args.command ?? '').trim();
  if (!command) return { content: 'command is required', isError: true };
  ctx.bus.emit({
    type: 'command.started',
    taskId: ctx.taskId,
    repositoryId: ctx.repositoryId,
    message: `$ ${command}`,
    data: { command, purpose: args.purpose ?? null },
  });
  const timeoutSec = Math.min(Math.max(Number(args.timeout_seconds ?? 900), 5), 3600);
  const result: RunCommandResult = await ctx.sandbox.run(command, { cwd: ctx.workspace, timeoutMs: timeoutSec * 1000, signal: ctx.signal });
  ctx.store.insertCommand({
    id: newId('cmd'),
    taskId: ctx.taskId,
    command,
    cwd: ctx.workspace,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    stdoutTail: tail(result.stdout, 60),
    stderrTail: tail(result.stderr, 60),
    blocked: result.blocked,
    blockReason: result.blockReason,
    createdAt: nowIso(),
  });
  ctx.bus.emit({
    type: 'command.finished',
    taskId: ctx.taskId,
    repositoryId: ctx.repositoryId,
    level: result.blocked ? 'warning' : result.exitCode === 0 ? 'info' : 'error',
    message: `exit ${result.exitCode ?? 'blocked'} in ${result.durationMs}ms: ${command}`,
    data: { command, exitCode: result.exitCode, durationMs: result.durationMs, blocked: result.blocked, blockReason: result.blockReason },
  });
  const output = commandSummary(result, 120);
  const summary = result.blocked
    ? `BLOCKED by policy: ${result.blockReason}`
    : `exit code: ${result.exitCode}${result.timedOut ? ' (timed out)' : ''}\n${output}`;
  return {
    content: summary,
    isError: result.blocked || result.exitCode !== 0,
    data: { exitCode: result.exitCode, durationMs: result.durationMs, blocked: result.blocked },
  };
}

/** Resolve a path and refuse anything outside the task workspace. */
export function safePath(root: string, requested: string): string {
  const normalized = requested.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(root, normalized);
  const base = path.resolve(root);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) throw new Error(`path escapes the workspace: ${requested}`);
  if (resolved.split(path.sep).includes('.git')) throw new Error('the .git directory is not directly accessible');
  return resolved;
}

function matchesGlob(name: string, glob: string): boolean {
  if (glob.includes('*')) {
    const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`).test(name);
  }
  const suffix = glob.startsWith('.') ? glob : `.${glob}`;
  return name.endsWith(suffix);
}

function summarizeArgs(args: Record<string, unknown>): string {
  const text = JSON.stringify(args);
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

function redactArgs(args: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string' && value.length > 5000) output[key] = `${value.slice(0, 5000)}…[truncated]`;
    else output[key] = value;
  }
  return output;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
