import type { CiCheck, CiStatus, GitHostKind, PullRequestInfo, ReviewComment } from '@shipyard/shared';
import { apiRequest } from './http.js';
import { splitFullName, type CreatePullRequestInput, type GitHost, type PipelineRun, type RemoteRepository, type UpdatePullRequestInput } from './types.js';

interface GitLabMr {
  iid: number;
  web_url: string;
  title: string;
  state: string;
  created_at: string;
  source_branch: string;
  target_branch: string;
  draft?: boolean;
  work_in_progress?: boolean;
}

interface GitLabNote {
  id: number;
  body?: string;
  author?: { name?: string; username?: string };
  created_at: string;
  system?: boolean;
  position?: { new_path?: string | null; new_line?: number | null; old_path?: string | null; old_line?: number | null } | null;
  resolvable?: boolean;
  resolved?: boolean;
}

interface GitLabDiscussion {
  id: string;
  notes?: GitLabNote[];
}

export interface GitLabOptions {
  fullName: string;
  token: string | null;
  baseUrl?: string;
  timeoutMs?: number;
}

/** GitLab REST adapter (merge requests, discussions, pipelines). */
export class GitLabHost implements GitHost {
  readonly kind: GitHostKind = 'gitlab';
  readonly apiBaseUrl: string;
  readonly fullName: string;
  private readonly project: string;
  private readonly token: string | null;
  private readonly timeoutMs: number;

  constructor(options: GitLabOptions) {
    const { owner, name } = splitFullName(options.fullName);
    this.fullName = `${owner}/${name}`;
    this.project = encodeURIComponent(this.fullName);
    this.token = options.token;
    this.apiBaseUrl = (options.baseUrl ?? 'https://gitlab.com/api/v4').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  private async request<T>(path: string, options: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown } = {}): Promise<T> {
    return apiRequest<T>({
      provider: 'gitlab',
      url: `${this.apiBaseUrl}${path}`,
      method: options.method ?? 'GET',
      token: this.token,
      body: options.body,
      timeoutMs: this.timeoutMs,
      redact: this.token ? [this.token] : [],
    });
  }

  async getRepository(): Promise<RemoteRepository> {
    const repo = await this.request<{ path_with_namespace: string; default_branch: string; http_url_to_repo: string; web_url: string; visibility: string; description: string | null }>(
      `/projects/${this.project}`,
    );
    return {
      provider: 'gitlab',
      owner: this.fullName.split('/')[0],
      name: this.fullName.split('/').slice(1).join('/'),
      fullName: repo.path_with_namespace,
      defaultBranch: repo.default_branch,
      cloneUrl: repo.http_url_to_repo,
      webUrl: repo.web_url,
      private: repo.visibility !== 'public',
      description: repo.description ?? '',
    };
  }

  async createPullRequest(input: CreatePullRequestInput): Promise<PullRequestInfo> {
    const title = input.draft && !/^draft:/i.test(input.title) ? `Draft: ${input.title}` : input.title;
    const mr = await this.request<GitLabMr>(`/projects/${this.project}/merge_requests`, {
      method: 'POST',
      body: { source_branch: input.head, target_branch: input.base, title, description: input.body },
    });
    return mapMr(mr);
  }

  async getPullRequest(number: number): Promise<PullRequestInfo> {
    return mapMr(await this.request<GitLabMr>(`/projects/${this.project}/merge_requests/${number}`));
  }

  async updatePullRequest(number: number, input: UpdatePullRequestInput): Promise<PullRequestInfo> {
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.description = input.body;
    if (input.base !== undefined) body.target_branch = input.base;
    if (input.state !== undefined) body.state_event = input.state === 'closed' ? 'close' : 'reopen';
    return mapMr(await this.request<GitLabMr>(`/projects/${this.project}/merge_requests/${number}`, { method: 'PUT', body }));
  }

  async listReviewComments(number: number): Promise<ReviewComment[]> {
    const discussions = await this.request<GitLabDiscussion[]>(`/projects/${this.project}/merge_requests/${number}/discussions?per_page=100`);
    const comments: ReviewComment[] = [];
    for (const discussion of discussions) {
      let index = 0;
      for (const note of discussion.notes ?? []) {
        if (note.system) continue;
        comments.push({
          id: String(note.id),
          author: note.author?.username ?? note.author?.name ?? 'unknown',
          body: note.body ?? '',
          path: note.position?.new_path ?? note.position?.old_path ?? null,
          line: note.position?.new_line ?? note.position?.old_line ?? null,
          createdAt: note.created_at,
          inReplyToId: index === 0 ? null : discussion.id,
          resolved: Boolean(note.resolved),
        });
        index += 1;
      }
    }
    return comments;
  }

