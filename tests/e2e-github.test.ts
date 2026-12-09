import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Server } from 'node:http';
import { buildServer, type ShipyardServer } from '../packages/server/src/index.js';
import { createMockGitHubServer, type MockGitHubServer } from '../packages/git/src/index.js';

const TOKEN = 'mock-token-e2e-secret';

const PLAN = {
  objective: 'Fix empty cart total',
  summary: 'Guard the empty list and add a regression test.',
  risks: [],
  validation: { commands: ['node --test'], criteria: ['An empty cart totals zero'] },
  steps: [{ title: 'Guard the empty cart total', description: 'Return 0 for an empty list and add a test.', agentRole: 'developer', skills: ['bug-fixing'] }],
};

const SCRIPTS = {
  product: [{ say: '## Problem\nThe cart crashes when empty.\n\n## Acceptance criteria\n- An empty cart totals zero' }],
  architect: [{ say: JSON.stringify(PLAN) }],
  developer: [
    { tool: 'write_file', args: { path: 'src/cart.js', content: 'export function total(items) {\n  return (items ?? []).reduce((sum, item) => sum + item, 0);\n}\n' } },
    { tool: 'write_file', args: { path: 'test/cart.test.js', content: "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.js';\ntest('sums items', () => { assert.equal(total([2, 3]), 5); });\ntest('empty totals zero', () => { assert.equal(total([]), 0); });\n" } },
    { say: 'Guarded the empty list and added a regression test.' },
  ],
  reviewer: [{ say: '[]' }],
  qe: [{ say: 'Tests pass.' }],
};

async function waitFor(check: () => Promise<any>, predicate: (value: any) => boolean, timeoutMs = 30_000): Promise<any> {
  const started = Date.now();
  let last: any;
  while (Date.now() - started < timeoutMs) {
    last = await check();
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`condition not met: ${JSON.stringify(last)?.slice(0, 1000)}`);
}

describe('end-to-end delivery through the GitHub adapter', () => {
  let dir: string;
  let source: string;
  let remote: string;
  let mock: MockGitHubServer;
  let server: ShipyardServer;
  let http: Server;
  let base: string;
  let previousToken: string | undefined;
  let previousApi: string | undefined;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipyard-e2e-'));
    source = path.join(dir, 'source');
    remote = path.join(dir, 'remote.git');
    fs.mkdirSync(path.join(source, 'src'), { recursive: true });
    fs.mkdirSync(path.join(source, 'test'), { recursive: true });
    fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'cart', version: '1.0.0', type: 'module', scripts: { test: 'node --test' } }, null, 2));
    fs.writeFileSync(path.join(source, 'src', 'cart.js'), 'export function total(items) {\n  return items.reduce((sum, item) => sum + item, 0);\n}\n');
    fs.writeFileSync(path.join(source, 'test', 'cart.test.js'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.js';\ntest('sums', () => { assert.equal(total([2, 3]), 5); });\n");
    fs.writeFileSync(path.join(source, 'README.md'), '# Cart\n\nFixture.\n');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: source, stdio: 'pipe' });
    git('init', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Shipyard Test');
    git('add', '.');
    git('commit', '-m', 'fixture');
    execFileSync('git', ['init', '--bare', remote], { stdio: 'pipe' });
    git('remote', 'add', 'origin', remote);
    git('push', '-u', 'origin', 'main');

    mock = await createMockGitHubServer({ token: TOKEN });
    mock.seedRepository({ owner: 'acme', name: 'cart', defaultBranch: 'main', cloneUrl: remote });
    previousToken = process.env.GITHUB_TOKEN;
    previousApi = process.env.GITHUB_API_URL;
    process.env.GITHUB_TOKEN = TOKEN;
    process.env.GITHUB_API_URL = mock.url;

    server = await buildServer({ dataDir: path.join(dir, 'data'), staticDir: path.join(dir, 'no-web') });
    http = server.app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => http.once('listening', () => resolve()));
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    if (previousToken === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = previousToken;
    if (previousApi === undefined) delete process.env.GITHUB_API_URL; else process.env.GITHUB_API_URL = previousApi;
    await new Promise<void>((resolve) => http.close(() => resolve()));
    await server.close();
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('pushes a branch, opens a real HTTP pull request and never persists the token', async () => {
    const settings = await fetch(`${base}/api/settings`).then((res) => res.json());
    await fetch(`${base}/api/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ autonomy: { ...settings.autonomy, allowPush: true, requirePlanApproval: false }, defaults: { ...settings.defaults, autonomy: 'autonomous', autoPush: true, autoCreatePr: true } }),
    });

    const repository = await fetch(`${base}/api/repositories`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'github',
        fullName: 'acme/cart',
        url: 'https://github.com/acme/cart',
        cloneUrl: remote,
        localPath: source,
        defaultBranch: 'main',
        config: { installCommand: 'true', testCommand: 'node --test', testTimeoutSeconds: 120, env: { GIT_HOST_API_URL: mock.url } },
      }),
    }).then((res) => res.json());
    await fetch(`${base}/api/repositories/${repository.id}/analyze`, { method: 'POST' });

    const task = await fetch(`${base}/api/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ repositoryId: repository.id, title: 'Fix empty cart total', description: 'An empty cart should total zero instead of crashing.', type: 'bug_fix', autonomy: 'autonomous', autoPush: true, autoCreatePr: true, metadata: { replayScripts: SCRIPTS } }),
    }).then((res) => res.json());

    await fetch(`${base}/api/tasks/${task.id}/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ push: true, createPullRequest: true }) });
    const completed = await waitFor(() => fetch(`${base}/api/tasks/${task.id}`).then((res) => res.json()), (value) => value.status === 'completed' || value.status === 'failed');
    expect(completed.status).toBe('completed');
    expect(completed.pr?.number).toBe(1);
    expect(completed.pr?.state).toBe('open');
    expect(completed.metrics.testsPassed).toBeGreaterThan(0);

    expect(mock.state.pullRequests).toHaveLength(1);
    const pullRequest = mock.state.pullRequests[0];
    expect(pullRequest.head).toBe(completed.branch);
    expect(pullRequest.body).toContain('Fix empty cart total');
    expect(pullRequest.body).toContain('Generated by Shipyard');

    const branches = execFileSync('git', ['--git-dir', remote, 'branch', '--list', 'shipyard/*'], { encoding: 'utf8' }).trim();
    expect(branches).toContain('shipyard/');
    const branch = branches.replace(/^\*?\s*/, '');
    const content = execFileSync('git', ['--git-dir', remote, 'show', `${branch}:src/cart.js`], { encoding: 'utf8' });
    expect(content).toContain('items ?? []');

    const workspace = String(completed.workspacePath);
    const gitConfig = fs.readFileSync(path.join(workspace, '.git', 'config'), 'utf8');
    expect(gitConfig).not.toContain(TOKEN);
    expect(gitConfig).not.toContain('x-access-token');

    const storedRepository = await fetch(`${base}/api/repositories/${repository.id}`).then((res) => res.json());
    expect(JSON.stringify(storedRepository)).not.toContain(TOKEN);
    expect(storedRepository.cloneUrl).toBe(remote);
    expect(JSON.stringify(completed)).not.toContain(TOKEN);

    const audit = await fetch(`${base}/api/audit`).then((res) => res.json());
    expect(JSON.stringify(audit)).not.toContain(TOKEN);
    for (const artifact of completed.artifacts) {
      const body = await fetch(`${base}/api/tasks/${task.id}/artifacts/${artifact.id}`).then((res) => res.text());
      expect(body).not.toContain(TOKEN);
    }
  }, 45_000);
});
