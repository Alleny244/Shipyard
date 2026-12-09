import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compactMessages,
  extractJson,
  parseFindings,
  parsePlan,
  runAgent,
  ToolRegistry,
  classifyTask,
} from '../packages/agents/src/index.js';
import { ShipyardStore } from '../packages/store/src/index.js';
import { EventBus, newId, nowIso, type LlmMessage, type LlmProvider, type LlmRequest, type LlmResponse, type TaskRecord } from '../packages/shared/src/index.js';
import { LocalGit } from '../packages/git/src/index.js';
import { LocalSandboxDriver } from '../packages/sandbox/src/index.js';

class ScriptedProvider implements LlmProvider {
  readonly id = 'scripted';
  readonly label = 'Scripted test provider';
  readonly kind = 'replay' as const;
  readonly supportsTools = true;
  calls = 0;
  constructor(private readonly script: ((request: LlmRequest, call: number) => LlmResponse)[]) {}
  async chat(request: LlmRequest): Promise<LlmResponse> {
    const handler = this.script[Math.min(this.calls, this.script.length - 1)];
    this.calls += 1;
    return handler(request, this.calls - 1);
  }
  async listModels(): Promise<string[]> {
    return ['scripted-1'];
  }
  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    return { ok: true, detail: 'scripted' };
  }
}

function response(content: string, toolCalls: LlmResponse['toolCalls'] = []): LlmResponse {
  return { providerId: 'scripted', model: 'scripted-1', content, toolCalls, usage: { inputTokens: 11, outputTokens: 7 }, stopReason: toolCalls.length ? 'tool_calls' : 'stop' };
}

function makeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  const now = nowIso();
  return {
    id: newId('task'),
    title: 'Fix empty cart total',
    description: 'The cart total crashes when the cart is empty.',
    type: 'bug_fix',
    typeConfidence: 0.9,
    status: 'queued',
    phase: 'queued',
    repositoryId: null,
    providerId: 'scripted',
    model: 'scripted-1',
    autonomy: 'supervised',
    baseBranch: 'main',
    branch: null,
    workspacePath: null,
    plan: null,
    acceptanceCriteria: ['An empty cart reports a total of 0'],
    skillNames: [],
    findings: [],
    summary: null,
    error: null,
    pr: null,
    reviewIterations: 0,
    maxReviewIterations: 2,
    autoPush: false,
    autoCreatePr: false,
    metrics: { stepsTotal: 0, stepsCompleted: 0, agentRuns: 0, toolCalls: 0, commands: 0, inputTokens: 0, outputTokens: 0, durationMs: 0, testsRun: 0, testsPassed: 0, testsFailed: 0 },
    metadata: {},
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

describe('agent loop', () => {
  let dir: string;
  let store: ShipyardStore;
  let bus: EventBus;
  let workspace: string;
  let task: TaskRecord;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipyard-agents-'));
    workspace = path.join(dir, 'workspace');
    fs.mkdirSync(path.join(workspace, 'src'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'src', 'cart.ts'), 'export function total(items: number[]): number {\n  return items.reduce((sum, item) => sum + item, 0);\n}\n');
    store = ShipyardStore.open({ inMemory: true, masterKey: 'test-key' });
    bus = new EventBus();
    task = store.insertTask(makeTask());
  });

  afterEach(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('executes a tool call, feeds the result back, and records evidence', async () => {
    const events: string[] = [];
    bus.subscribe((event) => events.push(event.type));
    const provider = new ScriptedProvider([
      () => response('I need to inspect the cart implementation.', [{ id: 'call-1', name: 'read_file', arguments: { path: 'src/cart.ts' } }]),
      (request) => {
        const tool = request.messages.find((message) => message.role === 'tool');
        expect(tool?.content).toContain('return items.reduce');
        return response('Read the file. The reported crash needs a different reproduction.');
      },
    ]);
    const tools = new ToolRegistry(
      {
        taskId: task.id,
        repositoryId: null,
        workspace,
        artifactsDir: path.join(dir, 'artifacts'),
        sandbox: new LocalSandboxDriver(workspace),
        git: new LocalGit(workspace),
        store,
        bus,
        agentRunId: null,
      },
      { allowedTools: ['read_file'] },
    );

    const result = await runAgent({
      taskId: task.id,
      repositoryId: null,
      role: 'developer',
      provider,
      model: 'scripted-1',
      userPrompt: 'Inspect the cart bug.',
      tools,
      store,
      bus,
    });

    expect(result.output).toContain('Read the file');
    expect(result.toolCalls).toBe(1);
    expect(result.iterations).toBe(2);
    expect(store.listAgentRuns(task.id)[0]).toMatchObject({ status: 'completed', toolCallCount: 1, output: expect.stringContaining('Read the file') });
    expect(store.listToolInvocations(task.id)[0]).toMatchObject({ tool: 'read_file', isError: false });
    expect(events).toContain('agent.started');
    expect(events).toContain('tool.invoked');
    expect(events).toContain('agent.finished');
  });

  it('forces a final answer when the turn budget is exhausted', async () => {
    const provider = new ScriptedProvider([
      (request) => {
        if (!request.tools?.length) return response('Forced summary: tests passed, evidence gathered.');
        return response('Still working.', [{ id: 'call-loop', name: 'read_file', arguments: { path: 'src/cart.ts' } }]);
      },
    ]);
    const tools = new ToolRegistry({
      taskId: task.id,
      repositoryId: null,
      workspace,
      artifactsDir: path.join(dir, 'artifacts'),
      sandbox: new LocalSandboxDriver(workspace),
      git: new LocalGit(workspace),
      store,
      bus,
      agentRunId: null,
    });
    const result = await runAgent({
      taskId: task.id,
      repositoryId: null,
      role: 'developer',
      provider,
      model: 'scripted-1',
      userPrompt: 'x',
      tools,
      store,
      bus,
      maxTurns: 3,
    });
    expect(result.output).toContain('Forced summary');
    expect(result.output).toContain('forced after exceeding the 3-turn tool budget');
    expect(store.listAgentRuns(task.id)[0]).toMatchObject({ status: 'completed' });
  });

  it('records a failed run when the provider fails', async () => {
    const provider = new ScriptedProvider([
      () => {
        throw new Error('network unavailable');
      },
    ]);
    const tools = new ToolRegistry({
      taskId: task.id,
      repositoryId: null,
      workspace,
      artifactsDir: path.join(dir, 'artifacts'),
      sandbox: new LocalSandboxDriver(workspace),
      git: new LocalGit(workspace),
      store,
      bus,
      agentRunId: null,
    });
    await expect(
      runAgent({ taskId: task.id, repositoryId: null, role: 'developer', provider, model: 'scripted-1', userPrompt: 'x', tools, store, bus }),
    ).rejects.toThrow('network unavailable');
    expect(store.listAgentRuns(task.id)[0]).toMatchObject({ status: 'failed', error: 'network unavailable' });
  });

  it('compacts long transcripts without orphaning tool results', () => {
    const messages: LlmMessage[] = [{ role: 'user', content: 'task' }];
    for (let index = 0; index < 20; index += 1) {
      messages.push({ role: 'assistant', content: `step ${index}`, toolCalls: [{ id: `c${index}`, name: 'read_file', arguments: {} }] });
      messages.push({ role: 'tool', content: 'x'.repeat(5000), toolCallId: `c${index}`, name: 'read_file' });
    }
    const compacted = compactMessages(messages, 5000);
    expect(compacted.length).toBeLessThan(messages.length);
    expect(compacted[0]).toEqual(messages[0]);
    const firstTail = compacted.findIndex((message, index) => index > 1 && message.role !== 'tool');
    expect(compacted[firstTail].role).not.toBe('tool');
  });
});

