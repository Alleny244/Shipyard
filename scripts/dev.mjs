#!/usr/bin/env node
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);
execFileSync(process.execPath, ['scripts/generate-skills.mjs'], { stdio: 'inherit' });

const children = [];
function start(name, command, args, options = {}) {
  const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, FORCE_COLOR: '1' }, ...options });
  child.on('exit', (code, signal) => {
    if (signal !== 'SIGINT' && signal !== 'SIGTERM') console.error(`[${name}] exited with ${code ?? signal}`);
  });
  children.push({ name, child });
  return child;
}

const api = start('api', process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tsx', 'watch', 'packages/server/src/server.ts'], { env: { ...process.env, PORT: process.env.PORT ?? '4317' } });
if (process.env.SHIPYARD_NO_WEB !== '1') start('web', process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite'], { cwd: path.join(root, 'apps/web'), env: { ...process.env, SHIPYARD_URL: process.env.SHIPYARD_URL ?? 'http://127.0.0.1:4317' } });

function shutdown(signal) {
  for (const { child } of children) child.kill(signal);
  setTimeout(() => process.exit(0), 300);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
api.on('exit', (code) => { if (code && code !== 0) shutdown('SIGTERM'); });
