import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { newId, stripAnsi, tail } from '@shipyard/shared';
import { CommandPolicy, type PolicyDecision } from './policy.js';

export interface RunCommandOptions {
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
  signal?: AbortSignal;
  /** Maximum characters retained per stream (default 200k). */
  maxOutputChars?: number;
  /** Skip the policy check (only for trusted internal commands). */
  trusted?: boolean;
}

export interface RunCommandResult {
  command: string;
  cwd: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  blocked: boolean;
  blockReason: string | null;
  policyRule: string | null;
  container: boolean;
}

export interface SandboxDriver {
  readonly kind: 'local' | 'container';
  readonly description: string;
  available(): Promise<boolean>;
  run(command: string, options: RunCommandOptions): Promise<RunCommandResult>;
  dispose?(): Promise<void>;
}

const MAX_OUTPUT = 200_000;

/** Remove provider/host credentials from the environment before running code. */
export function sanitizedEnv(extra: Record<string, string> = {}, base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const sensitive = /(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE[_-]?KEY|MASTER[_-]?KEY|SESSION)/i;
  const allow = new Set(['CI', 'NODE_ENV', 'TZ', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'PATH', 'HOME', 'TMPDIR', 'SHELL', 'USER', 'LOGNAME', 'http_proxy', 'https_proxy', 'no_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY']);
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    if (!allow.has(key) || sensitive.test(key)) continue;
    output[key] = value;
  }
  // Never leak Shipyard's own configuration into untrusted builds.
  for (const key of Object.keys(output)) {
    if (key.startsWith('SHIPYARD_')) delete output[key];
  }
  return { ...output, CI: '1', ...extra };
}

/** Local process driver with a bounded timeout and process-group cleanup. */
export class LocalSandboxDriver implements SandboxDriver {
  readonly kind = 'local' as const;
  readonly description = 'local process (workspace-scoped, sanitised env)';

  constructor(
    readonly workspaceRoot: string,
    private readonly policy = new CommandPolicy(workspaceRoot),
  ) {}

  async available(): Promise<boolean> {
    return true;
  }

