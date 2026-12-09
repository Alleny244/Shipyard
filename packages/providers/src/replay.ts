import type { LlmProvider, LlmRequest, LlmResponse, LlmToolCall } from '@shipyard/shared';
import { estimateTokens } from '@shipyard/shared';
import type { ProviderAdapterOptions } from './base.js';

export interface ReplayStep {
  /** Tool to call. When omitted the step produces an assistant message. */
  tool?: string;
  args?: Record<string, unknown>;
  /** Assistant text emitted alongside the tool call, or the final answer. */
  say?: string;
  /** Optional token accounting so metrics look realistic in demos. */
  usage?: { inputTokens?: number; outputTokens?: number };
}

/**
 * Deterministic provider for offline demos, tests and CI. It replays a scripted
 * sequence of tool calls, advancing one step per assistant turn. It is clearly
 * labelled in the UI and never pretends to be a real model.
 *
 * The script is derived from the task's `demoScript` metadata (see
 * `ProviderFactoryOptions.replayScript`); an unscripted replay returns a single
 * explanatory message so nothing is silently fabricated.
 */
export class ReplayProvider implements LlmProvider {
  readonly id: string;
  readonly label: string;
  readonly kind: LlmProvider['kind'] = 'replay';
  readonly supportsTools = true;
  private readonly steps: ReplayStep[];
  private readonly models: string[];

  constructor(options: ProviderAdapterOptions & { script?: ReplayStep[]; models?: string[] }) {
    this.id = options.id;
    this.label = options.label;
    this.steps = sanitiseScript(options.script);
    this.models = options.models ?? ['replay-demo'];
  }

  async chat(request: LlmRequest): Promise<LlmResponse> {
    // Count completed tool turns from the transcript. Each tool result is one
    // completed step, so the next assistant turn is the following step.
    const completed = request.messages.filter((message) => message.role === 'tool').length;
    const step = this.steps[completed];

    if (!step) {
      const text =
        this.steps.length === 0
          ? 'Replay provider has no script for this run. Configure a real model provider to perform autonomous work.'
          : `Replay script complete (${this.steps.length} steps). Nothing further to do.`;
      return {
        providerId: this.id,
        model: request.model,
        content: text,
        toolCalls: [],
        usage: { inputTokens: estimateTokens(JSON.stringify(request.messages)), outputTokens: estimateTokens(text) },
        stopReason: 'stop',
      };
    }

    if (!step.tool) {
      const text = step.say ?? 'Replay step complete.';
      return {
        providerId: this.id,
        model: request.model,
        content: text,
        toolCalls: [],
        usage: {
          inputTokens: step.usage?.inputTokens ?? estimateTokens(JSON.stringify(request.messages)),
          outputTokens: step.usage?.outputTokens ?? estimateTokens(text),
        },
        stopReason: 'stop',
      };
    }

    const call: LlmToolCall = {
      id: `replay_call_${completed + 1}`,
      name: step.tool,
      arguments: step.args ?? {},
      rawArguments: JSON.stringify(step.args ?? {}),
    };
    return {
      providerId: this.id,
      model: request.model,
      content: step.say ?? '',
      toolCalls: [call],
      usage: {
        inputTokens: step.usage?.inputTokens ?? estimateTokens(JSON.stringify(request.messages)),
        outputTokens: step.usage?.outputTokens ?? estimateTokens(step.say ?? ''),
      },
      stopReason: 'tool_calls',
    };
  }

  async listModels(): Promise<string[]> {
    return [...this.models];
  }

  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    return {
      ok: true,
      detail: `offline replay provider (${this.steps.length} scripted step${this.steps.length === 1 ? '' : 's'})`,
    };
  }
}

function sanitiseScript(script: ReplayStep[] | undefined): ReplayStep[] {
  if (!Array.isArray(script)) return [];
  return script
    .filter((step): step is ReplayStep => typeof step === 'object' && step !== null)
    .map((step) => ({
      tool: typeof step.tool === 'string' ? step.tool : undefined,
      args: step.args && typeof step.args === 'object' ? step.args : {},
      say: typeof step.say === 'string' ? step.say : undefined,
      usage: step.usage,
    }));
}