describe('planning helpers', () => {
  it('extracts bare JSON around prose and fences', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Plan follows: {"a":{"b":2}} trailing')).toEqual({ a: { b: 2 } });
    expect(extractJson('not json')).toBeNull();
  });

  it('parses an architect plan and repairs missing fields', () => {
    const plan = parsePlan(
      JSON.stringify({ objective: 'Fix it', summary: 'One change', steps: [{ title: 'Patch total', description: 'Handle empty input', agentRole: 'developer', skills: ['bug-fixing'] }], validation: { criteria: ['Empty cart is 0'] } }),
      makeTask(),
    );
    expect(plan.plan.steps).toHaveLength(1);
    expect(plan.plan.steps[0]).toMatchObject({ title: 'Patch total', agentRole: 'developer', index: 0, status: 'pending' });
    expect(plan.plan.validation.criteria).toEqual(['Empty cart is 0']);
  });

  it('falls back to a minimal plan for invalid output', () => {
    const plan = parsePlan('I could not produce a plan.', makeTask());
    expect(plan.plan.steps.length).toBeGreaterThan(0);
    expect(plan.warnings[0]).toContain('fallback');
  });

  it('parses reviewer findings and drops malformed entries', () => {
    const parsed = parseFindings(JSON.stringify([{ severity: 'high', title: 'Missing test', detail: 'No regression test', file: 'src/cart.ts', line: 3 }, { nope: true }]));
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.findings[0]).toMatchObject({ severity: 'high', file: 'src/cart.ts', status: 'open' });
  });

  it('classifies task text deterministically', () => {
    expect(classifyTask('Fix a security vulnerability allowing SQL injection').type).toBe('security');
    expect(classifyTask('Upgrade the express dependency').type).toBe('dependency');
    expect(classifyTask('Improve wording in the README docs').type).toBe('documentation');
  });
});
