import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  GitHubHost,
  GitLabHost,
  LocalGit,
  createGitHost,
  createMockGitHubServer,
  execFileResult,
  withToken,
  type MockGitHubServer,
} from '../packages/git/src/index.js';

const temps: string[] = [];
const servers: { close(): Promise<void> }[] = [];

function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function makeBareRemote(): Promise<string> {
  const dir = tmp('shipyard-remote-');
  const bare = path.join(dir, 'origin.git');
  const result = await execFileResult('git', ['init', '--bare', '-b', 'main', bare], { cwd: dir });
  expect(result.code).toBe(0);
  return bare;
}

describe('LocalGit', () => {
  it('commits, branches, diffs and pushes to a bare remote', async () => {
    const bare = await makeBareRemote();
    const work = tmp('shipyard-work-');
    const git = await LocalGit.init(work);
    fs.writeFileSync(path.join(work, 'app.ts'), 'export const answer = 41;\n');
    const first = await git.commitAll('feat: initial app');
    expect(first.committed).toBe(true);
    expect(await git.isClean()).toBe(true);

    await git.exec(['remote', 'add', 'origin', bare]);
    await git.push({ branch: 'main' });

    await git.createBranch('fix/answer');
    fs.writeFileSync(path.join(work, 'app.ts'), 'export const answer = 42;\n');
    const fix = await git.commitAll('fix: correct answer');
    expect(fix.committed).toBe(true);
    expect(await git.changedFiles('main')).toEqual(['app.ts']);
    const diffPatch = await git.diff('main');
    expect(diffPatch).toContain('+export const answer = 42;');
    const log = await git.log('main');
    expect(log[0].subject).toBe('fix: correct answer');
    await git.push({ branch: 'fix/answer' });

    const cloneDir = tmp('shipyard-clone-parent-');
    const clone = await LocalGit.clone({ url: bare, destination: path.join(cloneDir, 'clone'), branch: 'fix/answer' });
    expect(fs.readFileSync(path.join(clone.workspace, 'app.ts'), 'utf8')).toContain('42');
    expect((await clone.status()).branch).toBe('fix/answer');
  });

  it('returns committed=false when there is nothing to commit', async () => {
    const work = tmp('shipyard-empty-');
    const git = await LocalGit.init(work);
    fs.writeFileSync(path.join(work, 'a.txt'), 'a');
    await git.commitAll('one');
    const second = await git.commitAll('two');
    expect(second.committed).toBe(false);
  });

  it('inserts tokens only into a URL copy for a single push', () => {
    const url = withToken('https://github.com/acme/widgets.git', 'ghp_secret');
    expect(url).toContain('x-access-token');
    expect(url).toContain('ghp_secret');
    expect(withToken('/tmp/repo.git', 'token')).toBe('/tmp/repo.git');
  });
});

describe('GitHubHost', () => {
  let mock!: MockGitHubServer;
  let host!: GitHubHost;

  async function setup(): Promise<void> {
    mock = await createMockGitHubServer();
    servers.push(mock);
    const cloneUrl = 'https://github.com/acme/widgets.git';
    mock.seedRepository({ owner: 'acme', name: 'widgets', cloneUrl });
    host = new GitHubHost({ fullName: 'acme/widgets', token: 'mock-github-token', baseUrl: mock.url });
  }

  it('creates, reads and updates pull requests', async () => {
    await setup();
    const repo = await host.getRepository();
    expect(repo.defaultBranch).toBe('main');
    const pr = await host.createPullRequest({ title: 'Fix widget', body: 'Body', head: 'fix/widget', base: 'main', draft: true });
    expect(pr.number).toBe(1);
    expect(pr.draft).toBe(true);
    expect(pr.url).toContain('/pull/1');
    const fetched = await host.getPullRequest(pr.number);
    expect(fetched.title).toBe('Fix widget');
    const updated = await host.updatePullRequest(pr.number, { title: 'Fix widget correctly' });
    expect(updated.title).toBe('Fix widget correctly');
    await expect(host.createPullRequest({ title: 'dup', body: '', head: 'fix/widget', base: 'main' })).rejects.toThrow(/422/);
  });

  it('reads review comments, replies, and posts issue comments', async () => {
    await setup();
    const pr = await host.createPullRequest({ title: 'Fix', body: '', head: 'fix/x', base: 'main' });
    const seeded = mock.addReviewComment(pr.number, { body: 'Please add a test', path: 'src/a.ts', line: 12 });
    const comments = await host.listReviewComments(pr.number);
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ author: 'reviewer', path: 'src/a.ts', line: 12, body: 'Please add a test' });
    const reply = await host.replyToReviewComment(pr.number, String(seeded.id), 'Added a regression test.');
    expect(reply.inReplyToId).toBe(String(seeded.id));
    expect((await host.listReviewComments(pr.number)).length).toBe(2);
    const issueComment = await host.createIssueComment(pr.number, 'Iteration complete');
    expect(issueComment.body).toBe('Iteration complete');
    expect((await host.listIssueComments(pr.number)).length).toBe(1);
  });

  it('aggregates check runs and commit statuses', async () => {
    await setup();
    const pr = await host.createPullRequest({ title: 'Fix', body: '', head: 'fix/x', base: 'main' });
    mock.setChecks('fix/x', [
      { name: 'unit', status: 'completed', conclusion: 'success' },
      { name: 'lint', status: 'completed', conclusion: 'success' },
    ]);
    expect((await host.getChecks(pr.number, 'fix/x')).state).toBe('success');

    mock.setChecks('fix/x', [
      { name: 'unit', status: 'completed', conclusion: 'failure', summary: '2 tests failed' },
      { name: 'lint', status: 'completed', conclusion: 'success' },
    ]);
    const failing = await host.getChecks(pr.number, 'fix/x');
    expect(failing.state).toBe('failure');
    expect(failing.checks.find((check) => check.name === 'unit')?.details).toContain('2 tests');

    mock.setChecks('fix/x', [{ name: 'e2e', status: 'in_progress', conclusion: null }]);
    expect((await host.getChecks(pr.number, 'fix/x')).state).toBe('pending');
  });

  it('lists CI runs and rejects bad credentials', async () => {
    await setup();
    mock.addWorkflowRun({ name: 'CI', status: 'completed', conclusion: 'failure', headSha: 'abc123', branch: 'fix/x' });
    const runs = await host.listPipelineRuns({ headSha: 'abc123' });
    expect(runs).toHaveLength(1);
    expect(runs[0].conclusion).toBe('failure');

    const unauthorized = new GitHubHost({ fullName: 'acme/widgets', token: 'wrong', baseUrl: mock.url });
    await expect(unauthorized.getRepository()).rejects.toThrow(/401/);
  });

  it('refuses to build a host for local repositories', () => {
    expect(() => createGitHost({ provider: 'local', fullName: 'local/repo' })).toThrow(/local repositories/);
  });
});

