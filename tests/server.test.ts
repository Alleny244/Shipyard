import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as nodeHttp from 'node:http';
import type { Server } from 'node:http';
import { buildServer, type ShipyardServer } from '../packages/server/src/index.js';
import { newId } from '../packages/shared/src/index.js';

const PLAN = {
  objective: 'Fix empty cart total',
  summary: 'Guard the empty list and add a regression test.',
  risks: [],
  validation: { commands: ['node --test'], criteria: ['An empty cart totals zero'] },
  steps: [{ title: 'Guard the empty cart total', description: 'Return 0 for an empty list and add a test.', agentRole: 'developer', skills: ['bug-fixing'] }],
};

function replayScripts() {
  return {
    product: [{ say: '## Problem\nThe cart crashes when empty.\n\n## Acceptance criteria\n- An empty cart totals zero' }],
    architect: [{ say: JSON.stringify(PLAN) }],
    developer: [
      { tool: 'write_file', args: { path: 'src/cart.js', content: 'export function total(items) {\n  return (items ?? []).reduce((sum, item) => sum + item, 0);\n}\n' } },
      { tool: 'write_file', args: { path: 'test/cart.test.js', content: "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.js';\ntest('sums items', () => { assert.equal(total([2, 3]), 5); });\ntest('empty totals zero', () => { assert.equal(total([]), 0); });\n" } },
      { say: 'Updated the implementation and added a regression test.' },
    ],
    reviewer: [{ say: '[]' }],
    qe: [{ say: 'Tests pass.' }],
  };
}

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