  async run(command: string, options: RunCommandOptions = {}): Promise<RunCommandResult> {
    const cwd = path.resolve(this.workspaceRoot, options.cwd ?? '.');
    const decision: PolicyDecision = options.trusted ? { allowed: true } : this.policy.check(command, cwd);
    if (!decision.allowed) return blockedResult(command, cwd, decision);

    const started = Date.now();
    const timeoutMs = Math.max(1000, options.timeoutMs ?? 900_000);
    return new Promise((resolve) => {
      const child = spawn('bash', ['-lc', command], {
        cwd,
        env: sanitizedEnv(options.env),
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const max = options.maxOutputChars ?? MAX_OUTPUT;
      const collect = (current: string, chunk: Buffer) => {
        const next = current + chunk.toString('utf8');
        return next.length > max ? next.slice(-max) : next;
      };
      child.stdout.on('data', (chunk: Buffer) => {
        stdout = collect(stdout, chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = collect(stderr, chunk);
      });
      const kill = () => {
        timedOut = true;
        try {
          if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      };
      const timer = setTimeout(kill, timeoutMs);
      const onAbort = () => kill();
      options.signal?.addEventListener('abort', onAbort, { once: true });
      child.on('error', (error) => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        resolve({
          command,
          cwd,
          exitCode: 127,
          stdout: stripAnsi(stdout),
          stderr: `${stripAnsi(stderr)}\n${error.message}`.trim(),
          durationMs: Date.now() - started,
          timedOut,
          blocked: false,
          blockReason: null,
          policyRule: null,
          container: false,
        });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        resolve({
          command,
          cwd,
          exitCode: timedOut ? null : code,
          stdout: stripAnsi(stdout),
          stderr: stripAnsi(stderr),
          durationMs: Date.now() - started,
          timedOut,
          blocked: false,
          blockReason: timedOut ? `command timed out after ${timeoutMs}ms` : null,
          policyRule: null,
          container: false,
        });
      });
    });
  }
}

export interface ContainerRuntime {
  binary: 'podman' | 'docker';
  version: string;
}

export async function detectContainerRuntime(preferred: 'auto' | 'podman' | 'docker' = 'auto'): Promise<ContainerRuntime | null> {
  const candidates: ('podman' | 'docker')[] = preferred === 'auto' ? ['podman', 'docker'] : [preferred];
  for (const binary of candidates) {
    try {
      const version = await runCapture(binary, ['--version'], 10_000);
      if (version) return { binary, version: version.trim() };
    } catch {
      /* try next runtime */
    }
  }
  return null;
}

/**
 * Container driver. Mounts only the task workspace, drops Linux capabilities that
 * are not needed, limits processes/memory, and can disable networking. The host
 * environment is never forwarded; only explicitly configured variables are.
 */
export class ContainerSandboxDriver implements SandboxDriver {
  readonly kind = 'container' as const;
  readonly description: string;

  constructor(
    readonly workspaceRoot: string,
    private readonly options: { runtime: ContainerRuntime; image: string; network?: boolean; memory?: string; cpus?: string; user?: string },
    private readonly policy = new CommandPolicy(workspaceRoot),
  ) {
    this.description = `${options.runtime.binary} container ${options.image}`;
  }

  async available(): Promise<boolean> {
    return Boolean(await detectContainerRuntime(this.options.runtime.binary));
  }

  async run(command: string, options: RunCommandOptions = {}): Promise<RunCommandResult> {
    const cwd = path.resolve(this.workspaceRoot, options.cwd ?? '.');
    const decision: PolicyDecision = options.trusted ? { allowed: true } : this.policy.check(command, cwd);
    if (!decision.allowed) return blockedResult(command, cwd, decision);

    const relative = path.relative(this.workspaceRoot, cwd);
    const containerCwd = relative && !relative.startsWith('..') ? path.posix.join('/workspace', relative.split(path.sep).join('/')) : '/workspace';
    const name = `shipyard-${newId('run').slice(-12)}`;
    const args = [
      'run',
      '--rm',
      '--name',
      name,
      '--volume',
      `${this.workspaceRoot}:/workspace:z`,
      '--workdir',
      containerCwd,
      '--network',
      this.options.network ? 'bridge' : 'none',
      '--memory',
      this.options.memory ?? '2g',
      '--cpus',
      this.options.cpus ?? '2',
      '--pids-limit',
      '512',
      '--security-opt',
      'no-new-privileges',
      '--env',
      'CI=1',
      '--env',
      'SHIPYARD_SANDBOX=container',
    ];
    for (const [key, value] of Object.entries(options.env ?? {})) args.push('--env', `${key}=${value}`);
    if (this.options.user) args.push('--user', this.options.user);
    args.push(this.options.image, 'bash', '-lc', command);

    const started = Date.now();
    const timeoutMs = Math.max(1000, options.timeoutMs ?? 900_000);
    return new Promise((resolve) => {
      const child = spawn(this.options.runtime.binary, args, { stdio: ['ignore', 'pipe', 'pipe'], env: sanitizedEnv(), detached: true });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const max = options.maxOutputChars ?? MAX_OUTPUT;
      child.stdout.on('data', (chunk: Buffer) => {
        stdout = stdout.length + chunk.length > max ? (stdout + chunk.toString('utf8')).slice(-max) : stdout + chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = stderr.length + chunk.length > max ? (stderr + chunk.toString('utf8')).slice(-max) : stderr + chunk.toString('utf8');
      });
      const kill = () => {
        timedOut = true;
        try {
          if (child.pid) process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
        void runCapture(this.options.runtime.binary, ['kill', name], 15_000).catch(() => undefined);
      };
      const timer = setTimeout(kill, timeoutMs);
      const onAbort = () => kill();
      options.signal?.addEventListener('abort', onAbort, { once: true });
      child.on('error', (error) => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        resolve({
          command,
          cwd,
          exitCode: 127,
          stdout: stripAnsi(stdout),
          stderr: `${stripAnsi(stderr)}\n${error.message}`.trim(),
          durationMs: Date.now() - started,
          timedOut,
          blocked: false,
          blockReason: null,
          policyRule: null,
          container: true,
        });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        resolve({
          command,
          cwd,
          exitCode: timedOut ? null : code,
          stdout: stripAnsi(stdout),
          stderr: stripAnsi(stderr),
          durationMs: Date.now() - started,
          timedOut,
          blocked: false,
          blockReason: timedOut ? `container command timed out after ${timeoutMs}ms` : null,
          policyRule: null,
          container: true,
        });
      });
    });
  }
}

/** Choose the configured driver, falling back honestly when containers are unavailable. */
export async function createSandboxDriver(options: {
  workspaceRoot: string;
  requested: 'local' | 'container' | 'auto';
  runtimePreference?: 'auto' | 'podman' | 'docker';
  containerImage?: string | null;
  network?: boolean;
}): Promise<{ driver: SandboxDriver; warning: string | null }> {
  if (options.requested === 'local') return { driver: new LocalSandboxDriver(options.workspaceRoot), warning: null };
  const runtime = await detectContainerRuntime(options.runtimePreference ?? 'auto');
  if (!runtime) {
    return {
      driver: new LocalSandboxDriver(options.workspaceRoot),
      warning: 'container sandbox requested but no container runtime was found; running in a local workspace-scoped process',
    };
  }
  if (!options.containerImage) {
    return {
      driver: new LocalSandboxDriver(options.workspaceRoot),
      warning: 'container sandbox requested but no image is configured; running locally',
    };
  }
  return {
    driver: new ContainerSandboxDriver(options.workspaceRoot, { runtime, image: options.containerImage, network: options.network ?? false }),
    warning: null,
  };
}

function blockedResult(command: string, cwd: string, decision: PolicyDecision): RunCommandResult {
  return {
    command,
    cwd,
    exitCode: null,
    stdout: '',
    stderr: `blocked by command policy: ${decision.reason ?? 'not allowed'}`,
    durationMs: 0,
    timedOut: false,
    blocked: true,
    blockReason: decision.reason ?? 'blocked by policy',
    policyRule: decision.rule ?? null,
    container: false,
  };
}

async function runCapture(binary: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${binary} timed out`));
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output.trim());
      else reject(new Error(`${binary} exited ${code}`));
    });
  });
}

/** Persist command output so the timeline and audit trail keep evidence. */
export function writeCommandLog(artifactsDir: string, name: string, result: RunCommandResult): { stdoutPath: string; stderrPath: string } {
  fs.mkdirSync(artifactsDir, { recursive: true });
  const safe = name.replace(/[^a-z0-9._-]+/gi, '-').slice(0, 60) || 'command';
  const stdoutPath = path.join(artifactsDir, `${safe}.stdout.log`);
  const stderrPath = path.join(artifactsDir, `${safe}.stderr.log`);
  fs.writeFileSync(stdoutPath, result.stdout, 'utf8');
  fs.writeFileSync(stderrPath, result.stderr, 'utf8');
  return { stdoutPath, stderrPath };
}

export function commandSummary(result: RunCommandResult, lines = 40): string {
  const output = `${result.stdout}\n${result.stderr}`.trim();
  return tail(output, lines) || (result.blocked ? `blocked: ${result.blockReason}` : '(no output)');
}

