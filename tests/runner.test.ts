import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { TaskRunner } from '../packages/agents/src/index.js';
import { ShipyardStore, defaultRepositoryConfig } from '../packages/store/src/index.js';
import { EventBus, newId, nowIso, type LlmProvider, type LlmRequest, type LlmResponse, type RepositoryRecord, type TaskRecord } from '../packages/shared/src/index.js';
import { WorkspaceManager } from '../packages/sandbox/src/index.js';

class RoleScriptedProvider implements LlmProvider {
  readonly id = 'scripted';
  readonly label = 'Role-scripted provider';
  readonly kind = 'replay' as const;
  readonly supportsTools = true;
  turns: string[] = [];
  constructor(
    private readonly writeTests = true,
    private readonly writeChanges = true,
  ) {}

  async chat(request: LlmRequest): Promise<LlmResponse> {
    const system = request.system ?? '';
    const last = request.messages.at(-1);
    const role = /product analyst/i.test(system)
      ? 'product'
      : /software architect/i.test(system)
        ? 'architect'
        : /software developer/i.test(system)
          ? 'developer'
          : /quality engineer/i.test(system)
            ? 'qe'
            : /code reviewer/i.test(system)
              ? 'reviewer'
              : 'other';
    this.turns.push(`${role}:${last?.role}`);
    const finish = (content: string): LlmResponse => ({ providerId: this.id, model: 'scripted-1', content, toolCalls: [], usage: { inputTokens: 10, outputTokens: 5 }, stopReason: 'stop' });
    if (role === 'product') return finish('## Problem\nAn empty cart should total zero.\n\n## Acceptance criteria\n- An empty cart returns 0');
    if (role === 'architect') {
      return finish(
        JSON.stringify({
          objective: 'Make an empty cart total zero',
          summary: 'Guard the empty list and add a regression test.',
          risks: [],
          validation: { commands: ['node --test'], criteria: ['An empty cart returns 0'] },
          steps: [{ title: 'Guard the empty cart total', description: 'Return 0 for an empty cart and add a test.', agentRole: 'developer', skills: ['bug-fixing'] }],
        }),
      );
    }
    if (role === 'developer') {
      if (!this.writeChanges) return finish('No code changes were necessary.');
      if (last?.role === 'tool') return finish('Updated src/cart.js and added the regression test.');
      const toolCalls = [
        {
          id: `write-${this.turns.length}`,
          name: 'write_file',
          arguments: {
            path: 'src/cart.js',
            content: 'export function total(items) {\n  if (!items || items.length === 0) return 0;\n  return items.reduce((sum, item) => sum + item, 0);\n}\n',
          },
        },
      ];
      if (this.writeTests) {
        toolCalls.push({
          id: `write-test-${this.turns.length}`,
          name: 'write_file',
          arguments: {
            path: 'test/cart.test.js',
            content: "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.js';\ntest('empty cart totals zero', () => { assert.equal(total([]), 0); });\ntest('sums items', () => { assert.equal(total([2, 3]), 5); });\n",
          },
        } as (typeof toolCalls)[number]);
      }
      return {
        providerId: this.id,
        model: 'scripted-1',
        content: 'Writing the fix and regression test.',
        toolCalls,
        usage: { inputTokens: 10, outputTokens: 5 },
        stopReason: 'tool_calls',
      };
    }
    if (role === 'reviewer') return finish('[]');
    return finish('No further action required.');
  }

  async listModels(): Promise<string[]> {
    return ['scripted-1'];
  }
  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    return { ok: true, detail: 'scripted' };
  }
}

