import fs from 'node:fs';
import path from 'node:path';
import { execFileResult, redactGitOutput } from './exec.js';
import { GitCommandError, type GitExecResult } from './types.js';

export interface CloneOptions {
  url: string;
  destination: string;
  branch?: string;
  depth?: number;
  token?: string;
  timeoutMs?: number;
}

export interface GitStatus {
  clean: boolean;
  branch: string;
  files: { status: string; path: string }[];
}

export interface CommitResult {
  committed: boolean;
  sha: string;
  message: string;
}

export interface CommitInfo {
  sha: string;
  subject: string;
  author: string;
  date: string;
}

const DEFAULT_AUTHOR = { name: 'Shipyard Agent', email: 'agent@shipyard.local' };

/**
 * Thin, auditable wrapper around the `git` CLI. Every call uses an argument
 * array (no shell), a bounded timeout, and redacted output. This is the only
 * component allowed to mutate repository history.
 */
export class LocalGit {
  constructor(
    readonly workspace: string,
    private readonly secrets: string[] = [],
    private readonly timeoutMs = 120_000,
  ) {}

  static async clone(options: CloneOptions): Promise<LocalGit> {
    const parent = path.dirname(options.destination);
    fs.mkdirSync(parent, { recursive: true });
    if (fs.existsSync(options.destination) && fs.readdirSync(options.destination).length > 0) {
      throw new Error(`destination is not empty: ${options.destination}`);
    }
    const secrets = options.token ? [options.token] : [];
    const url = options.token ? withToken(options.url, options.token) : options.url;
    const args = ['clone', '--no-tags', '--config', 'advice.detachedHead=false'];
    if (options.depth && options.depth > 0) args.push('--depth', String(options.depth));
    if (options.branch) args.push('--branch', options.branch);
    args.push(url, options.destination);
    const result = await execFileResult('git', args, { cwd: parent, timeoutMs: options.timeoutMs ?? 180_000, env: { GIT_TERMINAL_PROMPT: '0' } });
    if (result.code !== 0) throw new GitCommandError(['clone', maskUrl(url)], parent, sanitizeResult(result, secrets));
    const git = new LocalGit(options.destination, secrets, options.timeoutMs);
    await git.ensureIdentity();
    return git;
  }

  /** Initialise a brand-new repository (used by fixtures and local workspaces). */
  static async init(workspace: string): Promise<LocalGit> {
    fs.mkdirSync(workspace, { recursive: true });
    const git = new LocalGit(workspace);
    if (!fs.existsSync(path.join(workspace, '.git'))) {
      const result = await git.exec(['init', '-b', 'main']);
      if (result.code !== 0) throw new GitCommandError(['init'], workspace, result);
    }
    await git.ensureIdentity();
    return git;
  }

  private sanitize(result: GitExecResult): GitExecResult {
    return sanitizeResult(result, this.secrets);
  }

  async exec(args: string[], options: { allowFailure?: boolean; timeoutMs?: number } = {}): Promise<GitExecResult> {
    const raw = await execFileResult('git', args, { cwd: this.workspace, timeoutMs: options.timeoutMs ?? this.timeoutMs });
    const result = this.sanitize(raw);
    if (!options.allowFailure && result.code !== 0) throw new GitCommandError(args, this.workspace, result);
    return result;
  }

  async ensureIdentity(author = DEFAULT_AUTHOR): Promise<void> {
    const name = await this.exec(['config', 'user.name'], { allowFailure: true });
    if (!name.stdout.trim()) await this.exec(['config', 'user.name', author.name]);
    const email = await this.exec(['config', 'user.email'], { allowFailure: true });
    if (!email.stdout.trim()) await this.exec(['config', 'user.email', author.email]);
  }

  async currentBranch(): Promise<string> {
    const result = await this.exec(['rev-parse', '--abbrev-ref', 'HEAD'], { allowFailure: true });
    return result.stdout.trim() || 'HEAD';
  }

  async headSha(): Promise<string> {
    const result = await this.exec(['rev-parse', 'HEAD']);
    return result.stdout.trim();
  }

  async refExists(ref: string): Promise<boolean> {
    const result = await this.exec(['rev-parse', '--verify', '--quiet', ref], { allowFailure: true });
    return result.code === 0;
  }

  async remoteUrl(remote = 'origin'): Promise<string | null> {
    const result = await this.exec(['remote', 'get-url', remote], { allowFailure: true });
    return result.code === 0 ? result.stdout.trim() || null : null;
  }

