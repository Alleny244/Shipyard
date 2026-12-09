import type { CiCheck, CiStatus, GitHostKind, PullRequestInfo, ReviewComment } from '@shipyard/shared';
import { apiRequest } from './http.js';
import { splitFullName, type CreatePullRequestInput, type GitHost, type PipelineRun, type RemoteRepository, type UpdatePullRequestInput } from './types.js';

interface GitHubPr {
  number: number;
  html_url: string;
  title: string;
  state: string;
  draft?: boolean;
  created_at: string;
  merged_at?: string | null;
  head?: { ref?: string; sha?: string };
  base?: { ref?: string };
  body?: string | null;
}

interface GitHubComment {
  id: number;
  user?: { login?: string };
  body?: string;
  path?: string | null;
  line?: number | null;
  original_line?: number | null;
  created_at: string;
  in_reply_to_id?: number | null;
}

export interface GitHubOptions {
  fullName: string;
  token: string | null;
  baseUrl?: string;
  timeoutMs?: number;
}

/** GitHub REST adapter (pulls, review comments, checks, Actions runs). */
export class GitHubHost implements GitHost {
  readonly kind: GitHostKind = 'github';
  readonly apiBaseUrl: string;
  readonly owner: string;
  readonly name: string;
  readonly fullName: string;
  private readonly token: string | null;
  private readonly timeoutMs: number;

  constructor(options: GitHubOptions) {
    const { owner, name } = splitFullName(options.fullName);
    this.owner = owner;
    this.name = name;
    this.fullName = `${owner}/${name}`;
    this.token = options.token;
    this.apiBaseUrl = (options.baseUrl ?? 'https://api.github.com').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  private async request<T>(path: string, options: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown } = {}): Promise<T> {
    return apiRequest<T>({
      provider: 'github',
      url: `${this.apiBaseUrl}${path}`,
      method: options.method ?? 'GET',
      token: this.token,
      body: options.body,
      timeoutMs: this.timeoutMs,
      redact: this.token ? [this.token] : [],
      headers: { 'x-github-api-version': '2022-11-28' },
    });
  }

  async getRepository(): Promise<RemoteRepository> {
    const repo = await this.request<{ full_name: string; default_branch: string; clone_url: string; html_url: string; private: boolean; description: string | null }>(
      `/repos/${this.owner}/${this.name}`,
    );
    return {
      provider: 'github',
      owner: this.owner,
      name: this.name,
      fullName: repo.full_name,
      defaultBranch: repo.default_branch,
      cloneUrl: repo.clone_url,
      webUrl: repo.html_url,
      private: repo.private,
      description: repo.description ?? '',
    };
  }

  async createPullRequest(input: CreatePullRequestInput): Promise<PullRequestInfo> {
    const pr = await this.request<GitHubPr>(`/repos/${this.owner}/${this.name}/pulls`, {
      method: 'POST',
      body: { title: input.title, body: input.body, head: input.head, base: input.base, draft: Boolean(input.draft) },
    });
    return mapPr(pr);
  }

  async getPullRequest(number: number): Promise<PullRequestInfo> {
    return mapPr(await this.request<GitHubPr>(`/repos/${this.owner}/${this.name}/pulls/${number}`));
  }

  async updatePullRequest(number: number, input: UpdatePullRequestInput): Promise<PullRequestInfo> {
    return mapPr(await this.request<GitHubPr>(`/repos/${this.owner}/${this.name}/pulls/${number}`, { method: 'PATCH', body: input }));
  }

  async listReviewComments(number: number): Promise<ReviewComment[]> {
    const comments = await this.request<GitHubComment[]>(`/repos/${this.owner}/${this.name}/pulls/${number}/comments?per_page=100`);
    return comments.map(mapComment);
  }

  async listIssueComments(number: number): Promise<ReviewComment[]> {
    const comments = await this.request<GitHubComment[]>(`/repos/${this.owner}/${this.name}/issues/${number}/comments?per_page=100`);
    return comments.map((comment) => ({ ...mapComment(comment), path: null, line: null }));
  }

  async replyToReviewComment(number: number, commentId: string, body: string): Promise<ReviewComment> {
    const comment = await this.request<GitHubComment>(`/repos/${this.owner}/${this.name}/pulls/${number}/comments/${commentId}/replies`, {
      method: 'POST',
      body: { body },
    });
    return mapComment(comment);
  }

