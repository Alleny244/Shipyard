import type { GitHostKind } from '@shipyard/shared';
import { GitHostError } from './types.js';

export interface ApiRequestOptions {
  provider: GitHostKind;
  url: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  token?: string | null;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Token is redacted from error messages. */
  redact?: string[];
}

/** Minimal JSON API client shared by the GitHub and GitLab adapters. */
export async function apiRequest<T>(options: ApiRequestOptions): Promise<T> {
  const timeoutMs = Math.max(1000, options.timeoutMs ?? 60_000);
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
          accept: 'application/json',
          'content-type': 'application/json',
          'user-agent': 'shipyard-agent',
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          ...(options.headers ?? {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } catch (error) {
      if (options.signal?.aborted) throw new GitHostError(options.provider, 'request aborted', null);
      throw new GitHostError(options.provider, `network error: ${redact(error instanceof Error ? error.message : String(error), options.redact)}`, null);
    }
    const text = await response.text();
    if (!response.ok) {
      throw new GitHostError(
        options.provider,
        `HTTP ${response.status}: ${redact(text.replace(/\s+/g, ' ').trim().slice(0, 500), options.redact)}`,
        response.status,
      );
    }
    if (!text.trim()) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new GitHostError(options.provider, `invalid JSON response: ${redact(text.slice(0, 200), options.redact)}`, response.status);
    }
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

function redact(text: string, secrets: string[] | undefined): string {
  let output = text;
  for (const secret of secrets ?? []) {
    if (secret && secret.length >= 6) output = output.split(secret).join('***');
  }
  return output;
}
