#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHIPYARD_VERSION, type TaskRecord } from '@shipyard/shared';

const BASE = process.env.SHIPYARD_URL ?? 'http://127.0.0.1:4317';
const TOKEN = process.env.SHIPYARD_API_TOKEN ?? '';

interface Parsed {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): Parsed {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq > 0) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { positionals, flags };
}

function flag(args: Parsed, key: string): string | undefined {
  const value = args.flags[key];
  return typeof value === 'string' ? value : value === true ? 'true' : undefined;
}

function bool(args: Parsed, key: string): boolean {
  return args.flags[key] === true || args.flags[key] === 'true';
}

async function api<T = any>(method: string, endpoint: string, body?: unknown): Promise<T> {
  const response = await fetch(`${BASE}${endpoint}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const parsed = text ? safeJson(text) : null;
  if (!response.ok) {
    const message = parsed?.error ?? parsed?.message ?? text.slice(0, 500) ?? response.statusText;
    throw new Error(`${response.status} ${message}`);
  }
  return parsed as T;
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function table(rows: Array<Record<string, unknown>>, columns: string[]): void {
  if (!rows.length) {
    console.log('(none)');
    return;
  }
  const widths = columns.map((column) => Math.max(column.length, ...rows.map((row) => String(row[column] ?? '').length)));
  console.log(columns.map((column, index) => column.padEnd(widths[index]!)).join('  '));
  console.log(columns.map((_column, index) => '─'.repeat(widths[index]!)).join('  '));
  for (const row of rows) console.log(columns.map((column, index) => String(row[column] ?? '').slice(0, 80).padEnd(widths[index]!)).join('  '));
}

function usage(): void {
  console.log(`Shipyard — autonomous software engineering

Usage: shipyard <command> [options]

Commands:
  status                          Deployment health and dashboard counters
  repos list                      List repositories
  repos add <fullName> --path P   Register a local repository (or --clone-url URL --provider github|gitlab)
  repos analyze <id>              Run deterministic repository analysis
  repos discover <id>             Scan for proactive maintenance proposals
  task list [--status s]          List tasks
  task create --title T --description D | --issue-url URL [--repo ID] [--type TYPE] [--run]
  task run <id> [--push] [--pr]   Start a queued/approved task
  task status <id> [--watch]      Show status, plan and metrics
  task logs <id> [--follow]       Print persisted events
  task approve <id> [--kind plan|delivery]
  task cancel <id>
  skills list [--query q]         List Agent Skills
  skills show <name>              Print SKILL.md
  skills enable|disable <name>
  skills validate [--path DIR]
  providers list                  List provider configurations
  providers test <id>             Health-check a provider
  serve [--port 4317]             Start the HTTP API and web UI
  mcp                             Run the MCP server over stdio

Global flags:
  --json                          Machine-readable output
  --url URL                       Shipyard API base (default ${BASE})

Environment: SHIPYARD_URL, SHIPYARD_API_TOKEN, SHIPYARD_DATA_DIR`);
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const [command, sub, ...rest] = args.positionals;
  const json = bool(args, 'json');
  if (bool(args, 'version')) {
    console.log(`Shipyard ${SHIPYARD_VERSION}`);
    return 0;
  }
  if (!command || bool(args, 'help')) {
    usage();
    return command ? 0 : 1;
  }

  switch (command) {
    case 'status': {
      const [health, stats] = await Promise.all([api('GET', '/api/health'), api('GET', '/api/stats')]);
      if (json) return printJson({ health, stats }), 0;
      console.log(`Shipyard ${health.version}  ${health.ok ? 'healthy' : 'degraded'}`);
      console.log(`Data: ${health.dataDir}`);
      console.log(`Sandbox: local${health.sandbox.container ? ` + container (${health.sandbox.runtime})` : ' (no container runtime detected)'}`);
      console.log(`Skills: ${health.skills}   Providers: ${health.providers.length}`);
      console.log(`Tasks: ${stats.tasks.total} total, ${stats.tasks.running} running, ${stats.tasks.completed} completed, ${stats.tasks.failed} failed`);
      console.log(`Repositories: ${stats.repositories}   Proposals: ${stats.proposals.open} open   Success rate: ${Math.round((stats.successRate ?? 0) * 100)}%`);
      return 0;
    }

    case 'repos': {
      if (!sub || sub === 'list') {
        const repositories = await api('GET', '/api/repositories');
        if (json) return printJson(repositories), 0;
        table(repositories.map((repo: any) => ({ id: repo.id, name: repo.fullName, branch: repo.defaultBranch, profile: repo.profile ? `${repo.profile.languages?.join(',') || '?'} / ${repo.profile.fileCount} files` : 'not analyzed' })), ['id', 'name', 'branch', 'profile']);
        return 0;
      }
      if (sub === 'add') {
        const fullName = rest[0] ?? flag(args, 'name');
        if (!fullName) throw new Error('repos add requires <fullName>');
        const repository = await api('POST', '/api/repositories', {
          fullName,
          provider: flag(args, 'provider') ?? (flag(args, 'path') ? 'local' : 'github'),
          localPath: flag(args, 'path'),
          cloneUrl: flag(args, 'clone-url'),
          defaultBranch: flag(args, 'branch') ?? 'main',
        });
        return json ? (printJson(repository), 0) : (console.log(`Created ${repository.id} (${repository.fullName})`), 0);
      }
      if (sub === 'analyze' || sub === 'discover') {
        const id = rest[0];
        if (!id) throw new Error(`repos ${sub} requires <id>`);
        const result = await api('POST', `/api/repositories/${id}/${sub}`, {});
        if (json) return printJson(result), 0;
        if (sub === 'analyze') console.log(result.markdown);
        else {
          table(result.proposals.map((proposal: any) => ({ id: proposal.id, priority: proposal.priority, detector: proposal.detector, title: proposal.title })), ['priority', 'detector', 'title']);
          console.log(`\n${result.proposals.length} proposal(s). Accept with POST /api/proposals/:id/accept`);
        }
        return 0;
      }
      if (sub === 'get') {
        const repository = await api('GET', `/api/repositories/${rest[0]}`);
        return json ? (printJson(repository), 0) : (console.log(JSON.stringify(repository, null, 2)), 0);
      }
      throw new Error(`unknown repos command: ${sub}`);
    }

    case 'task': {
      if (!sub || sub === 'list') {
        const query = new URLSearchParams();
        const status = flag(args, 'status');
        const repo = flag(args, 'repo');
        if (status) query.set('status', status);
        if (repo) query.set('repositoryId', repo);
        const tasks = await api('GET', `/api/tasks?${query}`);
        if (json) return printJson(tasks), 0;
        table(tasks.map((task: TaskRecord) => ({ id: task.id, status: task.status, phase: task.phase, type: task.type, title: task.title, updated: task.updatedAt })), ['id', 'status', 'phase', 'type', 'title', 'updated']);
        return 0;
      }
      if (sub === 'create') {
        const title = flag(args, 'title');
        const description = flag(args, 'description') ?? (flag(args, 'description-file') ? fs.readFileSync(path.resolve(flag(args, 'description-file')!), 'utf8') : undefined);
        const issueUrl = flag(args, 'issue-url');
        if ((!title || !description) && !issueUrl) {
          throw new Error('task create requires --title and --description (or --description-file), or --issue-url');
        }
        const task = await api('POST', '/api/tasks', {
          title,
          description,
          issueUrl,
          repositoryId: flag(args, 'repo'),
          type: flag(args, 'type'),
          autonomy: flag(args, 'autonomy'),
          baseBranch: flag(args, 'base-branch'),
          autoPush: bool(args, 'auto-push'),
          autoCreatePr: bool(args, 'auto-pr'),
          run: bool(args, 'run'),
        });
        if (json) return printJson(task), 0;
        console.log(`Created ${task.id} [${task.status}] ${task.title}`);
        if (task.status === 'queued' && !bool(args, 'run')) console.log(`Start with: shipyard task run ${task.id}`);
        return 0;
      }
      if (sub === 'run') {
        const id = rest[0];
        if (!id) throw new Error('task run requires <id>');
        const task = await api('POST', `/api/tasks/${id}/run`, { push: args.flags.push === undefined ? undefined : bool(args, 'push'), createPullRequest: args.flags.pr === undefined ? undefined : bool(args, 'pr') });
        return json ? (printJson(task), 0) : (console.log(`Started ${task.id} (${task.status})`), 0);
      }
      if (sub === 'approve') {
        const id = rest[0];
        if (!id) throw new Error('task approve requires <id>');
        const kind = flag(args, 'kind');
        const task = await api('POST', `/api/tasks/${id}/approve`, { kind, by: process.env.USER ?? 'cli' });
        return json ? (printJson(task), 0) : (console.log(`Approved ${kind ?? 'pending gate'} for ${task.id}; status ${task.status}`), 0);
      }
      if (sub === 'cancel') {
        const task = await api('POST', `/api/tasks/${rest[0]}/cancel`, {});
        return json ? (printJson(task), 0) : (console.log(`Cancelled ${task.id}`), 0);
      }
      if (sub === 'status') {
        const id = rest[0];
        if (!id) throw new Error('task status requires <id>');
        let task = await api('GET', `/api/tasks/${id}`);
        if (bool(args, 'watch')) {
          while (!['completed', 'failed', 'cancelled'].includes(task.status) && !task.metadata?.pendingApproval) {
            await sleep(1000);
            task = await api('GET', `/api/tasks/${id}`);
            if (!json) process.stderr.write(`\r${task.status} ${task.phase} — step ${task.metrics.stepsCompleted}/${task.metrics.stepsTotal}`);
          }
          if (!json) process.stderr.write('\n');
        }
        if (json) return printJson(task), 0;
        console.log(`${task.id}  ${task.title}`);
        console.log(`Status: ${task.status}   Phase: ${task.phase}   Type: ${task.type}`);
        console.log(`Branch: ${task.branch ?? '—'}   Provider: ${task.providerId}/${task.model}`);
        console.log(`Steps: ${task.metrics.stepsCompleted}/${task.metrics.stepsTotal}   Tests: ${task.metrics.testsPassed} passed, ${task.metrics.testsFailed} failed   Agent runs: ${task.metrics.agentRuns}`);
        console.log(`Tokens: ${task.metrics.inputTokens} in / ${task.metrics.outputTokens} out   Duration: ${Math.round(task.metrics.durationMs / 1000)}s`);
        if (task.metadata?.pendingApproval) console.log(`\n⏸ Awaiting ${task.metadata.pendingApproval} approval: shipyard task approve ${task.id} --kind ${task.metadata.pendingApproval}`);
        if (task.plan) {
          console.log(`\nPlan: ${task.plan.summary}`);
          for (const step of task.plan.steps) console.log(`  ${step.index + 1}. [${step.agentRole}] ${step.title}${step.status ? ` (${step.status})` : ''}`);
        }
        if (task.error) console.log(`\nError: ${task.error}`);
        if (task.pr) console.log(`\nPull request: ${task.pr.url}`);
        return task.status === 'failed' || task.status === 'cancelled' ? 1 : 0;
      }
      if (sub === 'logs') {
        const id = rest[0];
        if (!id) throw new Error('task logs requires <id>');
        if (bool(args, 'follow')) return followLogs(id, json);
        const events = await api('GET', `/api/tasks/${id}/events?limit=1000`);
        if (json) return printJson(events), 0;
        for (const event of events) console.log(formatEvent(event));
        return 0;
      }
      throw new Error(`unknown task command: ${sub}`);
    }

    case 'skills': {
      if (!sub || sub === 'list') {
        const query = flag(args, 'query') ?? '';
        const result = await api('GET', `/api/skills?q=${encodeURIComponent(query)}`);
        if (json) return printJson(result), 0;
        table(result.skills.map((skill: any) => ({ name: skill.name, category: skill.category, version: skill.version, source: skill.source, enabled: skill.enabled ? 'yes' : 'no', description: skill.description })), ['name', 'category', 'version', 'source', 'enabled', 'description']);
        return 0;
      }
      if (sub === 'show') {
        const skill = await api('GET', `/api/skills/${rest[0]}`);
        return json ? (printJson(skill), 0) : (console.log(skill.body), 0);
      }
      if (sub === 'enable' || sub === 'disable') {
        const skill = await api('POST', `/api/skills/${rest[0]}/${sub}`, {});
        return json ? (printJson(skill), 0) : (console.log(`${sub === 'enable' ? 'Enabled' : 'Disabled'} ${skill.name}`), 0);
      }
      if (sub === 'validate') {
        const result = await api('POST', '/api/skills/validate', { path: flag(args, 'path') });
        if (json) return printJson(result), 0;
        table(result.results.map((entry: any) => ({ path: entry.path, valid: entry.valid ? 'yes' : 'no', errors: entry.errors.join('; '), warnings: entry.warnings.join('; ') })), ['path', 'valid', 'errors', 'warnings']);
        return result.results.every((entry: any) => entry.valid) ? 0 : 1;
      }
      if (sub === 'import') {
        const source = rest[0];
        if (!source) throw new Error('skills import requires a directory path or --file SKILL.md');
        const body = flag(args, 'file') ? { content: fs.readFileSync(path.resolve(flag(args, 'file')!), 'utf8'), overwrite: bool(args, 'overwrite') } : { path: source, overwrite: bool(args, 'overwrite') };
        const skill = await api('POST', '/api/skills/import', body);
        return json ? (printJson(skill), 0) : (console.log(`Imported ${skill.name} (${skill.source})`), 0);
      }
      throw new Error(`unknown skills command: ${sub}`);
    }

    case 'providers': {
      if (!sub || sub === 'list') {
        const result = await api('GET', '/api/providers');
        if (json) return printJson(result), 0;
        table(result.providers.map((provider: any) => ({ id: provider.id, kind: provider.kind, model: provider.defaultModel, enabled: provider.enabled ? 'yes' : 'no', key: provider.hasApiKey ? 'configured' : '—', default: provider.isDefault ? 'yes' : 'no' })), ['id', 'kind', 'model', 'enabled', 'key', 'default']);
        return 0;
      }
      if (sub === 'test') {
        const result = await api('POST', `/api/providers/${rest[0]}/test`, {});
        return json ? (printJson(result), 0) : (console.log(`${result.ok ? 'OK' : 'FAILED'}: ${result.detail ?? result.error ?? ''}`), result.ok ? 0 : 1);
      }
      throw new Error(`unknown providers command: ${sub}`);
    }

    case 'serve': {
      process.env.SHIPYARD_DATA_DIR = flag(args, 'data-dir') ?? process.env.SHIPYARD_DATA_DIR ?? '.shipyard';
      if (flag(args, 'token')) process.env.SHIPYARD_API_TOKEN = flag(args, 'token');
      const { buildServer } = await import('@shipyard/server');
      const server = await buildServer();
      const port = Number(flag(args, 'port') ?? process.env.PORT ?? 4317);
      const host = flag(args, 'host') ?? process.env.HOST ?? '127.0.0.1';
      server.app.listen(port, host, () => console.log(`Shipyard listening on http://${host}:${port} (data: ${server.config.dataDir})`));
      return 0;
    }

    case 'mcp': {
      const dataDir = path.resolve(flag(args, 'data-dir') ?? process.env.SHIPYARD_DATA_DIR ?? '.shipyard');
      const [{ ShipyardStore }, { SkillRegistry, resolveBuiltinSkillsDir }, { runStdioMcpServer }] = await Promise.all([
        import('@shipyard/store'),
        import('@shipyard/skills'),
        import('@shipyard/mcp'),
      ]);
      const store = ShipyardStore.open({ dataDir });
      const skills = await SkillRegistry.create([{ path: resolveBuiltinSkillsDir(), source: 'builtin' }, { path: path.join(dataDir, 'skills'), source: 'external' }], { compatibilityRange: store.getSettings().skills.compatibilityRange });
      console.error('MCP stdio mode reads and creates tasks; run tasks with `shipyard serve` or the HTTP API.');
      await runStdioMcpServer({ store, skills });
      return 0;
    }

    default:
      usage();
      throw new Error(`unknown command: ${command}`);
  }
}

