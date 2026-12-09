import type { JsonSchema, LlmMessage, LlmProvider, LlmRequest, LlmTool } from '@shipyard/shared';

export interface ProviderAdapterOptions {
  id: string;
  label: string;
  apiKey: string | null;
  baseUrl: string | null;
  /** Request timeout; adapters always apply a bounded timeout. */
  timeoutMs?: number;
  /** Extra headers (e.g. for gateways). */
  headers?: Record<string, string>;
}

export class ProviderError extends Error {
  readonly status: number | null;
  readonly retryable: boolean;
  readonly providerId: string;

  constructor(providerId: string, message: string, options: { status?: number | null; retryable?: boolean; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = 'ProviderError';
    this.providerId = providerId;
    this.status = options.status ?? null;
    this.retryable = options.retryable ?? isRetryableStatus(this.status);
  }
}

export function isRetryableStatus(status: number | null): boolean {
  if (status === null) return true; // network/timeouts
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

export function trimBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${trimBaseUrl(baseUrl)}/${path.replace(/^\/+/, '')}`;
}

export interface FetchJsonOptions {
  providerId: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function fetchJson<T = unknown>(options: FetchJsonOptions): Promise<T> {
  const timeoutMs = Math.max(1000, options.timeoutMs ?? 180_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`request timed out after ${timeoutMs}ms`)), timeoutMs);
  const onAbort = () => controller.abort(options.signal?.reason ?? new Error('aborted'));
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    let response: Response;
    try {
      response = await fetch(options.url, {
        method: options.method ?? 'GET',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(options.headers ?? {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } catch (error) {
      if (options.signal?.aborted) throw new ProviderError(options.providerId, 'request aborted', { retryable: false, cause: error });
      const message = error instanceof Error ? error.message : String(error);
      throw new ProviderError(options.providerId, `network error: ${message}`, { retryable: true, cause: error });
    }
    const text = await response.text();
    if (!response.ok) {
      throw new ProviderError(options.providerId, `HTTP ${response.status}: ${truncateBody(text)}`, {
        status: response.status,
        retryable: isRetryableStatus(response.status),
      });
    }
    if (!text.trim()) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new ProviderError(options.providerId, `invalid JSON response: ${truncateBody(text)}`, { retryable: false, cause: error });
    }
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

function truncateBody(text: string, max = 600): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length > max ? `${compact.slice(0, max)}…` : compact;
}

/** Normalise provider tool definitions into the OpenAI function shape. */
export function toOpenAiTools(tools: LlmTool[] | undefined): unknown[] | undefined {
  if (!tools || tools.length === 0) return undefined;
  return tools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } }));
}

export function toAnthropicTools(tools: LlmTool[] | undefined): unknown[] | undefined {
  if (!tools || tools.length === 0) return undefined;
  return tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }));
}

export function toGeminiTools(tools: LlmTool[] | undefined): unknown[] | undefined {
  if (!tools || tools.length === 0) return undefined;
  return [{ functionDeclarations: tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: sanitiseGeminiSchema(tool.parameters) })) }];
}

/** Gemini rejects JSON-schema keywords it does not understand; keep the common subset. */
export function sanitiseGeminiSchema(schema: JsonSchema): Record<string, unknown> {
  const cleaned: Record<string, unknown> = { type: 'object', properties: {} };
  const properties: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema.properties ?? {})) {
    properties[key] = sanitiseProperty(value as Record<string, unknown>);
  }
  cleaned.properties = properties;
  if (schema.required?.length) cleaned.required = schema.required;
  return cleaned;
}

function sanitiseProperty(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { type: value.type };
  if (typeof value.description === 'string') out.description = value.description;
  if (Array.isArray(value.enum)) out.enum = value.enum;
  if (value.type === 'array' && value.items) out.items = sanitiseProperty(value.items as Record<string, unknown>);
  if (value.type === 'object' && value.properties) {
    out.properties = Object.fromEntries(Object.entries(value.properties as Record<string, unknown>).map(([k, v]) => [k, sanitiseProperty(v as Record<string, unknown>)]));
    if (Array.isArray(value.required)) out.required = value.required;
  }
  return out;
}

/** Safe JSON.parse for tool-call arguments; never throws. */
export function parseToolArguments(raw: string | undefined, fallback: Record<string, unknown> = {}): Record<string, unknown> {
  if (!raw || raw.trim() === '') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : fallback;
  } catch {
    return fallback;
  }
}

export function messageText(messages: LlmMessage[]): string {
  return messages.map((message) => message.content).join('\n');
}

export function lastUserMessage(messages: LlmMessage[]): LlmMessage | undefined {
  return [...messages].reverse().find((message) => message.role === 'user');
}

export type ProviderFactory = (options: ProviderAdapterOptions) => LlmProvider;
