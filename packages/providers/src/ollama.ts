import type { LlmProvider, LlmRequest, LlmResponse, LlmToolCall } from '@shipyard/shared';
import { estimateTokens } from '@shipyard/shared';
import { fetchJson, joinUrl, ProviderError, toOpenAiTools, type ProviderAdapterOptions } from './base.js';

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: { function: { name: string; arguments: Record<string, unknown> } }[];
  tool_name?: string;
}

interface OllamaResponse {
  model?: string;
  message?: { content?: string; tool_calls?: { function?: { name?: string; arguments?: unknown } }[] };
  prompt_eval_count?: number;
  eval_count?: number;
  done_reason?: string;
}

/**
 * Ollama adapter for fully local models. Uses the native `/api/chat` endpoint so
 * that tool calling works without an OpenAI compatibility layer.
 */
export class OllamaProvider implements LlmProvider {
  readonly id: string;
  readonly label: string;
  readonly kind: LlmProvider['kind'] = 'ollama';
  readonly supportsTools = true;
  private readonly apiKey: string | null;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: ProviderAdapterOptions) {
    this.id = options.id;
    this.label = options.label;
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 300_000;
  }

  private headers(): Record<string, string> {
    return this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {};
  }

  async chat(request: LlmRequest): Promise<LlmResponse> {
    const messages: OllamaMessage[] = [];
    if (request.system?.trim()) messages.push({ role: 'system', content: request.system });
    for (const message of request.messages) {
      if (message.role === 'tool') {
        messages.push({ role: 'tool', content: message.content, tool_name: message.name });
      } else if (message.role === 'assistant' && message.toolCalls?.length) {
        messages.push({
          role: 'assistant',
          content: message.content,
          tool_calls: message.toolCalls.map((call) => ({ function: { name: call.name, arguments: call.arguments ?? {} } })),
        });
      } else {
        messages.push({ role: message.role as 'system' | 'user' | 'assistant', content: message.content });
      }
    }

    const body: Record<string, unknown> = {
      model: request.model,
      messages,
      stream: false,
      options: { temperature: request.temperature ?? 0.2 },
    };
    if (request.maxTokens) body.options = { ...(body.options as object), num_predict: request.maxTokens };
    const tools = toOpenAiTools(request.tools);
    if (tools) body.tools = tools;

    const data = await fetchJson<OllamaResponse>({
      providerId: this.id,
      url: joinUrl(this.baseUrl, 'api/chat'),
      method: 'POST',
      headers: this.headers(),
      body,
      timeoutMs: this.timeoutMs,
      signal: request.signal,
    });

    const message = data.message ?? {};
    const content = message.content ?? '';
    const toolCalls: LlmToolCall[] = (message.tool_calls ?? [])
      .filter((call) => Boolean(call.function?.name))
      .map((call, index) => ({
        id: `ollama_${index}_${call.function?.name}`,
        name: call.function?.name as string,
        arguments: normaliseArguments(call.function?.arguments),
      }));

    return {
      providerId: this.id,
      model: data.model ?? request.model,
      content,
      toolCalls,
      usage: {
        inputTokens: data.prompt_eval_count ?? estimateTokens(JSON.stringify(messages)),
        outputTokens: data.eval_count ?? estimateTokens(content),
      },
      stopReason: toolCalls.length > 0 ? 'tool_calls' : data.done_reason === 'length' ? 'length' : 'stop',
      raw: data,
    };
  }

  async listModels(): Promise<string[]> {
    const data = await fetchJson<{ models?: { name?: string }[] }>({
      providerId: this.id,
      url: joinUrl(this.baseUrl, 'api/tags'),
      headers: this.headers(),
      timeoutMs: Math.min(this.timeoutMs, 30_000),
    });
    return (data.models ?? []).map((model) => model.name).filter((name): name is string => Boolean(name)).sort();
  }

  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    try {
      const models = await this.listModels();
      return { ok: true, detail: `${models.length} local models available` };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, detail: `Ollama unreachable at ${this.baseUrl}: ${detail}` };
    }
  }
}

function normaliseArguments(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      /* fall through */
    }
  }
  return {};
}

/** Kept for symmetry with other adapters; Ollama returns errors as JSON too. */
export { ProviderError };
