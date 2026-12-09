import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ShipyardStore, defaultSettings } from '../packages/store/src/index.js';
import { SecretsVault } from '../packages/store/src/secrets.js';
import { newId, nowIso, classifyTaskType, type TaskRecord } from '../packages/shared/src/index.js';

function makeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  const now = nowIso();
  return {
    id: newId('task'),
    title: 'Fix empty cart total',
    description: 'Cart total divides by zero when empty.',
    type: classifyTaskType('Fix empty cart total', 'Cart total divides by zero when empty.').type,
    typeConfidence: classifyTaskType('Fix empty cart total', 'Cart total divides by zero when empty.').confidence,
    status: 'queued',
    phase: 'queued',
    repositoryId: null,
    providerId: 'replay',
    model: 'replay-demo',
    autonomy: 'supervised',
    baseBranch: 'main',
    branch: null,
    workspacePath: null,
    plan: null,
    acceptanceCriteria: [],
    skillNames: [],
    findings: [],
    summary: null,
    error: null,
    pr: null,
    reviewIterations: 0,
    maxReviewIterations: 3,
    autoPush: false,
    autoCreatePr: false,
    metrics: {
      stepsTotal: 0, stepsCompleted: 0, agentRuns: 0, toolCalls: 0, commands: 0,
      inputTokens: 0, outputTokens: 0, durationMs: 0, testsRun: 0, testsPassed: 0, testsFailed: 0,
    },
    metadata: {},
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

describe('SecretsVault', () => {
  it('encrypts and decrypts without exposing plaintext', () => {
    const vault = new SecretsVault(Buffer.alloc(32, 7));
    const encrypted = vault.encrypt('sk-super-secret-value');
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain('sk-super-secret-value');
    expect(vault.decrypt(encrypted)).toBe('sk-super-secret-value');
    expect(vault.mask('sk-super-secret-value')).not.toContain('super');
  });

  it('detects tampering via GCM auth tag', () => {
    const vault = new SecretsVault(Buffer.alloc(32, 3));
    const parts = vault.encrypt('token').split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => vault.decrypt(parts.join(':'))).toThrow();
  });

  it('generates a 0600 master key on first open', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipyard-vault-'));
    SecretsVault.open(dir);
    const mode = fs.statSync(path.join(dir, 'master.key')).mode & 0o777;
    expect(mode).toBe(0o600);
  });
});

describe('ShipyardStore', () => {
  it('migrates, seeds providers and persists settings', () => {
    const store = ShipyardStore.open({ inMemory: true, masterKey: 'test-key' });
    const providers = store.listProviders();
    expect(providers.map((p) => p.id)).toContain('openai');
    expect(providers.filter((p) => p.isDefault)).toHaveLength(1);
    expect(store.getSettings().defaultProviderId).toBe('replay');

    const updated = store.updateSettings({ defaults: { maxReviewIterations: 5 }, reviewLoop: { enabled: false } });
    expect(updated.defaults.maxReviewIterations).toBe(5);
    expect(updated.reviewLoop.enabled).toBe(false);
    expect(updated.autonomy.requirePlanApproval).toBe(defaultSettings().autonomy.requirePlanApproval);
    store.close();
  });

  it('round-trips a task with plan, findings and metrics', () => {
    const store = ShipyardStore.open({ inMemory: true, masterKey: 'test-key' });
    const task = makeTask();
    store.insertTask(task);
    expect(store.getTask(task.id)?.title).toBe(task.title);

    const updated = store.updateTask(task.id, {
      status: 'running',
      phase: 'implementing',
      findings: [{ id: 'f1', severity: 'high', category: 'correctness', title: 'x', detail: 'y', file: 'a.ts', line: 3, suggestion: null, status: 'open', source: 'reviewer', createdAt: nowIso() }],
      metrics: { ...task.metrics, stepsTotal: 4, toolCalls: 2 },
    });
    expect(updated.findings).toHaveLength(1);
    expect(store.getTask(task.id)?.metrics.stepsTotal).toBe(4);
    expect(store.stats().tasks.total).toBe(1);
    store.close();
  });

  it('enforces repository uniqueness and preserves config defaults', () => {
    const store = ShipyardStore.open({ inMemory: true, masterKey: 'test-key' });
    const now = nowIso();
    const repo = {
      id: newId('repo'), provider: 'local' as const, fullName: 'acme/widgets', url: '/tmp/widgets',
      defaultBranch: 'main', cloneUrl: null, localPath: '/tmp/widgets', description: '', private: false,
      config: { instructions: '', installCommand: null, buildCommand: null, testCommand: 'npm test', lintCommand: null,
        typecheckCommand: null, securityCommand: null, containerImage: null, sandbox: 'auto' as const,
        autoPush: false, autoCreatePr: false, env: {}, testTimeoutSeconds: 900 },
      profile: null, createdAt: now, updatedAt: now, lastAnalyzedAt: null,
    };
    store.insertRepository(repo);
    expect(store.findRepositoryByFullName('local', 'acme/widgets')?.id).toBe(repo.id);
    expect(() => store.insertRepository({ ...repo, id: newId('repo') })).toThrow();
    const updated = store.updateRepository(repo.id, { profile: { repoName: 'widgets' } as never });
    expect(updated.profile?.repoName).toBe('widgets');
    store.close();
  });

  it('stores encrypted provider credentials and audit events', () => {
    const store = ShipyardStore.open({ inMemory: true, masterKey: 'test-key' });
    store.upsertProvider({
      id: 'openai', kind: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1',
      defaultModel: 'gpt-4.1', enabled: true, isDefault: true,
    });
    const record = store.upsertProvider({
      id: 'openai', kind: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1',
      defaultModel: 'gpt-4.1', enabled: true, isDefault: true, apiKeySecret: store.vault.encrypt('sk-test-123456789'),
    });
    expect(record.apiKeySecret).not.toContain('sk-test');
    expect(store.getProviderApiKey('openai')).toBe('sk-test-123456789');
    expect(store.getProvider('openai')?.isDefault).toBe(true);

    store.appendAudit({ id: newId('aud'), ts: nowIso(), actor: 'system', action: 'test', taskId: null, repositoryId: null, severity: 'info', detail: 'ok', metadata: {} });
    expect(store.listAudit()).toHaveLength(1);
    store.close();
  });

  it('persists the event log for replayable timelines', () => {
    const store = ShipyardStore.open({ inMemory: true, masterKey: 'test-key' });
    store.appendEvent({ id: 'e1', seq: 1, type: 'task.created', ts: nowIso(), taskId: 't1', repositoryId: null, level: 'info', message: 'created', data: {} });
    store.appendEvent({ id: 'e2', seq: 2, type: 'task.phase', ts: nowIso(), taskId: 't1', repositoryId: null, level: 'info', message: 'planning', data: {} });
    const events = store.listEvents('t1');
    expect(events).toHaveLength(2);
    expect(events[1].type).toBe('task.phase');
    store.close();
  });

  it('supports filters and pagination', () => {
    const store = ShipyardStore.open({ inMemory: true, masterKey: 'test-key' });
    for (let i = 0; i < 5; i += 1) {
      store.insertTask(makeTask({ title: `Task ${i}`, status: i % 2 === 0 ? 'queued' : 'completed' }));
    }
    expect(store.listTasks({ status: 'completed' })).toHaveLength(2);
    expect(store.listTasks({ limit: 2, offset: 2 })).toHaveLength(2);
    expect(store.listTasks({ search: 'Task 3' })).toHaveLength(1);
    store.close();
  });
});