function makeTask(repositoryId: string): TaskRecord {
  const now = nowIso();
  return {
    id: newId('task'),
    title: 'Fix empty cart total',
    description: 'The cart total should be zero when there are no items.',
    type: 'bug_fix',
    typeConfidence: 0.91,
    status: 'queued',
    phase: 'queued',
    repositoryId,
    providerId: 'scripted',
    model: 'scripted-1',
    autonomy: 'supervised',
    baseBranch: 'main',
    branch: null,
    workspacePath: null,
    plan: null,
    acceptanceCriteria: ['An empty cart totals zero'],
    skillNames: [],
    findings: [],
    summary: null,
    error: null,
    pr: null,
    reviewIterations: 0,
    maxReviewIterations: 2,
    autoPush: true,
    autoCreatePr: false,
    metrics: { stepsTotal: 0, stepsCompleted: 0, agentRuns: 0, toolCalls: 0, commands: 0, inputTokens: 0, outputTokens: 0, durationMs: 0, testsRun: 0, testsPassed: 0, testsFailed: 0 },
    metadata: {},
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    finishedAt: null,
  };
}

describe('TaskRunner', () => {
  let dir: string;
  let source: string;
  let remote: string;
  let store: ShipyardStore;
  let repository: RepositoryRecord;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipyard-runner-'));
    source = path.join(dir, 'source');
    remote = path.join(dir, 'remote.git');
    fs.mkdirSync(path.join(source, 'src'), { recursive: true });
    fs.mkdirSync(path.join(source, 'test'), { recursive: true });
    fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'cart-fixture', version: '1.0.0', type: 'module', scripts: { test: 'node --test' } }, null, 2));
    fs.writeFileSync(path.join(source, 'src', 'cart.js'), 'export function total(items) {\n  return items.reduce((sum, item) => sum + item, 0);\n}\n');
    fs.writeFileSync(path.join(source, 'test', 'cart.test.js'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.js';\ntest('sums items', () => { assert.equal(total([2, 3]), 5); });\n");
    fs.writeFileSync(path.join(source, 'README.md'), '# Cart fixture\n\nA tiny package used by the Shipyard integration tests.\n');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: source, stdio: 'pipe' });
    git('init', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Shipyard Test');
    git('add', '.');
    git('commit', '-m', 'initial fixture');
    execFileSync('git', ['init', '--bare', remote], { stdio: 'pipe' });
    git('remote', 'add', 'origin', remote);
    git('push', '-u', 'origin', 'main');

    store = ShipyardStore.open({ inMemory: true, masterKey: 'test-key' });
    repository = store.insertRepository({
      id: newId('repo'),
      provider: 'local',
      fullName: 'fixture/cart',
      url: remote,
      defaultBranch: 'main',
      cloneUrl: remote,
      localPath: source,
      description: 'Cart fixture',
      private: false,
      config: { ...defaultRepositoryConfig(), installCommand: 'true', testCommand: 'node --test', testTimeoutSeconds: 120 },
      profile: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      lastAnalyzedAt: null,
    });
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('runs plan -> implementation -> tests -> review -> commit -> push', async () => {
    const dataDir = path.join(dir, 'data');
    const bus = new EventBus();
    const events: { type: string; message: string }[] = [];
    bus.subscribe((event) => {
      events.push({ type: event.type, message: event.message });
      store.appendEvent(event);
    });
    const task = store.insertTask(makeTask(repository.id));
    const runner = new TaskRunner({
      store,
      bus,
      workspaceManager: new WorkspaceManager({ dataDir }),
      resolveProvider: async () => ({ provider: new RoleScriptedProvider(), model: 'scripted-1' }),
    });

    const result = await runner.run(task.id, { autoApprove: true, allowPush: true });
    if (result.status !== 'completed') throw new Error(`task failed: ${result.error}`);
    expect(result.task.status).toBe('completed');
    expect(result.task.plan?.steps[0].status).toBe('completed');
    expect(result.task.metrics.testsPassed).toBeGreaterThan(0);
    expect(result.task.metrics.testsFailed).toBe(0);
    expect(result.task.workspacePath).toContain('workspaces');
    expect(result.task.branch).toMatch(/^shipyard\/fix-empty-cart-total-/);
    expect(events.some((event) => event.type === 'plan.created')).toBe(true);
    expect(events.some((event) => event.type === 'validation.result' && event.message.includes('passed'))).toBe(true);
    expect(events.some((event) => event.type === 'task.completed')).toBe(true);

    const pushed = execFileSync('git', ['--git-dir', remote, 'log', '--oneline', '--all'], { encoding: 'utf8' });
    expect(pushed).toContain('fix: Fix empty cart total');
    const branch = execFileSync('git', ['--git-dir', remote, 'branch', '--list', 'shipyard/*'], { encoding: 'utf8' }).trim().replace(/^\*?\s*/, '');
    expect(branch).toMatch(/^shipyard\//);
    const fixed = execFileSync('git', ['--git-dir', remote, 'show', `${branch}:src/cart.js`], { encoding: 'utf8' });
    expect(fixed).toContain('items.length === 0');
    expect(store.listAgentRuns(task.id).length).toBeGreaterThanOrEqual(3);
    expect(store.listToolInvocations(task.id).some((invocation) => invocation.tool === 'write_file')).toBe(true);
    expect(store.listEvents(task.id).length).toBeGreaterThan(0);
  });

  it('fails instead of reporting success when implementation changes nothing', async () => {
    const bus = new EventBus();
    const events: { type: string; message: string }[] = [];
    bus.subscribe((event) => {
      events.push({ type: event.type, message: event.message });
      store.appendEvent(event);
    });
    const task = store.insertTask(makeTask(repository.id));
    const runner = new TaskRunner({
      store,
      bus,
      workspaceManager: new WorkspaceManager({ dataDir: path.join(dir, 'data') }),
      resolveProvider: async () => ({ provider: new RoleScriptedProvider(true, false), model: 'scripted-1' }),
    });

    const result = await runner.run(task.id, { autoApprove: true, allowPush: false });
    expect(result.status).toBe('failed');
    expect(result.error).toMatch(/no repository changes/i);
    expect(events.some((event) => event.type === 'task.completed')).toBe(false);
    expect(events.some((event) => event.type === 'task.failed')).toBe(true);
  });

  it('stops for plan approval and resumes after approval', async () => {
    const bus = new EventBus();
    const task = store.insertTask(makeTask(repository.id));
    const runner = new TaskRunner({
      store,
      bus,
      workspaceManager: new WorkspaceManager({ dataDir: path.join(dir, 'data') }),
      resolveProvider: async () => ({ provider: new RoleScriptedProvider(), model: 'scripted-1' }),
    });
    const first = await runner.run(task.id, { requirePlanApproval: true });
    expect(first.status).toBe('awaiting_approval');
    expect(first.awaitingApproval).toBe('plan');
    expect(store.getTask(task.id)?.metadata.pendingApproval).toBe('plan');

    const second = await runner.run(task.id, { approvePlan: true, allowPush: false });
    expect(second.status).toBe('completed');
    expect(store.getTask(task.id)?.plan?.approvedAt).toBeTruthy();
  });

  it('reports a failing test suite as a failure instead of completing', async () => {
    fs.writeFileSync(path.join(source, 'test', 'cart.test.js'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from '../src/cart.js';\ntest('fails on purpose', () => { assert.equal(total([2, 3]), 6); });\n");
    const git = (...args: string[]) => execFileSync('git', args, { cwd: source, stdio: 'pipe' });
    git('add', '.');
    git('commit', '-m', 'failing test');
    git('push', 'origin', 'main');
    const task = store.insertTask(makeTask(repository.id));
    const runner = new TaskRunner({
      store,
      bus: new EventBus(),
      workspaceManager: new WorkspaceManager({ dataDir: path.join(dir, 'data') }),
      resolveProvider: async () => ({ provider: new RoleScriptedProvider(false), model: 'scripted-1' }),
    });
    const result = await runner.run(task.id, { autoApprove: true, allowPush: false, maxReviewIterations: 0 });
    expect(result.status).toBe('failed');
    expect(result.error).toMatch(/Tests failed/);
    expect(store.getTask(task.id)?.status).toBe('failed');
  });
});
