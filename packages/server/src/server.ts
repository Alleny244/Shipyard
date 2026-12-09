import { buildServer } from './app.js';

const server = await buildServer();
const port = Number(process.env.PORT ?? 4317);
const host = process.env.HOST ?? '127.0.0.1';
const http = server.app.listen(port, host, () => {
  console.log(`Shipyard listening on http://${host}:${port}`);
  console.log(`Data directory: ${server.config.dataDir}`);
  if (!server.config.apiToken) {
    console.log('Authentication: disabled (set SHIPYARD_API_TOKEN for shared deployments)');
  }
  console.log(`Skills loaded: ${server.skills.all().length}`);
});

const shutdown = async (signal: string) => {
  console.log(`\n${signal} received, shutting down`);
  http.close();
  await server.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