  async listBranches(remote = true): Promise<string[]> {
    const args = remote ? ['branch', '-r', '--format=%(refname:short)'] : ['branch', '--format=%(refname:short)'];
    const result = await this.exec(args, { allowFailure: true });
    return result.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.replace(/^origin\//, ''))
      .filter((line) => line !== 'HEAD');
  }

  async checkout(ref: string): Promise<void> {
    await this.exec(['checkout', ref]);
  }

  /** Create (or reset) a branch from `from` and check it out. */
  async createBranch(name: string, from = 'HEAD'): Promise<void> {
    await this.exec(['checkout', '-B', name, from]);
  }

  async fetch(remote = 'origin', branch?: string): Promise<void> {
    const args = ['fetch', '--prune', remote];
    if (branch) args.push(branch);
    await this.exec(args);
  }

  async status(): Promise<GitStatus> {
    const result = await this.exec(['status', '--porcelain=v1', '--branch']);
    const lines = result.stdout.split('\n').filter(Boolean);
    const branchLine = lines.find((line) => line.startsWith('## ')) ?? '';
    const branch = branchLine.replace(/^##\s+/, '').split('...')[0]?.trim() || (await this.currentBranch());
    const files = lines
      .filter((line) => !line.startsWith('## '))
      .map((line) => ({ status: line.slice(0, 2).trim(), path: line.slice(3).trim().replace(/^"(.*)"$/, '$1') }));
    return { clean: files.length === 0, branch, files };
  }

  async isClean(): Promise<boolean> {
    return (await this.status()).clean;
  }

  async addAll(): Promise<void> {
    await this.exec(['add', '-A']);
  }

  async add(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await this.exec(['add', '--', ...paths]);
  }

  async hasStagedChanges(): Promise<boolean> {
    const result = await this.exec(['diff', '--cached', '--quiet'], { allowFailure: true });
    return result.code !== 0;
  }

  async commitAll(message: string, author = DEFAULT_AUTHOR): Promise<CommitResult> {
    await this.addAll();
    if (!(await this.hasStagedChanges())) {
      return { committed: false, sha: await this.headSha(), message };
    }
    const result = await this.exec([
      '-c',
      `user.name=${author.name}`,
      '-c',
      `user.email=${author.email}`,
      'commit',
      '--no-gpg-sign',
      '-m',
      message,
    ]);
    if (result.code !== 0) throw new GitCommandError(['commit'], this.workspace, result);
    return { committed: true, sha: await this.headSha(), message };
  }

  async push(options: { remote?: string; branch: string; remoteUrl?: string; token?: string; force?: boolean; setUpstream?: boolean } = { branch: '' }): Promise<GitExecResult> {
    if (!options.branch) throw new Error('push requires a branch');
    const remote = options.remote ?? 'origin';
    const baseUrl = options.remoteUrl ?? (await this.remoteUrl(remote));
    if (!baseUrl) throw new Error(`no remote URL configured for ${remote}`);
    const target = options.token ? withToken(baseUrl, options.token) : baseUrl;
    const args = ['push'];
    if (options.setUpstream !== false) args.push('--set-upstream');
    if (options.force) args.push('--force-with-lease');
    args.push(target, `${options.branch}:${options.branch}`);
    const result = await this.exec(args, { timeoutMs: 180_000 });
    return result;
  }

  async diff(baseRef: string, options: { nameOnly?: boolean; stat?: boolean } = {}): Promise<string> {
    const args = ['diff', '--no-color'];
    if (options.nameOnly) args.push('--name-only');
    if (options.stat) args.push('--stat');
    const mergeBase = await this.exec(['merge-base', baseRef, 'HEAD'], { allowFailure: true });
    const range = mergeBase.code === 0 && mergeBase.stdout.trim() ? `${mergeBase.stdout.trim()}..HEAD` : `${baseRef}..HEAD`;
    args.push(range);
    const result = await this.exec(args, { allowFailure: true });
    return result.stdout;
  }

  async changedFiles(baseRef: string): Promise<string[]> {
    const output = await this.diff(baseRef, { nameOnly: true });
    return output.split('\n').map((line) => line.trim()).filter(Boolean);
  }

  async log(baseRef: string | null, limit = 20): Promise<CommitInfo[]> {
    const args = ['log', `--max-count=${limit}`, '--pretty=format:%H%x1f%s%x1f%an%x1f%aI'];
    if (baseRef) args.push(`${baseRef}..HEAD`);
    const result = await this.exec(args, { allowFailure: true });
    if (result.code !== 0) return [];
    return result.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, subject, author, date] = line.split('\x1f');
        return { sha, subject, author, date };
      });
  }

  async lastCommit(): Promise<CommitInfo | null> {
    const commits = await this.log(null, 1);
    return commits[0] ?? null;
  }

  async applyPatch(patch: string, options: { check?: boolean } = {}): Promise<void> {
    const file = path.join(this.workspace, '.shipyard-patch.diff');
    fs.writeFileSync(file, patch, 'utf8');
    try {
      await this.exec(['apply', ...(options.check ? ['--check'] : []), file]);
    } finally {
      fs.rmSync(file, { force: true });
    }
  }

  async stash(message = 'shipyard stash'): Promise<boolean> {
    const result = await this.exec(['stash', 'push', '--include-untracked', '-m', message], { allowFailure: true });
    return result.code === 0 && !/No local changes/i.test(result.stdout);
  }
}

/** Insert a token into an HTTPS remote URL for a single command, never persisted. */
export function withToken(url: string, token: string): string {
  if (!/^https?:\/\//i.test(url)) return url;
  const parsed = new URL(url);
  const username = parsed.hostname.includes('gitlab') ? 'oauth2' : 'x-access-token';
  parsed.username = username;
  parsed.password = token;
  return parsed.toString();
}

export function maskUrl(url: string): string {
  return url.replace(/(https?:\/\/)[^/@\s]+@/g, '$1***@');
}

function sanitizeResult(result: GitExecResult, secrets: string[]): GitExecResult {
  return { ...result, stdout: redactGitOutput(result.stdout, secrets), stderr: redactGitOutput(result.stderr, secrets) };
}
