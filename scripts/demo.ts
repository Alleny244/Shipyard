#!/usr/bin/env node
/**
 * Offline end-to-end demo. Uses a real git repository, real tests, the real
 * GitHub adapter against a mock HTTP API, and role-scoped replay scripts.
 * No model API key or network access is required.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildServer } from '../packages/server/src/index.js';
import { createMockGitHubServer } from '../packages/git/src/index.js';

const root = path.resolve(import.meta.dirname, '..');
const demoRoot = path.resolve(process.env.SHIPYARD_DEMO_DIR ?? path.join(root, '.shipyard-demo'));
const dataDir = path.join(demoRoot, 'data');
const source = path.join(demoRoot, 'source');
const remote = path.join(demoRoot, 'remote.git');
const port = Number(process.env.DEMO_PORT ?? 4317);
const keepServing = !process.argv.includes('--exit');

fs.rmSync(demoRoot, { recursive: true, force: true });
fs.mkdirSync(path.join(source, 'src'), { recursive: true });
fs.mkdirSync(path.join(source, 'test'), { recursive: true });

fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'demo-cart', version: '1.0.0', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2));
fs.writeFileSync(path.join(source, 'README.md'), '# Demo cart\n\nA tiny fixture used by the Shipyard offline demo.\n');
fs.writeFileSync(path.join(source, 'src', 'cart.js'), `export function total(items) {\n  return items.reduce((sum, item) => sum + item.price * (item.quantity ?? 1), 0);\n}\n`);
fs.writeFileSync(path.join(source, 'test', 'cart.test.js'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.js';\n\ntest('sums line items', () => {\n  assert.equal(total([{ price: 2, quantity: 2 }, { price: 3 }]), 7);\n});\n`);

const git = (...args: string[]) => execFileSync('git', args, { cwd: source, stdio: 'pipe', encoding: 'utf8' });
git('init', '-b', 'main');
git('config', 'user.email', 'demo@shipyard.local');
git('config', 'user.name', 'Shipyard Demo');
git('add', '.');
git('commit', '-m', 'demo fixture');
execFileSync('git', ['init', '--bare', remote], { stdio: 'pipe' });
git('remote', 'add', 'origin', remote);
git('push', '-u', 'origin', 'main');

const mock = await createMockGitHubServer({ token: 'demo-token', requireAuth: true });
const repository = mock.seedRepository({ owner: 'shipyard-demo', name: 'cart', defaultBranch: 'main', cloneUrl: remote, description: 'Offline demo fixture' });
process.env.GITHUB_TOKEN = 'demo-token';
process.env.GITHUB_API_URL = mock.url;

const plan = {
  objective: 'Make an empty cart total zero without throwing',
  summary: 'Guard the empty list, preserve line-item math and add a regression test.',
  risks: ['Empty carts are common on first page load'],
  validation: { commands: ['node --test'], criteria: ['An empty cart totals 0', 'Existing line-item totals are unchanged'] },
  steps: [{
    title: 'Guard the empty cart total',
    description: 'Return 0 when there are no items and add a regression test covering the empty cart.',
    agentRole: 'developer',
    skills: ['bug-fixing', 'test-authoring'],
  }],
};

const scripts = {
  product: [{ say: '## Problem\nAn empty cart throws because `reduce` is called on `undefined`.\n\n## Acceptance criteria\n- `total([])` returns `0`\n- Existing line-item totals are unchanged' }],
  architect: [{ say: JSON.stringify(plan) }],
  developer: [
    {
      tool: 'write_file',
      args: {
        path: 'src/cart.js',
        content: `export function total(items) {\n  return (items ?? []).reduce((sum, item) => sum + item.price * (item.quantity ?? 1), 0);\n}\n`,
      },
    },
    {
      tool: 'write_file',
      args: {
        path: 'test/cart.test.js',
        content: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.js';\n\ntest('sums line items', () => {\n  assert.equal(total([{ price: 2, quantity: 2 }, { price: 3 }]), 7);\n});\n\ntest('empty cart totals zero', () => {\n  assert.equal(total([]), 0);\n  assert.equal(total(undefined), 0);\n});\n`,
      },
    },
    { say: 'Guarded the empty list and added a regression test for `total([])` and `total(undefined)`.' },
  ],
  qe: [{ say: 'The regression test covers both empty inputs and the original behavior.' }],
  reviewer: [{ tag: 'json', say: '[]' }],
};

const webDist = path.join(root, 'apps/web/dist');
if (!fs.existsSync(path.join(webDist, 'index.html'))) {
  console.log('Building the web UI once for the demo…');
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build'], { cwd: path.join(root, 'apps/web'), stdio: 'inherit' });
}

const server = await buildServer({ dataDir, staticDir: webDist, port });
const http = server.app.listen(port, '127.0.0.1');
await new Promise<void>((resolve) => http.once('listening', () => resolve()));
const base = `http://127.0.0.1:${port}`;

const request = async (method: string, endpoint: string, body?: unknown) => {
  const response = await fetch(`${base}${endpoint}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${endpoint}: ${response.status} ${payload?.error ?? text}`);
  return payload;
};

try {
  console.log('Shipyard offline demo');
  console.log(`  fixture: ${source}`);
  console.log(`  remote:  ${remote}`);
  console.log(`  mock GitHub: ${mock.url}\n`);

  const settings = await request('GET', '/api/settings');
  await request('PATCH', '/api/settings', {
    autonomy: { ...settings.autonomy, allowPush: true, requirePlanApproval: false },
    defaults: { ...settings.defaults, autoPush: true, autoCreatePr: true, autonomy: 'autonomous' },
  });

  const repo = await request('POST', '/api/repositories', {
    provider: 'github',
    fullName: repository.fullName,
    url: repository.webUrl,
    cloneUrl: remote,
    localPath: source,
    defaultBranch: 'main',
    description: repository.description,
    config: { installCommand: 'true', testCommand: 'node --test', testTimeoutSeconds: 120, env: { GIT_HOST_API_URL: mock.url } },
  });
  await request('POST', `/api/repositories/${repo.id}/analyze`);
  console.log('✓ repository analyzed');

  const task = await request('POST', '/api/tasks', {
    repositoryId: repo.id,
    title: 'Fix empty cart total',
    description: 'An empty cart throws because reduce is called on undefined. total([]) must return 0 and existing line-item totals must remain unchanged. Add a regression test.',
    type: 'bug_fix',
    autonomy: 'autonomous',
    autoPush: true,
    autoCreatePr: true,
    metadata: { replayScripts: scripts },
  });
  console.log(`✓ task created: ${task.id}`);
  await request('POST', `/api/tasks/${task.id}/run`, { push: true, createPullRequest: true });

  let current = task;
  let lastPhase = '';
  const started = Date.now();
  while (!['completed', 'failed', 'cancelled'].includes(current.status)) {
    if (Date.now() - started > 120_000) throw new Error(`demo timed out while ${current.status}/${current.phase}`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    current = await request('GET', `/api/tasks/${task.id}`);
    const line = `${current.status} / ${current.phase} — ${current.metrics.stepsCompleted}/${current.metrics.stepsTotal} steps`;
    if (line !== lastPhase) {
      lastPhase = line;
      console.log(`  ${line}`);
    }
  }

  if (current.status !== 'completed') throw new Error(`task ${current.status}: ${current.error ?? 'unknown error'}`);

  console.log('✓ pipeline completed');
  console.log(`  branch:      ${current.branch}`);
  console.log(`  tests:       ${current.metrics.testsPassed} passed, ${current.metrics.testsFailed} failed`);
  console.log(`  agent runs:  ${current.metrics.agentRuns} (${current.metrics.toolCalls} tool calls)`);
  console.log(`  pull request: ${current.pr?.url ?? 'not created'}`);
  console.log(`  events:      ${server.store.listEvents(task.id, 0, 1000).length} persisted`);

  const remoteShow = execFileSync('git', ['--git-dir', remote, 'show', `${current.branch}:src/cart.js`], { encoding: 'utf8' });
  console.log('\nCommitted implementation (from the bare remote):');
  console.log(remoteShow.trim().split('\n').map((line) => `  ${line}`).join('\n'));
  console.log(`\nMock pull requests: ${mock.state.pullRequests.length}; files changed: ${mock.state.pullRequests[0]?.head ?? 'n/a'}`);

  if (keepServing) {
    console.log(`\nOpen ${base} to inspect the task, events, artifacts and delivery in the web UI.`);
    console.log('Press Ctrl+C to stop the demo.\n');
    await new Promise<void>((resolve) => {
      process.on('SIGINT', () => resolve());
      process.on('SIGTERM', () => resolve());
    });
  }
} catch (error) {
  console.error(`\nDemo failed: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  http.close();
  await server.close();
  await mock.close();
}