describe('GitLabHost', () => {
  it('maps merge requests, discussions and pipelines', async () => {
    const requests: { method: string; url: string; body: any }[] = [];
    let pipelineReads = 0;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk) => chunks.push(chunk as Buffer));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const body = raw ? JSON.parse(raw) : {};
        requests.push({ method: req.method ?? 'GET', url: req.url ?? '', body });
        const send = (payload: unknown, status = 200) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(payload));
        };
        const url = req.url ?? '';
        if (url === '/projects/acme%2Fwidgets' && req.method === 'GET') {
          return send({ path_with_namespace: 'acme/widgets', default_branch: 'main', http_url_to_repo: 'https://gitlab.com/acme/widgets.git', web_url: 'https://gitlab.com/acme/widgets', visibility: 'private', description: 'x' });
        }
        if (url.startsWith('/projects/acme%2Fwidgets/merge_requests') && url.endsWith('/merge_requests') && req.method === 'POST') {
          return send({ iid: 7, web_url: 'https://gitlab.com/acme/widgets/-/merge_requests/7', title: body.title, state: 'opened', created_at: '2024-01-01T00:00:00Z', source_branch: body.source_branch, target_branch: body.target_branch, draft: /^Draft:/.test(body.title) }, 201);
        }
        if (url === '/projects/acme%2Fwidgets/merge_requests/7' && req.method === 'GET') {
          return send({ iid: 7, web_url: 'https://gitlab.com/acme/widgets/-/merge_requests/7', title: 'Fix', state: 'opened', created_at: '2024-01-01T00:00:00Z', source_branch: 'fix/x', target_branch: 'main' });
        }
        if (url.startsWith('/projects/acme%2Fwidgets/merge_requests/7/discussions') && req.method === 'GET') {
          return send([
            {
              id: 'disc1',
              notes: [
                { id: 1, body: 'Add a test', author: { username: 'reviewer' }, created_at: '2024-01-02T00:00:00Z', position: { new_path: 'src/a.ts', new_line: 4 } },
                { id: 2, body: 'Agreed', author: { username: 'reviewer' }, created_at: '2024-01-02T00:01:00Z', system: false },
              ],
            },
          ]);
        }
        if (url.includes('/discussions/disc1/notes') && req.method === 'POST') {
          return send({ id: 3, body: body.body, author: { username: 'shipyard-agent' }, created_at: '2024-01-03T00:00:00Z' }, 201);
        }
        if (url.startsWith('/projects/acme%2Fwidgets/merge_requests/7/pipelines') && req.method === 'GET') {
          pipelineReads += 1;
          return send([{ id: 99, status: 'failed', sha: 'abc' }]);
        }
        if (url.startsWith('/projects/acme%2Fwidgets/pipelines/99/jobs')) {
          return send([{ id: 1, name: 'unit', status: 'failed', web_url: 'https://gitlab.com/job/1', failure_reason: 'script_failure' }]);
        }
        if (url.startsWith('/projects/acme%2Fwidgets/pipelines?') && req.method === 'GET') {
          return send([{ id: 99, status: 'failed', ref: 'fix/x', sha: 'abc', web_url: 'https://gitlab.com/p/99', created_at: '2024-01-03T00:00:00Z' }]);
        }
        return send({ message: 'Not Found' }, 404);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push({ close: () => new Promise((resolve) => server.close(() => resolve())) });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const host = new GitLabHost({ fullName: 'acme/widgets', token: 'glpat-test', baseUrl });

    expect((await host.getRepository()).defaultBranch).toBe('main');
    const mr = await host.createPullRequest({ title: 'Fix', body: 'Body', head: 'fix/x', base: 'main', draft: true });
    expect(mr.title).toBe('Draft: Fix');
    expect(mr.number).toBe(7);
    const comments = await host.listReviewComments(7);
    expect(comments).toHaveLength(2);
    expect(comments[0]).toMatchObject({ path: 'src/a.ts', line: 4, inReplyToId: null });
    expect(comments[1].inReplyToId).toBe('disc1');
    const reply = await host.replyToReviewComment(7, 'disc1', 'Done');
    expect(reply.body).toBe('Done');
    expect(requests.find((request) => request.url.includes('/merge_requests'))?.body).toBeTruthy();

    const checks = await host.getChecks(7);
    expect(checks.state).toBe('failure');
    expect(checks.checks[0].name).toBe('unit');
    expect(pipelineReads).toBe(1);

    const runs = await host.listPipelineRuns({ headSha: 'abc' });
    expect(runs[0]).toMatchObject({ id: '99', status: 'failed' });
  });
});
