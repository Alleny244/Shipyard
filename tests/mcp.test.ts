import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as nodeHttp from 'node:http';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildServer, type ShipyardServer } from '../packages/server/src/index.js';

describe('MCP server', () => {
  let dir: string;
  let server: ShipyardServer;
  let http: Server;
  let client: Client;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipyard-mcp-'));
    server = await buildServer({ dataDir: path.join(dir, 'data'), staticDir: path.join(dir, 'no-web') });
    http = server.app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => http.once('listening', () => resolve()));
    const address = http.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${address.port}/mcp`)));
  });

  afterAll(async () => {
    await client.close();
    await new Promise<void>((resolve) => http.close(() => resolve()));
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('advertises Shipyard tools and resources', async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name);
    expect(names).toContain('shipyard_list_tasks');
    expect(names).toContain('shipyard_create_task');
    expect(names).toContain('shipyard_get_skill');
    expect(tools.tools.find((tool) => tool.name === 'shipyard_get_task')?.annotations?.readOnlyHint).toBe(true);
    const prompts = await client.listPrompts();
    expect(prompts.prompts.map((prompt) => prompt.name)).toContain('implement_issue');
  });

  it('creates a task and reads it back as a resource', async () => {
    const created = await client.callTool({ name: 'shipyard_create_task', arguments: { title: 'Add pagination', description: 'Paginate the cart item list at 50 per page.' } });
    const payload = JSON.parse((created.content as any[])[0].text);
    expect(payload.started).toBe(false);
    expect(payload.task.status).toBe('queued');

    const listed = await client.callTool({ name: 'shipyard_list_tasks', arguments: {} });
    const list = JSON.parse((listed.content as any[])[0].text);
    expect(list.tasks.some((task: any) => task.id === payload.task.id)).toBe(true);

    const resource = await client.readResource({ uri: `shipyard://tasks/${payload.task.id}` });
    expect(JSON.parse((resource.contents[0] as any).text).task.title).toBe('Add pagination');

    const skill = await client.callTool({ name: 'shipyard_get_skill', arguments: { name: 'bug-fixing' } });
    expect((skill.content as any[])[0].text).toContain('bug-fixing');
  });

  it('creates a task from an issue URL supplied over MCP', async () => {
    const issueHttp = nodeHttp.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Pagination returns duplicates</title></head><body><p>Page 2 repeats the last row of page 1.</p></body></html>');
    });
    issueHttp.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => issueHttp.once('listening', () => resolve()));
    const address = issueHttp.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    const issueUrl = `http://127.0.0.1:${address.port}/issue`;

    vi.stubEnv('SHIPYARD_FETCH_ALLOW_PRIVATE', '1');
    try {
      const created = await client.callTool({ name: 'shipyard_create_task', arguments: { issueUrl } });
      const payload = JSON.parse((created.content as any[])[0].text);
      expect(payload.task.title).toBe('Pagination returns duplicates');
      expect(payload.task.description).toContain('Page 2 repeats the last row of page 1.');
      expect(payload.task.metadata.sourceUrl).toBe(issueUrl);
      expect(payload.started).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      await new Promise<void>((resolve) => issueHttp.close(() => resolve()));
    }
  });
});
