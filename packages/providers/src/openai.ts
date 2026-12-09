import type { LlmProvider, LlmRequest, LlmResponse, LlmToolCall } from '@shipyard/shared';
import { estimateTokens } from '@shipyard/shared';
import {
  fetchJson,
  joinUrl,
  parseToolArguments,
  ProviderError,
  toOpenAiTools,
  type ProviderAdapterOptions,
} from './base.js';

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

interface OpenAiResponse {
  model?: string;
  choices?: {
    finish_reason?: string | null;
    message?: { content?: string | null; tool_calls?: { id: string; type?: string; function?: { name?: string; arguments?: string } }[] };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * OpenAI Chat Completions adapter. Also serves any OpenAI-compatible endpoint
 * (vLLM, LM Studio, OpenRouter, LiteLLM, Azure gateways with a custom base URL).
 */
export class OpenAiProvider implements LlmProvider {
  readonly kind: LlmProvider['kind'] = 'openai';
  readonly supportsTools = true;
  readonly id: string;
  readonly label: string;
  private readonly apiKey: string | null;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly headers: Record<string, string>;

  /** Reasoning models reject the legacy `max_tokens` field. */
  protected maxTokensField(model: string): 'max_tokens' | 'max_completion_tokens' {
    return /^(?:o\d|gpt-[5-9])/i.test(model) ? 'max_completion_tokens' : 'max_tokens';
  }

  /** Reasoning models accept only the default temperature, so sending one is an error. */
  protected temperatureSupported(model: string): boolean {
    return !/^(?:o\d|gpt-[5-9])/i.test(model);
  }

  constructor(options: ProviderAdapterOptions) {
    this.id = options.id;
    this.label = options.label;
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 180_000;
    this.headers = options.headers ?? {};
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { ...this.headers };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    return headers;
  }

  async chat(request: LlmRequest): Promise<LlmResponse> {
    const messages: OpenAiMessage[] = [];
    if (request.system?.trim()) messages.push({ role: 'system', content: request.system });
    for (const message of request.messages) {
      if (message.role === 'tool') {
        messages.push({ role: 'tool', content: message.content, tool_call_id: message.toolCallId ?? 'unknown' });
      } else if (message.role === 'assistant' && message.toolCalls?.length) {
        messages.push({
          role: 'assistant',
          content: message.content || null,
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: 'function' as const,
            function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
          })),
        });
      } else {
        messages.push({ role: message.role as 'system' | 'user' | 'assistant', content: message.content });
      }
    }

    const body: Record<string, unknown> = {
      model: request.model,
      messages,
    };
    if (this.temperatureSupported(request.model)) body.temperature = request.temperature ?? 0.2;
    if (request.maxTokens) body[this.maxTokensField(request.model)] = request.maxTokens;
    const tools = toOpenAiTools(request.tools);
    if (tools) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }

    const data = await this.complete(body, request);

    const choice = data.choices?.[0];
    if (!choice) throw new ProviderError(this.id, 'provider returned no choices', { retryable: true });
    const message = choice.message ?? {};
    const toolCalls: LlmToolCall[] = (message.tool_calls ?? [])
      .filter((call) => Boolean(call.function?.name))
      .map((call) => ({
        id: call.id,
        name: call.function?.name as string,
        arguments: parseToolArguments(call.function?.arguments),
        rawArguments: call.function?.arguments,
      }));

    return {
      providerId: this.id,
      model: data.model ?? request.model,
      content: message.content ?? '',
      toolCalls,
      usage: {
        inputTokens: data.usage?.prompt_tokens ?? estimateTokens(messages.map((m) => m.content ?? '').join('\n')),
        outputTokens: data.usage?.completion_tokens ?? estimateTokens(message.content ?? ''),
      },
      stopReason: choice.finish_reason === 'tool_calls' || toolCalls.length > 0 ? 'tool_calls' : choice.finish_reason === 'length' ? 'length' : 'stop',
      raw: data,
    };
  }

  /**
   * Gateways disagree on the token-limit field. Some proxy reasoning models that reject the
   * legacy `max_tokens`, others only implement the legacy field. Send the preferred one for
   * the model and retry once with the alternative when the server calls it unsupported.
   */
  private async complete(body: Record<string, unknown>, request: LlmRequest): Promise<OpenAiResponse> {
    const send = (payload: Record<string, unknown>) => fetchJson<OpenAiResponse>({
      providerId: this.id,
      url: joinUrl(this.baseUrl, 'chat/completions'),
      method: 'POST',
      headers: this.authHeaders(),
      body: payload,
      timeoutMs: this.timeoutMs,
      signal: request.signal,
    });
    try {
      return await send(body);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const retry: Record<string, unknown> = { ...body };
      let changed = false;
      const used = 'max_completion_tokens' in body ? 'max_completion_tokens' : 'max_tokens' in body ? 'max_tokens' : null;
      if (used && message.includes(used) && /unsupported|not support|unrecognized|unknown|invalid/i.test(message)) {
        delete retry[used];
        retry[used === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens'] = body[used];
        changed = true;
      }
      if ('temperature' in body && /temperature/i.test(message) && /unsupported|not support|invalid|only the default/i.test(message)) {
        delete retry.temperature;
        changed = true;
      }
      if (!changed) throw error;
      return await send(retry);
    }
  }

  async listModels(): Promise<string[]> {
    const data = await fetchJson<{ data?: { id?: string }[] }>({
      providerId: this.id,
      url: joinUrl(this.baseUrl, 'models'),
      headers: this.authHeaders(),
      timeoutMs: Math.min(this.timeoutMs, 30_000),
    });
    return (data.data ?? []).map((model) => model.id).filter((id): id is string => Boolean(id)).sort();
  }

  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    if (!this.apiKey && this.baseUrl.includes('api.openai.com')) {
      return { ok: false, detail: 'API key not configured' };
    }
    try {
      const models = await this.listModels();
      return { ok: true, detail: `${models.length} models available` };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }
}

export class OpenAiCompatibleProvider extends OpenAiProvider {
  override readonly kind: LlmProvider['kind'] = 'openai-compatible';

  /** Compatible servers in the wild mostly implement the legacy field, but gateways that
   * proxy OpenAI models still reject it, so match the model family where it is obvious. */
  protected override maxTokensField(model: string): 'max_tokens' | 'max_completion_tokens' {
    return /^(?:o\d|gpt-[5-9])/i.test(model) ? 'max_completion_tokens' : 'max_tokens';
  }
}
