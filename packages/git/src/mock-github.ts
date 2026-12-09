import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface MockRepository {
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  cloneUrl: string;
  webUrl: string;
  private: boolean;
  description: string;
}

export interface MockComment {
  id: number;
  author: string;
  body: string;
  path: string | null;
  line: number | null;
  createdAt: string;
  inReplyToId: number | null;
}

export interface MockPullRequest {
  number: number;
  title: string;
  body: string;
  head: string;
  base: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  createdAt: string;
  mergedAt: string | null;
  htmlUrl: string;
  comments: MockComment[];
  issueComments: MockComment[];
}

export interface MockCheck {
  name: string;
  status: string;
  conclusion: string | null;
  url?: string | null;
  summary?: string | null;
}

export interface MockGitHubState {
  repositories: MockRepository[];
  pullRequests: MockPullRequest[];
  checks: Record<string, MockCheck[]>;
  workflowRuns: { id: number; name: string; status: string; conclusion: string | null; headSha: string; branch: string; htmlUrl: string; createdAt: string }[];
  nextCommentId: number;
  nextPrNumber: number;
}

export interface MockGitHubServer {
  url: string;
  state: MockGitHubState;
  close(): Promise<void>;
  seedRepository(repo: Partial<MockRepository> & { owner: string; name: string }): MockRepository;
  addReviewComment(number: number, input: { author?: string; body: string; path?: string | null; line?: number | null; inReplyToId?: number | null }): MockComment;
  setChecks(sha: string, checks: MockCheck[]): void;
  addWorkflowRun(input: { name: string; status: string; conclusion: string | null; headSha: string; branch?: string }): void;
}

/**
 * A real HTTP implementation of the subset of the GitHub REST API that Shipyard
 * uses. It is used by the end-to-end test and the offline demo instead of
 * hitting github.com, while exercising the production GitHub adapter code.
 */
