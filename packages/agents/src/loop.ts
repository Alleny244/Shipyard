import type { AgentRunRecord, AgentRole, LlmMessage, LlmProvider, LlmResponse, LlmToolCall, ToolResult } from '@shipyard/shared';
import { estimateTokens, newId, nowIso } from '@shipyard/shared';
import type { EventBus } from '@shipyard/shared';
import type { ShipyardStore } from '@shipyard/store';
import { ProviderError } from '@shipyard/providers';
import type { ToolRegistry } from './tools.js';
import { agentDefinition } from './roles.js';

export interface AgentRunOptions {
  taskId: string;
  repositoryId: string | null;
  stepId?: string | null;
  role: AgentRole;
  provider: LlmProvider;
  model: string;
  userPrompt: string;
  systemContext?: string;
  tools: ToolRegistry;
  store: ShipyardStore;
  bus: EventBus;
  stepContext?: string;
  maxTurns?: number;
  temperature?: number;
  maxTokens?: number;
  maxContextChars?: number;
  signal?: AbortSignal;
}

export interface AgentRunResult {
  runId: string;
  role: AgentRole;
  output: string;
  iterations: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
}

export class AgentLoopError extends Error {
  constructor(
    message: string,
    readonly runId: string,
    readonly role: AgentRole,
    options: { cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'AgentLoopError';
  }
}

/**
 * The ReAct-style loop shared by every role. Tool calls are executed in order,
 * results are fed back, and the run is bounded by turns, time, and context size.
 * Every tool call is persisted by the registry, so a failed run is still auditable.
 */
/** `max_chars` only changes truncation, so re-fetching the same URL is the same action. */
function duplicateKey(name: string, args: Record<string, unknown>): string {
  const normalised = name === 'fetch_url' && typeof args.url === 'string' ? { url: args.url } : args;
  return `${name}:${stableJson(normalised)}`;
}

export async function runAgent(options: AgentRunOptions): Promise<AgentRunResult> {
  const definition = agentDefinition(options.role);
  const maxTurns = options.maxTurns ?? definition.maxTurns;
  const startedAt = nowIso();
  const run: AgentRunRecord = {
    id: newId('run'),
    taskId: options.taskId,
    stepId: options.stepId ?? null,
    role: options.role,
    providerId: options.provider.id,
    model: options.model,
    status: 'running',
    inputSummary: options.userPrompt.slice(0, 1000),
    output: null,
    iterations: 0,
    toolCallCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    error: null,
    startedAt,
    finishedAt: null,
  };
  options.store.insertAgentRun(run);
  options.bus.emit({
    type: 'agent.started',
    taskId: options.taskId,
    repositoryId: options.repositoryId,
    message: `${definition.name} started${options.stepContext ? `: ${options.stepContext}` : ''}`,
    data: { role: options.role, runId: run.id, provider: options.provider.label, model: options.model, stepId: run.stepId },
  });

  const messages: LlmMessage[] = [{ role: 'user', content: options.userPrompt }];
  let output = '';
  let iterations = 0;
  let toolCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const duplicateGuard = new Map<string, number>();
  let warnedAboutTurnLimit = false;
  const system = [definition.systemPrompt, options.systemContext ?? ''].filter(Boolean).join('\n\n');

  try {
    while (iterations < maxTurns) {
      if (options.signal?.aborted) throw new Error('agent run aborted');
      iterations += 1;
      const compacted = compactMessages(messages, options.maxContextChars ?? 140_000);
      const response = await callWithRetry(options.provider, {
        model: options.model,
        system,
        messages: compacted,
        tools: options.tools.definitions(),
        temperature: options.temperature ?? definition.temperature,
        maxTokens: options.maxTokens,
        signal: options.signal,
      });
      inputTokens += response.usage.inputTokens || estimateTokens(compacted.map((message) => message.content).join('\n'));
      outputTokens += response.usage.outputTokens || estimateTokens(response.content);

      if (response.stopReason === 'error') throw new Error(`provider stopped with an error: ${response.content}`);
      const calls = normaliseToolCalls(response.toolCalls);
      if (calls.length > 0 && !warnedAboutTurnLimit && iterations >= maxTurns - 2) {
        // A run that discovers a blocker still has to report it; without this nudge a
        // research-heavy run silently burns its whole turn budget and fails with no output.
        warnedAboutTurnLimit = true;
        messages.push({
          role: 'user',
          content: `You have used ${iterations} of ${maxTurns} turns. Stop exploring now: state what you know, record any blocker precisely, and give your final answer.`,
        });
      }
      if (calls.length === 0) {
        output = response.content.trim();
        options.bus.emit({
          type: 'agent.message',
          taskId: options.taskId,
          repositoryId: options.repositoryId,
          message: output.slice(0, 4000) || '(no output)',
          data: { role: options.role, runId: run.id, final: true, tokens: { input: response.usage.inputTokens, output: response.usage.outputTokens } },
        });
        break;
      }

      messages.push({ role: 'assistant', content: response.content, toolCalls: calls });
      if (response.content.trim()) {
        options.bus.emit({
          type: 'agent.message',
          taskId: options.taskId,
          repositoryId: options.repositoryId,
          message: response.content.slice(0, 3000),
          data: { role: options.role, runId: run.id, toolCalls: calls.map((call) => call.name) },
        });
      }

      for (const call of calls) {
        toolCalls += 1;
        const key = duplicateKey(call.name, call.arguments);
        const seen = (duplicateGuard.get(key) ?? 0) + 1;
        duplicateGuard.set(key, seen);
        let result: ToolResult;
        if (seen >= 3) {
          result = { content: `Refusing repeated identical call to ${call.name}; change the arguments or take a different action.`, isError: true };
        } else {
          result = await options.tools.execute(call);
        }
        const content = result.content.length > 30_000 ? `${result.content.slice(0, 30_000)}\n…[tool output truncated]` : result.content;
        messages.push({ role: 'tool', content, toolCallId: call.id, name: call.name });
      }
    }

    if (!output) {
      if (iterations >= maxTurns) {
        // The model never stopped calling tools. Make final requests with tools
        // removed so it can only answer with text; a forced summary beats losing
        // the entire run (and its accumulated evidence) to a turn-limit failure.
        // Some models return empty content on the first attempt (e.g. emitting
        // tool calls that no longer exist), so retry with an escalating instruction.
        messages.push({
          role: 'user',
          content: `You have used all ${maxTurns} turns. You may not use any more tools. Give your final answer now: state what you did, what ran, the evidence you gathered, and any remaining gaps or blockers.`,
        });
        const compacted = compactMessages(messages, options.maxContextChars ?? 140_000);
        let forced = '';
        for (let attempt = 1; attempt <= 3 && !forced; attempt += 1) {
          if (attempt > 1) {
            compacted.push({
              role: 'user',
              content: 'Your previous response was empty. Respond with plain text only — no tool calls. This is your last chance to report your findings.',
            });
          }
          const response = await callWithRetry(options.provider, {
            model: options.model,
            system,
            messages: compacted,
            tools: [],
            temperature: options.temperature ?? definition.temperature,
            maxTokens: options.maxTokens,
            signal: options.signal,
          });
          if (response.stopReason === 'error') throw new Error(`provider stopped with an error: ${response.content}`);
          forced = response.content.trim();
          inputTokens += response.usage.inputTokens || 0;
          outputTokens += response.usage.outputTokens || 0;
        }
        if (forced) {
          output = `${forced}\n\n[Note: final answer was forced after exceeding the ${maxTurns}-turn tool budget.]`;
        } else {
          // The model refuses to answer even without tools. Complete with an
          // honest placeholder rather than discarding the run's evidence; the
          // pipeline's parsers already handle non-conforming output.
          output = `(agent produced no final answer within its ${maxTurns}-turn budget; run evidence is recorded in the event log and artifacts)`;
        }
      } else {
        output = '(agent produced no final answer)';
      }
    }

    options.store.finishAgentRun(run.id, {
      status: 'completed',
      output: output.slice(0, 50_000),
      iterations,
      toolCallCount: toolCalls,
      inputTokens,
      outputTokens,
      error: null,
      finishedAt: nowIso(),
    });
    options.bus.emit({
      type: 'agent.finished',
      taskId: options.taskId,
      repositoryId: options.repositoryId,
      message: `${definition.name} finished after ${iterations} turn(s), ${toolCalls} tool call(s)`,
      data: { role: options.role, runId: run.id, iterations, toolCalls, inputTokens, outputTokens },
    });
    return { runId: run.id, role: options.role, output, iterations, toolCalls, inputTokens, outputTokens };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    options.store.finishAgentRun(run.id, {
      status: 'failed',
      output: output.slice(0, 50_000) || null,
      iterations,
      toolCallCount: toolCalls,
      inputTokens,
      outputTokens,
      error: message,
      finishedAt: nowIso(),
    });
    options.bus.emit({
      type: 'agent.failed',
      taskId: options.taskId,
      repositoryId: options.repositoryId,
      level: 'error',
      message: `${definition.name} failed: ${message}`,
      data: { role: options.role, runId: run.id, error: message },
    });
    if (error instanceof AgentLoopError) throw error;
    throw new AgentLoopError(message, run.id, options.role, { cause: error });
  }
}

async function callWithRetry(provider: LlmProvider, request: Parameters<LlmProvider['chat']>[0]): Promise<LlmResponse> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      return await provider.chat(request);
    } catch (error) {
      lastError = error;
      const retryable = error instanceof ProviderError ? error.retryable : false;
      if (!retryable || attempt === 3 || request.signal?.aborted) break;
      await delay(400 * attempt * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function normaliseToolCalls(calls: LlmToolCall[] | undefined): LlmToolCall[] {
  if (!Array.isArray(calls)) return [];
  return calls
    .filter((call): call is LlmToolCall => Boolean(call) && typeof call.name === 'string' && call.name.length > 0)
    .map((call) => ({
      id: call.id || newId('call'),
      name: call.name,
      arguments: call.arguments && typeof call.arguments === 'object' ? call.arguments : {},
      rawArguments: call.rawArguments,
    }));
}

/**
 * Keep the first user message and the most recent turns. Tool-call/tool-result
 * pairs are never split, because providers reject orphaned tool messages.
 */
export function compactMessages(messages: LlmMessage[], maxChars: number): LlmMessage[] {
  const size = () => messages.reduce((total, message) => total + message.content.length + (message.toolCalls ? JSON.stringify(message.toolCalls).length : 0), 0);
  if (size() <= maxChars || messages.length <= 12) return messages;

  const head = messages[0];
  let start = Math.max(1, messages.length - 12);
  while (start > 1 && messages[start].role === 'tool') start -= 1;
  const tail = messages.slice(start);
  const middleCount = start - 1;
  const summary: LlmMessage = {
    role: 'assistant',
    content: `[${middleCount} earlier message(s) compacted to stay within the context budget. Re-read files or rerun commands if you need details.]`,
  };
  let compacted = [head, summary, ...tail];
  if (compacted.reduce((total, message) => total + message.content.length, 0) > maxChars) {
    compacted = compacted.map((message) =>
      message.role === 'tool' && message.content.length > 6000 ? { ...message, content: `${message.content.slice(0, 6000)}\n…[truncated]` } : message,
    );
  }
  return compacted;
}

function stableJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
