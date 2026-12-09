import type { LlmProvider, LlmRequest, LlmResponse, LlmToolCall } from '@shipyard/shared';
import { estimateTokens } from '@shipyard/shared';
import { fetchJson, joinUrl, ProviderError, toGeminiTools, type ProviderAdapterOptions } from './base.js';

interface GeminiPart {
  text?: string;
  functionCall?: { name?: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  modelVersion?: string;
}

/**
 * Google Gemini generateContent adapter. Tool calls use `functionCall` parts and
 * results use `functionResponse` parts; schemas are reduced to Gemini's subset.
 */
export class GeminiProvider implements LlmProvider {
  readonly id: string;
  readonly label: string;
  readonly kind: LlmProvider['kind'] = 'gemini';
  readonly supportsTools = true;
  private readonly apiKey: string | null;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: ProviderAdapterOptions) {
    this.id = options.id;
    this.label = options.label;
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 180_000;
  }

  async chat(request: LlmRequest): Promise<LlmResponse> {
    if (!this.apiKey) throw new ProviderError(this.id, 'Gemini API key not configured', { retryable: false });
    const contents = toGeminiContents(request);
    const body: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: request.temperature ?? 0.2,
        ...(request.maxTokens ? { maxOutputTokens: request.maxTokens } : {}),
      },
    };
    if (request.system?.trim()) body.systemInstruction = { parts: [{ text: request.system }] };
    const tools = toGeminiTools(request.tools);
    if (tools) body.tools = tools;

    const url = `${joinUrl(this.baseUrl, `models/${encodeURIComponent(request.model)}:generateContent`)}?key=${encodeURIComponent(this.apiKey)}`;
    const data = await fetchJson<GeminiResponse>({
      providerId: this.id,
      url,
      method: 'POST',
      body,
      timeoutMs: this.timeoutMs,
      signal: request.signal,
    });

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const text = parts.filter((p) => typeof p.text === 'string').map((p) => p.text ?? '').join('\n').trim();
    const toolCalls: LlmToolCall[] = parts
      .filter((p) => p.functionCall?.name)
      .map((p, index) => ({
        id: `gemini_${index}_${p.functionCall?.name}`,
        name: p.functionCall?.name as string,
        arguments: p.functionCall?.args ?? {},
      }));

    return {
      providerId: this.id,
      model: data.modelVersion ?? request.model,
      content: text,
      toolCalls,
      usage: {
        inputTokens: data.usageMetadata?.promptTokenCount ?? estimateTokens(JSON.stringify(contents)),
        outputTokens: data.usageMetadata?.candidatesTokenCount ?? estimateTokens(text),
      },
      stopReason: toolCalls.length > 0 ? 'tool_calls' : candidate?.finishReason === 'MAX_TOKENS' ? 'length' : 'stop',
      raw: data,
    };
  }

  async listModels(): Promise<string[]> {
    if (!this.apiKey) throw new ProviderError(this.id, 'Gemini API key not configured', { retryable: false });
    const data = await fetchJson<{ models?: { name?: string; supportedGenerationMethods?: string[] }[] }>({
      providerId: this.id,
      url: `${joinUrl(this.baseUrl, 'models')}?key=${encodeURIComponent(this.apiKey)}&pageSize=100`,
      timeoutMs: Math.min(this.timeoutMs, 30_000),
    });
    return (data.models ?? [])
      .filter((model) => !model.supportedGenerationMethods || model.supportedGenerationMethods.includes('generateContent'))
      .map((model) => (model.name ?? '').replace(/^models\//, ''))
      .filter(Boolean)
      .sort();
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

function toGeminiContents(request: LlmRequest): GeminiContent[] {
  const contents: GeminiContent[] = [];
  const push = (role: 'user' | 'model', parts: GeminiPart[]) => {
    if (parts.length === 0) return;
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  };

  for (const message of request.messages) {
    if (message.role === 'system') {
      push('user', [{ text: `Context: ${message.content}` }]);
    } else if (message.role === 'tool') {
      push('user', [{ functionResponse: { name: message.name ?? 'tool', response: { content: message.content } } }]);
    } else if (message.role === 'assistant') {
      const parts: GeminiPart[] = [];
      if (message.content) parts.push({ text: message.content });
      for (const call of message.toolCalls ?? []) {
        parts.push({ functionCall: { name: call.name, args: call.arguments ?? {} } });
      }
      push('model', parts);
    } else {
      push('user', [{ text: message.content }]);
    }
  }

  if (contents.length === 0) contents.push({ role: 'user', parts: [{ text: 'Continue.' }] });
  if (contents[0].role !== 'user') contents.unshift({ role: 'user', parts: [{ text: 'Continue.' }] });
  return contents;
}
