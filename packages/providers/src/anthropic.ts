import type { LlmProvider, LlmRequest, LlmResponse, LlmToolCall } from '@shipyard/shared';
import { estimateTokens } from '@shipyard/shared';
import {
  fetchJson,
  joinUrl,
  ProviderError,
  toAnthropicTools,
  type ProviderAdapterOptions,
} from './base.js';

interface AnthropicBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
}

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicBlock[];
}

interface AnthropicResponse {
  model?: string;
  content?: AnthropicBlock[];
  stop_reason?: string | null;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/**
 * Anthropic Messages API adapter. Tool calls map to `tool_use` blocks and tool
 * results to `tool_result` blocks inside user turns.
 */
export class AnthropicProvider implements LlmProvider {
  readonly id: string;
  readonly label: string;
  readonly kind: LlmProvider['kind'] = 'anthropic';
  readonly supportsTools = true;
  private readonly apiKey: string | null;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: ProviderAdapterOptions) {
    this.id = options.id;
    this.label = options.label;
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 180_000;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = { 'anthropic-version': '2023-06-01' };
    if (this.apiKey) headers['x-api-key'] = this.apiKey;
    return headers;
  }

  async chat(request: LlmRequest): Promise<LlmResponse> {
    const messages = toAnthropicMessages(request);
    const body: Record<string, unknown> = {
      model: request.model,
      max_tokens: request.maxTokens ?? 8192,
      temperature: request.temperature ?? 0.2,
      messages,
    };
    if (request.system?.trim()) body.system = request.system;
    const tools = toAnthropicTools(request.tools);
    if (tools) body.tools = tools;

    const data = await fetchJson<AnthropicResponse>({
      providerId: this.id,
      url: joinUrl(this.baseUrl, 'messages'),
      method: 'POST',
      headers: this.headers(),
      body,
      timeoutMs: this.timeoutMs,
      signal: request.signal,
    });

    const blocks = data.content ?? [];
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim();
    const toolCalls: LlmToolCall[] = blocks
      .filter((b) => b.type === 'tool_use' && b.name)
      .map((b) => ({
        id: b.id ?? `tool_${Math.random().toString(36).slice(2)}`,
        name: b.name as string,
        arguments: (b.input ?? {}) as Record<string, unknown>,
      }));

    return {
      providerId: this.id,
      model: data.model ?? request.model,
      content: text,
      toolCalls,
      usage: {
        inputTokens: data.usage?.input_tokens ?? estimateTokens(messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n')),
        outputTokens: data.usage?.output_tokens ?? estimateTokens(text),
      },
      stopReason: data.stop_reason === 'tool_use' || toolCalls.length > 0 ? 'tool_calls' : data.stop_reason === 'max_tokens' ? 'length' : 'stop',
      raw: data,
    };
  }

  async listModels(): Promise<string[]> {
    const data = await fetchJson<{ data?: { id?: string }[] }>({
      providerId: this.id,
      url: joinUrl(this.baseUrl, 'models'),
      headers: this.headers(),
      timeoutMs: Math.min(this.timeoutMs, 30_000),
    });
    return (data.data ?? []).map((model) => model.id).filter((id): id is string => Boolean(id));
  }

  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    if (!this.apiKey) return { ok: false, detail: 'API key not configured' };
    try {
      const models = await this.listModels();
      return { ok: true, detail: `${models.length} models available` };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }
}

function toAnthropicMessages(request: LlmRequest): AnthropicMessage[] {
  const messages: AnthropicMessage[] = [];
  const push = (role: 'user' | 'assistant', content: string | AnthropicBlock[]) => {
    if (content === '' || (Array.isArray(content) && content.length === 0)) return;
    const last = messages[messages.length - 1];
    if (last && last.role === role) {
      const previous = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content;
      const next = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
      last.content = [...previous, ...next];
      return;
    }
    messages.push({ role, content });
  };

  for (const message of request.messages) {
    if (message.role === 'system') {
      // Anthropic takes the system prompt as a top-level field; inline system
      // messages in history are folded into a user-visible context block.
      push('user', `Context: ${message.content}`);
    } else if (message.role === 'tool') {
      push('user', [{ type: 'tool_result', tool_use_id: message.toolCallId ?? 'unknown', content: message.content }]);
    } else if (message.role === 'assistant') {
      const blocks: AnthropicBlock[] = [];
      if (message.content) blocks.push({ type: 'text', text: message.content });
      for (const call of message.toolCalls ?? []) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.arguments ?? {} });
      }
      push('assistant', blocks.length > 0 ? blocks : message.content);
    } else {
      push('user', message.content);
    }
  }

  if (messages.length === 0) push('user', 'Continue.');
  if (messages[0].role !== 'user') messages.unshift({ role: 'user', content: 'Continue.' });
  return messages;
}