export async function createMockGitHubServer(options: { token?: string; requireAuth?: boolean } = {}): Promise<MockGitHubServer> {
  const token = options.token ?? 'mock-github-token';
  const state: MockGitHubState = {
    repositories: [],
    pullRequests: [],
    checks: {},
    workflowRuns: [],
    nextCommentId: 1000,
    nextPrNumber: 1,
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk as Buffer));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://mock.local');
      const path = url.pathname;
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: any = {};
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          return send(res, { message: 'invalid JSON' }, 400);
        }
      }
      if (options.requireAuth !== false) {
        const auth = req.headers.authorization ?? '';
        if (auth !== `Bearer ${token}`) return send(res, { message: 'Bad credentials' }, 401);
      }

      const reply = (payload: unknown, status = 200) => send(res, payload, status);

      // --- custom test/demo endpoints -------------------------------------
      if (path === '/__mock/state' && req.method === 'GET') return reply(state);
      if (path === '/__mock/repos' && req.method === 'POST') {
        const repo = seedRepository({ owner: body.owner, name: body.name, defaultBranch: body.defaultBranch, cloneUrl: body.cloneUrl });
        return reply(repo, 201);
      }
      if (path.startsWith('/__mock/repos/') && path.endsWith('/checks') && req.method === 'POST') {
        state.checks[body.sha] = body.checks ?? [];
        return reply({ ok: true });
      }
      if (path.startsWith('/__mock/repos/') && path.endsWith('/workflow-runs') && req.method === 'POST') {
        addWorkflowRun(body);
        return reply({ ok: true }, 201);
      }

      // --- GitHub REST -----------------------------------------------------
      const repoMatch = path.match(/^\/repos\/([^/]+)\/([^/]+)$/);
      if (repoMatch && req.method === 'GET') {
        const repo = findRepo(repoMatch[1], repoMatch[2]);
        if (!repo) return reply({ message: 'Not Found' }, 404);
        return reply({
          full_name: repo.fullName,
          default_branch: repo.defaultBranch,
          clone_url: repo.cloneUrl,
          html_url: repo.webUrl,
          private: repo.private,
          description: repo.description,
        });
      }

      const pullsMatch = path.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls$/);
      if (pullsMatch && req.method === 'POST') {
        const repo = findRepo(pullsMatch[1], pullsMatch[2]);
        if (!repo) return reply({ message: 'Not Found' }, 404);
        const duplicate = state.pullRequests.find((pr) => pr.head === body.head && pr.base === body.base && pr.state === 'open');
        if (duplicate) return reply({ message: 'A pull request already exists for this head/base' }, 422);
        const pr: MockPullRequest = {
          number: state.nextPrNumber++,
          title: body.title ?? 'Untitled',
          body: body.body ?? '',
          head: body.head ?? 'feature',
          base: body.base ?? repo.defaultBranch,
          state: 'open',
          draft: Boolean(body.draft),
          createdAt: new Date().toISOString(),
          mergedAt: null,
          htmlUrl: `${repo.webUrl}/pull/${state.nextPrNumber - 1}`,
          comments: [],
          issueComments: [],
        };
        state.pullRequests.push(pr);
        return reply(toApiPr(pr), 201);
      }

      const prMatch = path.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/);
      if (prMatch) {
        const pr = findPr(Number(prMatch[3]));
        if (!pr) return reply({ message: 'Not Found' }, 404);
        if (req.method === 'GET') return reply(toApiPr(pr));
        if (req.method === 'PATCH') {
          if (typeof body.title === 'string') pr.title = body.title;
          if (typeof body.body === 'string') pr.body = body.body;
          if (typeof body.draft === 'boolean') pr.draft = body.draft;
          if (body.state === 'closed') pr.state = 'closed';
          return reply(toApiPr(pr));
        }
      }

      const reviewCommentsMatch = path.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/comments$/);
      if (reviewCommentsMatch) {
        const pr = findPr(Number(reviewCommentsMatch[3]));
        if (!pr) return reply({ message: 'Not Found' }, 404);
        if (req.method === 'GET') return reply(pr.comments.map(toApiComment));
        if (req.method === 'POST') {
          const comment = addReviewComment(pr.number, { author: 'reviewer', body: body.body ?? '', path: body.path ?? null, line: body.line ?? null, inReplyToId: body.in_reply_to_id ?? null });
          return reply(toApiComment(comment), 201);
        }
      }

      const replyMatch = path.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/comments\/(\d+)\/replies$/);
      if (replyMatch && req.method === 'POST') {
        const pr = findPr(Number(replyMatch[3]));
        if (!pr) return reply({ message: 'Not Found' }, 404);
        const comment = addReviewComment(pr.number, { author: 'shipyard-agent', body: body.body ?? '', inReplyToId: Number(replyMatch[4]) });
        return reply(toApiComment(comment), 201);
      }

      const issueCommentsMatch = path.match(/^\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)\/comments$/);
      if (issueCommentsMatch) {
        const pr = findPr(Number(issueCommentsMatch[3]));
        if (!pr) return reply({ message: 'Not Found' }, 404);
        if (req.method === 'GET') return reply(pr.issueComments.map(toApiComment));
        if (req.method === 'POST') {
          const comment: MockComment = {
            id: state.nextCommentId++,
            author: 'shipyard-agent',
            body: body.body ?? '',
            path: null,
            line: null,
            createdAt: new Date().toISOString(),
            inReplyToId: null,
          };
          pr.issueComments.push(comment);
          return reply(toApiComment(comment), 201);
        }
      }

      const statusMatch = path.match(/^\/repos\/([^/]+)\/([^/]+)\/commits\/([^/]+)\/status$/);
      if (statusMatch && req.method === 'GET') {
        const checks = state.checks[decodeURIComponent(statusMatch[3])] ?? [];
        const failures = checks.filter((c) => c.conclusion === 'failure').length;
        const pending = checks.filter((c) => c.status !== 'completed').length;
        return reply({
          state: failures > 0 ? 'failure' : pending > 0 ? 'pending' : checks.length > 0 ? 'success' : 'pending',
          statuses: checks.map((check) => ({
            context: check.name,
            state: check.conclusion === 'failure' ? 'failure' : check.status === 'completed' ? 'success' : 'pending',
            target_url: check.url ?? null,
            description: check.summary ?? null,
          })),
        });
      }

      const runsMatch = path.match(/^\/repos\/([^/]+)\/([^/]+)\/commits\/([^/]+)\/check-runs$/);
      if (runsMatch && req.method === 'GET') {
        const checks = state.checks[decodeURIComponent(runsMatch[3])] ?? [];
        return reply({
          total_count: checks.length,
          check_runs: checks.map((check) => ({
            name: check.name,
            status: check.status,
            conclusion: check.conclusion,
            html_url: check.url ?? null,
            output: { summary: check.summary ?? null },
          })),
        });
      }

      const workflowMatch = path.match(/^\/repos\/([^/]+)\/([^/]+)\/actions\/runs$/);
      if (workflowMatch && req.method === 'GET') {
        const sha = url.searchParams.get('head_sha');
        const branch = url.searchParams.get('branch');
        const runs = state.workflowRuns.filter((run) => (!sha || run.headSha === sha) && (!branch || run.branch === branch));
        return reply({
          workflow_runs: runs.map((run) => ({
            id: run.id,
            name: run.name,
            status: run.status,
            conclusion: run.conclusion,
            html_url: run.htmlUrl,
            head_sha: run.headSha,
            head_branch: run.branch,
            created_at: run.createdAt,
          })),
        });
      }

      return reply({ message: `Not Found: ${req.method} ${path}` }, 404);
    });
  });

  function findRepo(owner: string, name: string): MockRepository | undefined {
    return state.repositories.find((repo) => repo.owner === owner && repo.name === name);
  }

  function findPr(number: number): MockPullRequest | undefined {
    return state.pullRequests.find((pr) => pr.number === number);
  }

  function seedRepository(input: Partial<MockRepository> & { owner: string; name: string }): MockRepository {
    const existing = findRepo(input.owner, input.name);
    if (existing) return existing;
    const repo: MockRepository = {
      owner: input.owner,
      name: input.name,
      fullName: `${input.owner}/${input.name}`,
      defaultBranch: input.defaultBranch ?? 'main',
      cloneUrl: input.cloneUrl ?? `https://github.com/${input.owner}/${input.name}.git`,
      webUrl: input.webUrl ?? `https://github.com/${input.owner}/${input.name}`,
      private: input.private ?? false,
      description: input.description ?? '',
    };
    state.repositories.push(repo);
    return repo;
  }

  function addReviewComment(
    number: number,
    input: { author?: string; body: string; path?: string | null; line?: number | null; inReplyToId?: number | null },
  ): MockComment {
    const pr = findPr(number);
    if (!pr) throw new Error(`mock PR ${number} not found`);
    const comment: MockComment = {
      id: state.nextCommentId++,
      author: input.author ?? 'reviewer',
      body: input.body,
      path: input.path ?? null,
      line: input.line ?? null,
      createdAt: new Date().toISOString(),
      inReplyToId: input.inReplyToId ?? null,
    };
    pr.comments.push(comment);
    return comment;
  }

  function addWorkflowRun(input: { name: string; status: string; conclusion: string | null; headSha: string; branch?: string }): void {
    state.workflowRuns.push({
      id: state.workflowRuns.length + 1,
      name: input.name,
      status: input.status,
      conclusion: input.conclusion,
      headSha: input.headSha,
      branch: input.branch ?? 'main',
      htmlUrl: `https://github.com/mock/actions/runs/${state.workflowRuns.length + 1}`,
      createdAt: new Date().toISOString(),
    });
  }

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    state,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
    seedRepository,
    addReviewComment,
    setChecks(sha, checks) {
      state.checks[sha] = checks;
    },
    addWorkflowRun,
  };
}

function toApiPr(pr: MockPullRequest) {
  return {
    number: pr.number,
    html_url: pr.htmlUrl,
    title: pr.title,
    body: pr.body,
    state: pr.state === 'open' ? 'open' : 'closed',
    draft: pr.draft,
    created_at: pr.createdAt,
    merged_at: pr.mergedAt,
    head: { ref: pr.head, sha: pr.head },
    base: { ref: pr.base },
  };
}

function toApiComment(comment: MockComment) {
  return {
    id: comment.id,
    user: { login: comment.author },
    body: comment.body,
    path: comment.path,
    line: comment.line,
    original_line: comment.line,
    created_at: comment.createdAt,
    in_reply_to_id: comment.inReplyToId,
  };
}

function send(res: http.ServerResponse, payload: unknown, status = 200): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}