  async listIssueComments(number: number): Promise<ReviewComment[]> {
    const notes = await this.request<GitLabNote[]>(`/projects/${this.project}/merge_requests/${number}/notes?per_page=100&sort=asc`);
    return notes
      .filter((note) => !note.system)
      .map((note) => ({
        id: String(note.id),
        author: note.author?.username ?? note.author?.name ?? 'unknown',
        body: note.body ?? '',
        path: null,
        line: null,
        createdAt: note.created_at,
        inReplyToId: null,
        resolved: Boolean(note.resolved),
      }));
  }

  async replyToReviewComment(number: number, commentId: string, body: string): Promise<ReviewComment> {
    // GitLab replies attach to a discussion; callers pass the discussion id when
    // known, otherwise resolve it from the note id.
    let discussionId = commentId;
    if (/^\d+$/.test(commentId)) {
      const discussions = await this.request<GitLabDiscussion[]>(`/projects/${this.project}/merge_requests/${number}/discussions?per_page=100`);
      const match = discussions.find((discussion) => (discussion.notes ?? []).some((note) => String(note.id) === commentId));
      if (!match) return this.createIssueComment(number, body);
      discussionId = match.id;
    }
    const note = await this.request<GitLabNote>(`/projects/${this.project}/merge_requests/${number}/discussions/${encodeURIComponent(discussionId)}/notes`, {
      method: 'POST',
      body: { body },
    });
    return {
      id: String(note.id),
      author: note.author?.username ?? 'shipyard',
      body: note.body ?? body,
      path: null,
      line: null,
      createdAt: note.created_at,
      inReplyToId: discussionId,
      resolved: false,
    };
  }

  async createIssueComment(number: number, body: string): Promise<ReviewComment> {
    const note = await this.request<GitLabNote>(`/projects/${this.project}/merge_requests/${number}/notes`, { method: 'POST', body: { body } });
    return {
      id: String(note.id),
      author: note.author?.username ?? 'shipyard',
      body: note.body ?? body,
      path: null,
      line: null,
      createdAt: note.created_at,
      inReplyToId: null,
      resolved: false,
    };
  }

  async getChecks(number: number): Promise<CiStatus> {
    const pipelines = await this.request<{ id: number; status?: string; sha?: string }[]>(`/projects/${this.project}/merge_requests/${number}/pipelines`);
    const latest = pipelines[0];
    if (!latest) return { state: 'unknown', checks: [] };
    const jobs = await this.request<{ id: number; name?: string; status?: string; web_url?: string | null; failure_reason?: string | null }[]>(
      `/projects/${this.project}/pipelines/${latest.id}/jobs?per_page=100`,
    );
    const checks: CiCheck[] = jobs.map((job) => ({
      name: job.name ?? `job ${job.id}`,
      status: job.status ?? 'unknown',
      conclusion: job.status ?? null,
      url: job.web_url ?? null,
      details: job.failure_reason ?? null,
    }));
    return { state: aggregate(checks, latest.status), checks };
  }

  async listPipelineRuns(options: { headSha?: string; branch?: string; status?: string } = {}): Promise<PipelineRun[]> {
    const params = new URLSearchParams({ per_page: '20' });
    if (options.headSha) params.set('sha', options.headSha);
    if (options.branch) params.set('ref', options.branch);
    if (options.status) params.set('status', options.status);
    const data = await this.request<{ id: number; status?: string; ref?: string; sha?: string; web_url?: string | null; created_at?: string }[]>(
      `/projects/${this.project}/pipelines?${params.toString()}`,
    );
    return data.map((pipeline) => ({
      id: String(pipeline.id),
      name: `pipeline ${pipeline.id}`,
      status: pipeline.status ?? 'unknown',
      conclusion: pipeline.status ?? null,
      url: pipeline.web_url ?? null,
      headSha: pipeline.sha ?? null,
      branch: pipeline.ref ?? null,
      createdAt: pipeline.created_at ?? '',
    }));
  }
}

function mapMr(mr: GitLabMr): PullRequestInfo {
  return {
    provider: 'gitlab',
    number: mr.iid,
    url: mr.web_url,
    title: mr.title,
    branch: mr.source_branch,
    base: mr.target_branch,
    state: mr.state === 'merged' ? 'merged' : mr.state === 'closed' ? 'closed' : 'open',
    createdAt: mr.created_at,
    draft: Boolean(mr.draft ?? mr.work_in_progress ?? /^draft:/i.test(mr.title)),
  };
}

function aggregate(checks: CiCheck[], pipelineStatus: string | undefined): CiStatus['state'] {
  if (pipelineStatus === 'failed' || checks.some((check) => check.conclusion === 'failed')) return 'failure';
  if (pipelineStatus === 'running' || pipelineStatus === 'pending' || pipelineStatus === 'created' || checks.some((check) => check.status === 'running' || check.status === 'pending')) {
    return 'pending';
  }
  if (pipelineStatus === 'success' || (checks.length > 0 && checks.every((check) => check.conclusion === 'success' || check.conclusion === 'skipped'))) return 'success';
  return 'unknown';
}