function formatEvent(event: any): string {
  const level = (event.level ?? 'info').toUpperCase().padEnd(7);
  const type = String(event.type ?? 'event').padEnd(24);
  return `${event.ts ?? ''} ${level} ${type} ${event.message ?? ''}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function followLogs(taskId: string, json: boolean): Promise<number> {
  let lastSeq = 0;
  const terminal = new Set(['completed', 'failed', 'cancelled']);
  for (;;) {
    const [events, task] = await Promise.all([
      api<any[]>('GET', `/api/tasks/${taskId}/events?after=${lastSeq}&limit=500`),
      api<TaskRecord>('GET', `/api/tasks/${taskId}`),
    ]);
    for (const event of events) {
      lastSeq = Math.max(lastSeq, event.seq ?? 0);
      console.log(json ? JSON.stringify(event) : formatEvent(event));
    }
    if (terminal.has(task.status)) {
      if (!json) console.error(`\nTask ${task.status}${task.error ? `: ${task.error}` : ''}`);
      return task.status === 'completed' ? 0 : 1;
    }
    if (task.status === 'awaiting_approval') {
      if (!json) console.error(`\nAwaiting ${task.metadata?.pendingApproval ?? 'manual'} approval; logs paused.`);
      return 0;
    }
    await sleep(1200);
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`shipyard: ${(error as Error).message}`);
    process.exit(1);
  });
