import type { CiStatus, GitHostKind, PullRequestInfo, ReviewComment } from '@shipyard/shared';

export interface RemoteRepository {
  provider: GitHostKind;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  cloneUrl: string | null;
  webUrl: string;
  private: boolean;
  description: string;
}

export interface CreatePullRequestInput {
  title: string;
  body: string;
  head: string;
  base: string;
  draft?: boolean;
}

export interface UpdatePullRequestInput {
  title?: string;
  body?: string;
  state?: 'open' | 'closed';
  base?: string;
}

export interface GitHost {
  readonly kind: GitHostKind;
  readonly apiBaseUrl: string;
  getRepository(): Promise<RemoteRepository>;
  createPullRequest(input: CreatePullRequestInput): Promise<PullRequestInfo>;
  getPullRequest(number: number): Promise<PullRequestInfo>;
  updatePullRequest(number: number, input: UpdatePullRequestInput): Promise<PullRequestInfo>;
  listReviewComments(number: number): Promise<ReviewComment[]>;
  listIssueComments(number: number): Promise<ReviewComment[]>;
  replyToReviewComment(number: number, commentId: string, body: string): Promise<ReviewComment>;
  createIssueComment(number: number, body: string): Promise<ReviewComment>;
  getChecks(pullNumber: number, headSha?: string): Promise<CiStatus>;
  /** Optional: list failing CI runs for the current branch/commit. */
  listPipelineRuns?(options: { headSha?: string; branch?: string; status?: string }): Promise<PipelineRun[]>;
  getPipelineLog?(runId: string): Promise<string>;
}

export interface PipelineRun {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
  headSha: string | null;
  branch: string | null;
  createdAt: string;
}

export interface GitExecResult {
  code: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export class GitCommandError extends Error {
  readonly args: string[];
  readonly cwd: string;
  readonly result: GitExecResult;

  constructor(args: string[], cwd: string, result: GitExecResult) {
    super(`git ${args.join(' ')} failed (exit ${result.code}): ${(result.stderr || result.stdout).trim().slice(0, 2000)}`);
    this.name = 'GitCommandError';
    this.args = args;
    this.cwd = cwd;
    this.result = result;
  }
}

export class GitHostError extends Error {
  readonly status: number | null;
  readonly provider: GitHostKind;

  constructor(provider: GitHostKind, message: string, status: number | null = null) {
    super(message);
    this.name = 'GitHostError';
    this.provider = provider;
    this.status = status;
  }
}

export function splitFullName(fullName: string): { owner: string; name: string } {
  const clean = fullName.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
  const parts = clean.split('/');
  if (parts.length < 2) throw new GitHostError('local', `invalid repository name: ${fullName}`);
  return { owner: parts[0], name: parts.slice(1).join('/') };
}