  async createIssueComment(number: number, body: string): Promise<ReviewComment> {
    const comment = await this.request<GitHubComment>(`/repos/${this.owner}/${this.name}/issues/${number}/comments`, { method: 'POST', body: { body } });
    return { ...mapComment(comment), path: null, line: null };
  }

  async getChecks(number: number, headSha?: string): Promise<CiStatus> {
    let sha = headSha;
    if (!sha) {
      const pr = await this.request<GitHubPr>(`/repos/${this.owner}/${this.name}/pulls/${number}`);
      sha = pr.head?.sha;
    }
    if (!sha) return { state: 'unknown', checks: [] };
    const [combined, runs] = await Promise.all([
      this.request<{ state?: string; statuses?: { context?: string; state?: string; target_url?: string | null; description?: string | null }[] }>(
        `/repos/${this.owner}/${this.name}/commits/${encodeURIComponent(sha)}/status`,
      ).catch(() => ({ state: 'unknown', statuses: [] })),
      this.request<{ check_runs?: { name?: string; status?: string; conclusion?: string | null; html_url?: string | null; output?: { summary?: string | null } }[] }>(
        `/repos/${this.owner}/${this.name}/commits/${encodeURIComponent(sha)}/check-runs?per_page=100`,
      ).catch(() => ({ check_runs: [] })),
    ]);

    const checks: CiCheck[] = [];
    for (const status of combined.statuses ?? []) {
      checks.push({ name: status.context ?? 'status', status: status.state ?? 'unknown', conclusion: status.state ?? null, url: status.target_url ?? null, details: status.description ?? null });
    }
    for (const run of runs.check_runs ?? []) {
      checks.push({ name: run.name ?? 'check', status: run.status ?? 'unknown', conclusion: run.conclusion ?? null, url: run.html_url ?? null, details: run.output?.summary ?? null });
    }
    return { state: aggregate(checks), checks };
  }

  async listPipelineRuns(options: { headSha?: string; branch?: string; status?: string } = {}): Promise<PipelineRun[]> {
    const params = new URLSearchParams({ per_page: '20' });
    if (options.headSha) params.set('head_sha', options.headSha);
    if (options.branch) params.set('branch', options.branch);
    if (options.status) params.set('status', options.status);
    const data = await this.request<{ workflow_runs?: { id: number; name?: string; status?: string; conclusion?: string | null; html_url?: string | null; head_sha?: string; head_branch?: string; created_at?: string }[] }>(
      `/repos/${this.owner}/${this.name}/actions/runs?${params.toString()}`,
    );
    return (data.workflow_runs ?? []).map((run) => ({
      id: String(run.id),
      name: run.name ?? 'workflow',
      status: run.status ?? 'unknown',
      conclusion: run.conclusion ?? null,
      url: run.html_url ?? null,
      headSha: run.head_sha ?? null,
      branch: run.head_branch ?? null,
      createdAt: run.created_at ?? '',
    }));
  }

  async getPipelineLog(runId: string): Promise<string> {
    return `Workflow log archive for run ${runId} is available at ${this.apiBaseUrl}/repos/${this.owner}/${this.name}/actions/runs/${runId}/logs (binary zip; fetch with credentials).`;
  }
}

function mapPr(pr: GitHubPr): PullRequestInfo {
  return {
    provider: 'github',
    number: pr.number,
    url: pr.html_url,
    title: pr.title,
    branch: pr.head?.ref ?? '',
    base: pr.base?.ref ?? '',
    state: pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : 'open',
    createdAt: pr.created_at,
    draft: Boolean(pr.draft),
  };
}

function mapComment(comment: GitHubComment): ReviewComment {
  return {
    id: String(comment.id),
    author: comment.user?.login ?? 'unknown',
    body: comment.body ?? '',
    path: comment.path ?? null,
    line: comment.line ?? comment.original_line ?? null,
    createdAt: comment.created_at,
    inReplyToId: comment.in_reply_to_id ? String(comment.in_reply_to_id) : null,
    resolved: false,
  };
}

function aggregate(checks: CiCheck[]): CiStatus['state'] {
  if (checks.length === 0) return 'unknown';
  const failing = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'error']);
  const pending = new Set(['queued', 'in_progress', 'pending', 'waiting', 'requested']);
  if (checks.some((check) => (check.conclusion && failing.has(check.conclusion)) || failing.has(check.status))) return 'failure';
  if (checks.some((check) => pending.has(check.status) || pending.has(check.conclusion ?? ''))) return 'pending';
  if (checks.every((check) => ['success', 'neutral', 'skipped'].includes(check.conclusion ?? check.status))) return 'success';
  return 'unknown';
}
