import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { LlmTool } from '@shipyard/shared';

export type McpServerConfig =
  | { name: string; transport: 'stdio'; command: string; args?: string[]; env?: Record<string, string>; cwd?: string }
  | { name: string; transport: 'http'; url: string; headers?: Record<string, string> };

export interface BridgedMcpTool {
  server: string;
  definition: LlmTool;
  call: (args: Record<string, unknown>) => Promise<{ text: string; isError: boolean }>;
}

/**
 * Connect to external MCP servers and adapt their tools for Shipyard agents.
 * Connections are explicit; failures are reported per-server instead of silently ignored.
 */
export class McpToolBridge {
  private readonly clients = new Map<string, Client>();
  private readonly tools: BridgedMcpTool[] = [];
  readonly errors: { server: string; error: string }[] = [];

  async connect(configs: McpServerConfig[]): Promise<BridgedMcpTool[]> {
    for (const config of configs) {
      try {
        const client = new Client({ name: 'shipyard-agent', version: '0.1.0' }, { capabilities: {} });
        const transport = config.transport === 'stdio'
          ? new StdioClientTransport({ command: config.command, args: config.args ?? [], env: { ...process.env, ...(config.env ?? {}) } as Record<string, string>, cwd: config.cwd })
          : new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.headers ?? {} } });
        await client.connect(transport);
        this.clients.set(config.name, client);
        const listed = await client.listTools();
        for (const tool of listed.tools) {
          const name = `mcp_${config.name}_${tool.name}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
          this.tools.push({
            server: config.name,
            definition: {
              name,
              description: `[MCP:${config.name}] ${tool.description ?? tool.name}`,
              parameters: (tool.inputSchema ?? { type: 'object', properties: {} }) as unknown as LlmTool['parameters'],
            },
            call: async (args) => {
              const result = await client.callTool({ name: tool.name, arguments: args });
              const content = Array.isArray(result.content) ? result.content : [];
              const rendered = content.map((item: any) => item.type === 'text' ? item.text : JSON.stringify(item)).join('\n');
              return { text: rendered || '(no content)', isError: Boolean(result.isError) };
            },
          });
        }
      } catch (error) {
        this.errors.push({ server: config.name, error: (error as Error).message });
      }
    }
    return this.tools;
  }

  getTools(): BridgedMcpTool[] {
    return [...this.tools];
  }

  async close(): Promise<void> {
    for (const client of this.clients.values()) await client.close().catch(() => undefined);
    this.clients.clear();
    this.tools.length = 0;
  }
}