export type RoleReplayScripts = Partial<Record<import('@shipyard/shared').AgentRole, ReplayStep[]>>;

/** Infer an agent role from the system prompt used by the built-in definitions. */
export function detectReplayRole(system: string | undefined): import('@shipyard/shared').AgentRole {
  const text = system ?? '';
  if (/product analyst/i.test(text)) return 'product';
  if (/software architect/i.test(text)) return 'architect';
  if (/software developer/i.test(text)) return 'developer';
  if (/quality engineer/i.test(text)) return 'qe';
  if (/code reviewer/i.test(text)) return 'reviewer';
  if (/documentation/i.test(text)) return 'documentation';
  if (/release/i.test(text)) return 'release';
  return 'ci';
}

/**
 * Role-aware replay for the offline demo. Each agent role gets its own short
 * script, so one provider instance can drive the whole pipeline without leaking
 * steps between phases. It is still a replay: no model is involved.
 */
export class RoleReplayProvider implements LlmProvider {
  readonly id: string;
  readonly label: string;
  readonly kind: LlmProvider['kind'] = 'replay';
  readonly supportsTools = true;
  private readonly scripts: RoleReplayScripts;
  private readonly counters = new Map<string, number>();

  constructor(options: ProviderAdapterOptions & { scripts?: RoleReplayScripts; models?: string[] }) {
    this.id = options.id;
    this.label = options.label;
    this.scripts = Object.fromEntries(
      Object.entries(options.scripts ?? {}).map(([role, steps]) => [role, sanitiseScript(steps)]),
    ) as RoleReplayScripts;
  }

  async chat(request: LlmRequest): Promise<LlmResponse> {
    const role = detectReplayRole(request.system);
    const script = this.scripts[role] ?? [];
    const completed = request.messages.filter((message) => message.role === 'tool').length;
    const index = this.counters.get(role) ?? 0;
    this.counters.set(role, index + 1);
    const step = script[index];
    if (!step) {
      const text = script.length === 0
        ? `Replay has no script for the ${role} phase. Configure a real model provider to perform autonomous work.`
        : `Replay script for the ${role} phase is complete (${script.length} step${script.length === 1 ? '' : 's'}).`;
      return {
        providerId: this.id,
        model: request.model,
        content: text,
        toolCalls: [],
        usage: { inputTokens: estimateTokens(JSON.stringify(request.messages)), outputTokens: estimateTokens(text) },
        stopReason: 'stop',
      };
    }
    if (!step.tool) {
      const text = step.say ?? 'Replay step complete.';
      return {
        providerId: this.id,
        model: request.model,
        content: text,
        toolCalls: [],
        usage: {
          inputTokens: step.usage?.inputTokens ?? estimateTokens(JSON.stringify(request.messages)),
          outputTokens: step.usage?.outputTokens ?? estimateTokens(text),
        },
        stopReason: 'stop',
      };
    }
    return {
      providerId: this.id,
      model: request.model,
      content: step.say ?? '',
      toolCalls: [{ id: `replay_${role}_${completed + 1}`, name: step.tool, arguments: step.args ?? {}, rawArguments: JSON.stringify(step.args ?? {}) }],
      usage: {
        inputTokens: step.usage?.inputTokens ?? estimateTokens(JSON.stringify(request.messages)),
        outputTokens: step.usage?.outputTokens ?? estimateTokens(step.say ?? ''),
      },
      stopReason: 'tool_calls',
    };
  }

  async listModels(): Promise<string[]> {
    return ['replay-demo'];
  }

  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    const roles = Object.keys(this.scripts);
    return { ok: true, detail: `offline role replay (${roles.length} role script${roles.length === 1 ? '' : 's'})` };
  }
}
