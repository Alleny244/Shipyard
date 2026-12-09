import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createShipyardMcpServer, type McpContext } from './server.js';

/**
 * Serve Shipyard over stdio. Diagnostics go to stderr; stdout carries MCP frames only.
 *
 * The promise resolves when stdin closes or the process is asked to stop, so the caller
 * does not return from `main()` and exit while the client is still connected.
 */
export async function runStdioMcpServer(context: McpContext): Promise<void> {
  const server = createShipyardMcpServer(context);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`Shipyard MCP server ready (stdio), tasks: ${context.store.listTasks({ limit: 1000 }).length}`);
  await new Promise<void>((resolve) => {
    const done = () => {
      process.stdin.off('end', done);
      process.stdin.off('close', done);
      process.off('SIGINT', done);
      process.off('SIGTERM', done);
      resolve();
    };
    process.stdin.once('end', done);
    process.stdin.once('close', done);
    process.once('SIGINT', done);
    process.once('SIGTERM', done);
    if (process.stdin.readableEnded || process.stdin.destroyed) done();
  });
}
