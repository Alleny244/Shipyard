import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  AnthropicProvider,
  GeminiProvider,
  OllamaProvider,
  OpenAiCompatibleProvider,
  OpenAiProvider,
  ReplayProvider,
  createProvider,
  providerCapability,
  validateProviderConfig,
} from '../packages/providers/src/index.js';
import type { LlmRequest } from '../packages/shared/src/index.js';

interface Recorded {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: any;
}

const requests: Recorded[] = [];
let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk as Buffer));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      requests.push({ method: req.method ?? 'GET', url: req.url ?? '', headers: req.headers, body });
      const send = (payload: unknown, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (req.url?.endsWith('/chat/completions') && req.url.startsWith('/v1/') && body.model === 'hot-temp-model' && 'temperature' in body) {
        return send({ error: { message: "Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported." } }, 400);
      }
      if (req.url?.endsWith('/chat/completions') && req.url.startsWith('/v1/') && body.model === 'gateway-model' && 'max_tokens' in body) {
        return send({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", type: 'invalid_request_error' } }, 400);
      }
      if (req.url?.endsWith('/chat/completions') && req.url.startsWith('/v1/')) {
        return send({
          model: 'test-model',
          choices: [
            {
              finish_reason: 'tool_calls',
              message: { content: 'checking', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"README.md"}' } }] },
            },
          ],
          usage: { prompt_tokens: 11, completion_tokens: 7 },
        });
      }
      if (req.url?.includes('/messages')) {
        return send({
          model: 'claude-test',
          content: [
            { type: 'text', text: 'I will read the file.' },
            { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'README.md' } },
          ],
          stop_reason: 'tool_use',
          usage: { input_tokens: 13, output_tokens: 9 },
        });
      }
      if (req.url?.includes(':generateContent')) {
        return send({
          modelVersion: 'gemini-test',
          candidates: [{ content: { parts: [{ text: 'Reading.' }, { functionCall: { name: 'read_file', args: { path: 'README.md' } } }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 },
        });
      }
      if (req.url?.includes('/api/chat')) {
        return send({
          model: 'ollama-test',
          message: { content: 'Reading now.', tool_calls: [{ function: { name: 'read_file', arguments: { path: 'README.md' } } }] },
          prompt_eval_count: 17,
          eval_count: 4,
        });
      }
      if (req.url?.includes('/api/tags')) return send({ models: [{ name: 'qwen2.5-coder:7b' }, { name: 'llama3.2:latest' }] });
      if (req.url?.includes('/models')) {
        if (req.headers['x-api-key'] === 'anthropic-key') return send({ data: [{ id: 'claude-test' }] });
        return send({ data: [{ id: 'gpt-4.1' }, { id: 'gpt-4.1-mini' }] });
      }
      return send({ error: 'not found' }, 404);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function request(tools = true): LlmRequest {
  return {
    model: 'test-model',
    system: 'You are a careful engineer.',
    messages: [{ role: 'user', content: 'Read the README' }],
    tools: tools
      ? [{ name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }]
      : undefined,
    maxTokens: 1000,
    temperature: 0.1,
  };
}

describe('OpenAI adapter', () => {
  it('maps tools, messages and tool-call responses', async () => {
    requests.length = 0;
    const provider = new OpenAiProvider({ id: 'openai', label: 'OpenAI', apiKey: 'sk-test', baseUrl: `${baseUrl}/v1` });
    const response = await provider.chat(request());
    const recorded = requests[0];
    expect(recorded.url).toBe('/v1/chat/completions');
    expect(recorded.headers.authorization).toBe('Bearer sk-test');
    expect(recorded.body.messages[0]).toEqual({ role: 'system', content: 'You are a careful engineer.' });
    expect(recorded.body.tools[0].function.name).toBe('read_file');
    expect(response.content).toBe('checking');
    expect(response.toolCalls[0]).toMatchObject({ id: 'call_1', name: 'read_file', arguments: { path: 'README.md' } });
    expect(response.stopReason).toBe('tool_calls');
    expect(response.usage).toEqual({ inputTokens: 11, outputTokens: 7 });
  });

  it('uses max_completion_tokens for reasoning models', async () => {
    requests.length = 0;
    const provider = new OpenAiProvider({ id: 'openai', label: 'OpenAI', apiKey: 'sk-test', baseUrl: `${baseUrl}/v1` });
    await provider.chat({ ...request(false), model: 'gpt-5-mini', maxTokens: 2048 });
    expect(requests[0].body.max_completion_tokens).toBe(2048);
    expect(requests[0].body.max_tokens).toBeUndefined();
    expect(requests[0].body.temperature).toBeUndefined();
  });

  it('retries with max_completion_tokens when a gateway rejects the legacy field', async () => {
    requests.length = 0;
    const provider = new OpenAiCompatibleProvider({ id: 'gateway', label: 'Gateway', apiKey: 'sk-test', baseUrl: `${baseUrl}/v1` });
    const response = await provider.chat({ ...request(false), model: 'gateway-model', maxTokens: 512 });
    expect(requests).toHaveLength(2);
    expect(requests[0].body.max_tokens).toBe(512);
    expect(requests[1].body.max_completion_tokens).toBe(512);
    expect(requests[1].body.max_tokens).toBeUndefined();
    expect(response.content).toBe('checking');
  });

  it('drops temperature when a gateway accepts only the default', async () => {
    requests.length = 0;
    const provider = new OpenAiCompatibleProvider({ id: 'gateway', label: 'Gateway', apiKey: 'sk-test', baseUrl: `${baseUrl}/v1` });
    await provider.chat({ ...request(false), model: 'hot-temp-model', maxTokens: 256, temperature: 0.2 });
    expect(requests).toHaveLength(2);
    expect(requests[0].body.temperature).toBe(0.2);
    expect(requests[1].body.temperature).toBeUndefined();
    expect(requests[1].body.max_tokens).toBe(256);
  });

  it('serialises assistant tool calls and tool results', async () => {
    requests.length = 0;
    const provider = new OpenAiProvider({ id: 'openai', label: 'OpenAI', apiKey: 'sk-test', baseUrl: `${baseUrl}/v1` });
    await provider.chat({
      model: 'test-model',
      messages: [
        { role: 'user', content: 'Read the README' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'call_1', name: 'read_file', arguments: { path: 'README.md' } }] },
        { role: 'tool', content: 'hello', toolCallId: 'call_1' },
      ],
    });
    const messages = requests[0].body.messages;
    expect(messages[1].tool_calls[0].function.name).toBe('read_file');
    expect(messages[2]).toEqual({ role: 'tool', content: 'hello', tool_call_id: 'call_1' });
  });

  it('lists models and reports health', async () => {
    const provider = new OpenAiProvider({ id: 'openai', label: 'OpenAI', apiKey: 'sk-test', baseUrl: `${baseUrl}/v1` });
    await expect(provider.listModels()).resolves.toEqual(['gpt-4.1', 'gpt-4.1-mini']);
    await expect(provider.healthCheck()).resolves.toMatchObject({ ok: true });
  });

  it('surfaces HTTP failures as ProviderError', async () => {
    const provider = new OpenAiProvider({ id: 'openai', label: 'OpenAI', apiKey: 'sk-test', baseUrl: `${baseUrl}/missing` });
    await expect(provider.chat(request())).rejects.toThrow(/HTTP 404/);
  });
});

describe('Anthropic adapter', () => {
  it('uses the messages API with tool_use blocks', async () => {
    requests.length = 0;
    const provider = new AnthropicProvider({ id: 'anthropic', label: 'Anthropic', apiKey: 'anthropic-key', baseUrl: `${baseUrl}/v1` });
    const response = await provider.chat(request());
    const recorded = requests[0];
    expect(recorded.url).toBe('/v1/messages');
    expect(recorded.headers['x-api-key']).toBe('anthropic-key');
    expect(recorded.body.system).toBe('You are a careful engineer.');
    expect(recorded.body.tools[0].input_schema.required).toEqual(['path']);
    expect(response.toolCalls[0]).toMatchObject({ id: 'toolu_1', name: 'read_file', arguments: { path: 'README.md' } });
    expect(response.content).toBe('I will read the file.');
    expect(response.usage).toEqual({ inputTokens: 13, outputTokens: 9 });
  });

  it('converts tool results into user tool_result blocks', async () => {
    requests.length = 0;
    const provider = new AnthropicProvider({ id: 'anthropic', label: 'Anthropic', apiKey: 'anthropic-key', baseUrl: `${baseUrl}/v1` });
    await provider.chat({
      model: 'claude-test',
      messages: [
        { role: 'user', content: 'Read the README' },
        { role: 'assistant', content: 'Reading', toolCalls: [{ id: 'toolu_1', name: 'read_file', arguments: { path: 'README.md' } }] },
        { role: 'tool', content: 'hello', toolCallId: 'toolu_1' },
      ],
    });
    const messages = requests[0].body.messages;
    expect(messages[1].content).toEqual([
      { type: 'text', text: 'Reading' },
      { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: { path: 'README.md' } },
    ]);
    expect(messages[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_1', content: 'hello' });
  });
});

describe('Gemini adapter', () => {
  it('calls generateContent and parses functionCall parts', async () => {
    requests.length = 0;
    const provider = new GeminiProvider({ id: 'gemini', label: 'Gemini', apiKey: 'gemini-key', baseUrl: `${baseUrl}/v1beta` });
    const response = await provider.chat({ ...request(), model: 'gemini-2.5-pro' });
    const recorded = requests[0];
    expect(recorded.url).toContain('/v1beta/models/gemini-2.5-pro:generateContent');
    expect(recorded.url).toContain('key=gemini-key');
    expect(recorded.body.systemInstruction.parts[0].text).toBe('You are a careful engineer.');
    expect(recorded.body.tools[0].functionDeclarations[0].name).toBe('read_file');
    expect(response.toolCalls[0].arguments).toEqual({ path: 'README.md' });
    expect(response.usage).toEqual({ inputTokens: 5, outputTokens: 3 });
  });

  it('fails fast without an API key', async () => {
    const provider = new GeminiProvider({ id: 'gemini', label: 'Gemini', apiKey: null, baseUrl: `${baseUrl}/v1beta` });
    await expect(provider.chat(request())).rejects.toThrow(/API key/);
  });
});

describe('Ollama adapter', () => {
  it('uses the native chat API and lists local models', async () => {
    requests.length = 0;
    const provider = new OllamaProvider({ id: 'ollama', label: 'Ollama', apiKey: null, baseUrl });
    const response = await provider.chat({ ...request(), model: 'qwen2.5-coder:7b' });
    const recorded = requests[0];
    expect(recorded.url).toBe('/api/chat');
    expect(recorded.body.stream).toBe(false);
    expect(recorded.body.tools[0].function.name).toBe('read_file');
    expect(response.toolCalls[0].name).toBe('read_file');
    expect(response.usage.inputTokens).toBe(17);
    await expect(provider.listModels()).resolves.toEqual(['llama3.2:latest', 'qwen2.5-coder:7b']);
    await expect(provider.healthCheck()).resolves.toMatchObject({ ok: true });
  });
});

describe('Replay provider', () => {
  it('advances one scripted step per tool turn', async () => {
    const provider = new ReplayProvider({
      id: 'replay',
      label: 'Replay',
      apiKey: null,
      baseUrl: null,
      script: [
        { tool: 'read_file', args: { path: 'a.ts' }, say: 'reading' },
        { tool: 'write_file', args: { path: 'a.ts', content: 'x' } },
        { say: 'done' },
      ],
    });
    const first = await provider.chat({ model: 'replay-demo', messages: [{ role: 'user', content: 'go' }] });
    expect(first.toolCalls[0].name).toBe('read_file');
    expect(first.stopReason).toBe('tool_calls');
    const second = await provider.chat({
      model: 'replay-demo',
      messages: [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: 'reading', toolCalls: first.toolCalls },
        { role: 'tool', content: 'ok', toolCallId: 'replay_call_1' },
      ],
    });
    expect(second.toolCalls[0].name).toBe('write_file');
    const third = await provider.chat({
      model: 'replay-demo',
      messages: [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: 'reading', toolCalls: first.toolCalls },
        { role: 'tool', content: 'ok', toolCallId: 'replay_call_1' },
        { role: 'assistant', content: '', toolCalls: second.toolCalls },
        { role: 'tool', content: 'ok', toolCallId: 'replay_call_2' },
      ],
    });
    expect(third.content).toBe('done');
    expect(third.stopReason).toBe('stop');
  });

  it('returns an honest message when unscripted', async () => {
    const provider = new ReplayProvider({ id: 'replay', label: 'Replay', apiKey: null, baseUrl: null });
    const response = await provider.chat({ model: 'replay-demo', messages: [{ role: 'user', content: 'go' }] });
    expect(response.content).toMatch(/no script/i);
    await expect(provider.healthCheck()).resolves.toMatchObject({ ok: true });
  });
});

describe('provider factory', () => {
  it('builds every supported kind', () => {
    for (const capability of ['openai', 'anthropic', 'gemini', 'ollama', 'openai-compatible', 'replay'] as const) {
      const provider = createProvider({ id: capability, kind: capability, label: capability, baseUrl: null, defaultModel: 'm' });
      expect(provider.kind).toBe(capability);
    }
  });

  it('validates required configuration', () => {
    expect(validateProviderConfig({ id: 'x', kind: 'openai', label: 'x', baseUrl: null, defaultModel: 'gpt' }, false)).toContain('OpenAI requires an API key');
    expect(validateProviderConfig({ id: 'x', kind: 'openai-compatible', label: 'x', baseUrl: null, defaultModel: 'm' }, false)).toContain('OpenAI-compatible requires a base URL');
    expect(validateProviderConfig({ id: 'x', kind: 'ollama', label: 'x', baseUrl: 'http://localhost:11434', defaultModel: 'm' }, false)).toEqual([]);
    expect(validateProviderConfig({ id: 'x', kind: 'ollama', label: 'x', baseUrl: 'ftp://x', defaultModel: 'm' }, false)).toContain('base URL must use http or https');
  });

  it('exposes capability metadata for the settings UI', () => {
    expect(providerCapability('ollama').local).toBe(true);
    expect(providerCapability('replay').notes).toMatch(/Not a real model/);
    expect(providerCapability('gemini').requiresApiKey).toBe(true);
  });
});