describe('HTTP server', () => {
  let dir: string;
  let source: string;
  let remote: string;
  let server: ShipyardServer;
  let http: Server;
  let base: string;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipyard-server-'));
    source = path.join(dir, 'source');
    remote = path.join(dir, 'remote.git');
    fs.mkdirSync(path.join(source, 'src'), { recursive: true });
    fs.mkdirSync(path.join(source, 'test'), { recursive: true });
    fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'cart', version: '1.0.0', type: 'module', scripts: { test: 'node --test' } }, null, 2));
    fs.writeFileSync(path.join(source, 'src', 'cart.js'), 'export function total(items) {\n  return items.reduce((sum, item) => sum + item, 0);\n}\n');
    fs.writeFileSync(path.join(source, 'test', 'cart.test.js'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.js';\ntest('sums', () => { assert.equal(total([2, 3]), 5); });\n");
    fs.writeFileSync(path.join(source, 'README.md'), '# Cart\n\nFixture.\n');
    fs.writeFileSync(path.join(source, 'TODO.md'), '- TODO: add pagination\n');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: source, stdio: 'pipe' });
    git('init', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Shipyard Test');
    git('add', '.');
    git('commit', '-m', 'fixture');
    execFileSync('git', ['init', '--bare', remote], { stdio: 'pipe' });
    git('remote', 'add', 'origin', remote);
    git('push', '-u', 'origin', 'main');

    server = await buildServer({ dataDir: path.join(dir, 'data'), staticDir: path.join(dir, 'no-web') });
    http = server.app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => http.once('listening', () => resolve()));
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => http.close(() => resolve()));
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('runs a full task through plan approval and delivery approval', async () => {
    const settings = await fetch(`${base}/api/settings`).then((res) => res.json());
    await fetch(`${base}/api/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ autonomy: { ...settings.autonomy, allowPush: true, requirePlanApproval: true } }),
    });

    const repository = await fetch(`${base}/api/repositories`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'local', fullName: 'fixture/cart', localPath: source, cloneUrl: remote, defaultBranch: 'main' }),
    }).then((res) => res.json());
    expect(repository.id).toBeTruthy();

    const analyzed = await fetch(`${base}/api/repositories/${repository.id}/analyze`, { method: 'POST' }).then((res) => res.json());
    expect(analyzed.repository.profile.languages.length).toBeGreaterThan(0);
    await fetch(`${base}/api/repositories/${repository.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ config: { installCommand: 'true', testCommand: 'node --test', testTimeoutSeconds: 120 } }),
    });

    const task = await fetch(`${base}/api/tasks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        repositoryId: repository.id,
        title: 'Fix empty cart total',
        description: 'An empty cart should total zero instead of crashing.',
        type: 'bug_fix',
        autoPush: true,
        metadata: { replayScripts: replayScripts() },
      }),
    }).then((res) => res.json());
    expect(task.status).toBe('queued');

    await fetch(`${base}/api/tasks/${task.id}/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const awaitingPlan = await waitFor(() => fetch(`${base}/api/tasks/${task.id}`).then((res) => res.json()), (value) => value.status === 'awaiting_approval' && value.metadata.pendingApproval === 'plan');
    expect(awaitingPlan.plan.steps.length).toBeGreaterThan(0);

    await fetch(`${base}/api/tasks/${task.id}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'plan', by: 'test' }) });
    const awaitingDelivery = await waitFor(() => fetch(`${base}/api/tasks/${task.id}`).then((res) => res.json()), (value) => value.status === 'awaiting_approval' && value.metadata.pendingApproval === 'delivery');
    expect(awaitingDelivery.metrics.testsPassed).toBeGreaterThan(0);

    await fetch(`${base}/api/tasks/${task.id}/approve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'delivery', by: 'test' }) });
    const completed = await waitFor(() => fetch(`${base}/api/tasks/${task.id}`).then((res) => res.json()), (value) => value.status === 'completed');
    expect(completed.error).toBeNull();
    expect(completed.runs.length).toBeGreaterThanOrEqual(3);
    expect(completed.artifacts.some((artifact: any) => artifact.kind === 'test')).toBe(true);
    expect(completed.events.length).toBeGreaterThan(0);
    expect(completed.branch).toMatch(/^shipyard\//);

    const branches = execFileSync('git', ['--git-dir', remote, 'branch', '--list', 'shipyard/*'], { encoding: 'utf8' }).trim();
    expect(branches).toContain('shipyard/');
    const show = execFileSync('git', ['--git-dir', remote, 'show', `${branches.replace(/^\*?\s*/, '')}:src/cart.js`], { encoding: 'utf8' });
    expect(show).toContain('items ?? []');
  });

  it('lists models for a provider config without saving it', async () => {
    const replay = await fetch(`${base}/api/providers/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'replay' }),
    });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ models: ['replay-demo'] });

    const noModel = await fetch(`${base}/api/providers/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'replay', defaultModel: '' }),
    });
    expect(noModel.status).toBe(200);

    const upstream = nodeHttp.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data: [{ id: 'glm-4.6' }, { id: 'llama-3.3-70b' }] }));
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    upstream.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => upstream.once('listening', () => resolve()));
    const { port } = upstream.address() as import('node:net').AddressInfo;
    try {
      const gateway = await fetch(`${base}/api/providers/models`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'openai-compatible', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'test-key', defaultModel: 'glm' }),
      });
      expect(gateway.status).toBe(200);
      expect(await gateway.json()).toEqual({ models: ['glm-4.6', 'llama-3.3-70b'] });
    } finally {
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });

  it('rejects and reports failures for model listing', async () => {
    const unknown = await fetch(`${base}/api/providers/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'nope' }),
    });
    expect(unknown.status).toBe(400);

    const unreachable = await fetch(`${base}/api/providers/models`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', defaultModel: 'm' }),
    });
    expect(unreachable.status).toBe(502);
    const payload = await unreachable.json();
    expect(payload.models).toEqual([]);
    expect(payload.error).toBeTruthy();
  });

  it('exposes stats, proposals, skills and masked providers', async () => {
    const health = await fetch(`${base}/api/health`).then((res) => res.json());
    expect(health.ok).toBe(true);

    const providers = await fetch(`${base}/api/providers`).then((res) => res.json());
    expect(providers.providers.find((provider: any) => provider.id === 'replay').hasApiKey).toBe(false);
    expect(JSON.stringify(providers)).not.toContain('apiKeySecret');

    const skills = await fetch(`${base}/api/skills`).then((res) => res.json());
    expect(skills.skills.length).toBeGreaterThan(10);
    const one = skills.skills[0];
    const skill = await fetch(`${base}/api/skills/${one.name}`).then((res) => res.json());
    expect(skill.body.length).toBeGreaterThan(10);

    const repository = await fetch(`${base}/api/repositories`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'local', fullName: 'fixture/cart', localPath: source }),
    }).then((res) => res.json());
    const discovery = await fetch(`${base}/api/repositories/${repository.id}/discover`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((res) => res.json());
    expect(discovery.proposals.length).toBeGreaterThan(0);
    const proposals = await fetch(`${base}/api/proposals`).then((res) => res.json());
    expect(proposals.length).toBe(discovery.proposals.length);

    const accepted = await fetch(`${base}/api/proposals/${proposals[0].id}/accept`, { method: 'POST' }).then((res) => res.json());
    expect(accepted.task.repositoryId).toBe(repository.id);

    const stats = await fetch(`${base}/api/stats`).then((res) => res.json());
    expect(stats.tasks.total).toBe(1);
    expect(stats.repositories).toBe(1);
  });

  it('creates a task from an issue URL and refuses unsafe URLs', async () => {
    vi.stubEnv('SHIPYARD_FETCH_ALLOW_PRIVATE', '1');
    const issueHttp = nodeHttp.createServer((req, res) => {
      if (req.url === '/issue') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(
          '<html><head><title>Empty cart crashes</title></head><body><p>total([]) throws instead of returning 0.</p><p>Criterion: an empty cart totals zero.</p></body></html>',
        );
        return;
      }
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    });
    issueHttp.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => issueHttp.once('listening', () => resolve()));
    const issueAddress = issueHttp.address();
    if (!issueAddress || typeof issueAddress === 'string') throw new Error('no address');
    const issueUrl = `http://127.0.0.1:${issueAddress.port}/issue`;

    try {
      const post = (body: unknown) =>
        fetch(`${base}/api/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

      const created = await post({ issueUrl }).then((res) => res.json());
      expect(created.title).toBe('Empty cart crashes');
      expect(created.description).toContain('total([]) throws instead of returning 0.');
      expect(created.description).toContain('Criterion: an empty cart totals zero.');
      expect(created.metadata.sourceUrl).toBe(issueUrl);
      expect(created.metadata.sourceKind).toBe('web');

      const combined = await post({ issueUrl, title: 'Custom title', description: 'Extra operator note.' }).then((res) => res.json());
      expect(combined.title).toBe('Custom title');
      expect(combined.description.indexOf('Extra operator note.')).toBeGreaterThan(combined.description.indexOf('total([]) throws'));

      vi.unstubAllEnvs();
      const blocked = await post({ issueUrl: 'http://169.254.169.254/latest/meta-data' });
      expect(blocked.status).toBe(400);
      expect((await blocked.json()).error).toContain('could not read issueUrl');
    } finally {
      vi.unstubAllEnvs();
      await new Promise<void>((resolve) => issueHttp.close(() => resolve()));
    }
  });

  it('rejects unauthenticated API calls when a token is configured', async () => {
    const secured = await buildServer({ dataDir: path.join(dir, 'secured'), apiToken: 'secret-token', staticDir: path.join(dir, 'no-web') });
    const securedHttp = secured.app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => securedHttp.once('listening', () => resolve()));
    const address = securedHttp.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const securedBase = `http://127.0.0.1:${address.port}`;
    expect((await fetch(`${securedBase}/api/tasks`)).status).toBe(401);
    expect((await fetch(`${securedBase}/api/tasks`, { headers: { authorization: 'Bearer secret-token' } })).status).toBe(200);
    await new Promise<void>((resolve) => securedHttp.close(() => resolve()));
    await secured.close();
  });
});
