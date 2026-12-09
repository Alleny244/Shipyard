import type { LlmProvider, ProviderConfigRecord } from '@shipyard/shared';
import { AnthropicProvider } from './anthropic.js';
import { GeminiProvider } from './gemini.js';
import { OllamaProvider } from './ollama.js';
import { OpenAiCompatibleProvider, OpenAiProvider } from './openai.js';
import { ReplayProvider, RoleReplayProvider, type ReplayStep, type RoleReplayScripts } from './replay.js';

export interface ProviderConfigLike {
  id: string;
  kind: ProviderConfigRecord['kind'];
  label: string;
  baseUrl: string | null;
  defaultModel: string;
}

export interface ProviderBuildOptions {
  apiKey?: string | null;
  timeoutMs?: number;
  replayScript?: ReplayStep[];
  replayRoleScripts?: RoleReplayScripts;
  models?: string[];
}

export interface ProviderCapability {
  kind: ProviderConfigRecord['kind'];
  label: string;
  requiresApiKey: boolean;
  requiresBaseUrl: boolean;
  defaultBaseUrl: string | null;
  defaultModel: string;
  supportsTools: boolean;
  local: boolean;
  notes: string;
}

export const PROVIDER_CAPABILITIES: ProviderCapability[] = [
  {
    kind: 'openai',
    label: 'OpenAI',
    requiresApiKey: true,
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    supportsTools: true,
    local: false,
    notes: 'Chat Completions with function calling.',
  },
  {
    kind: 'anthropic',
    label: 'Anthropic',
    requiresApiKey: true,
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5',
    supportsTools: true,
    local: false,
    notes: 'Messages API with tool_use blocks.',
  },
  {
    kind: 'gemini',
    label: 'Google Gemini',
    requiresApiKey: true,
    requiresBaseUrl: false,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-pro',
    supportsTools: true,
    local: false,
    notes: 'generateContent with function declarations.',
  },
  {
    kind: 'ollama',
    label: 'Ollama',
    requiresApiKey: false,
    requiresBaseUrl: false,
    defaultBaseUrl: 'http://127.0.0.1:11434',
    defaultModel: 'qwen2.5-coder:7b',
    supportsTools: true,
    local: true,
    notes: 'Runs on your machine; no data leaves the host.',
  },
  {
    kind: 'openai-compatible',
    label: 'OpenAI-compatible',
    requiresApiKey: false,
    requiresBaseUrl: true,
    defaultBaseUrl: null,
    defaultModel: 'local-model',
    supportsTools: true,
    local: false,
    notes: 'vLLM, LM Studio, LiteLLM, OpenRouter, or a gateway.',
  },
  {
    kind: 'replay',
    label: 'Replay (offline)',
    requiresApiKey: false,
    requiresBaseUrl: false,
    defaultBaseUrl: null,
    defaultModel: 'replay-demo',
    supportsTools: true,
    local: true,
    notes: 'Deterministic scripted provider for demos and tests. Not a real model.',
  },
];

export function providerCapability(kind: ProviderConfigRecord['kind']): ProviderCapability {
  return PROVIDER_CAPABILITIES.find((capability) => capability.kind === kind) ?? PROVIDER_CAPABILITIES[0];
}

/** Build a provider adapter from a stored configuration plus a decrypted key. */
export function createProvider(config: ProviderConfigLike, options: ProviderBuildOptions = {}): LlmProvider {
  const base = {
    id: config.id,
    label: config.label,
    apiKey: options.apiKey ?? null,
    baseUrl: config.baseUrl,
    timeoutMs: options.timeoutMs,
  };
  switch (config.kind) {
    case 'openai':
      return new OpenAiProvider(base);
    case 'openai-compatible':
      return new OpenAiCompatibleProvider(base);
    case 'anthropic':
      return new AnthropicProvider(base);
    case 'gemini':
      return new GeminiProvider(base);
    case 'ollama':
      return new OllamaProvider(base);
    case 'replay':
      if (options.replayRoleScripts) return new RoleReplayProvider({ ...base, scripts: options.replayRoleScripts, models: options.models });
      return new ReplayProvider({ ...base, script: options.replayScript, models: options.models });
    default: {
      const exhaustive: never = config.kind;
      throw new Error(`unsupported provider kind: ${String(exhaustive)}`);
    }
  }
}

/** Validate configuration before saving; returns user-facing problems. */
export function validateProviderConfig(config: ProviderConfigLike, hasApiKey: boolean): string[] {
  const problems: string[] = [];
  const capability = providerCapability(config.kind);
  if (capability.requiresBaseUrl && !config.baseUrl) problems.push(`${capability.label} requires a base URL`);
  if (capability.requiresApiKey && !hasApiKey) problems.push(`${capability.label} requires an API key`);
  if (config.baseUrl) {
    try {
      const url = new URL(config.baseUrl);
      if (!['http:', 'https:'].includes(url.protocol)) problems.push('base URL must use http or https');
    } catch {
      problems.push('base URL is not a valid URL');
    }
  }
  if (!config.defaultModel.trim()) problems.push('a default model is required');
  return problems;
}
