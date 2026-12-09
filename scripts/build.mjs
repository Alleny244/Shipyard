#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);

console.log('Generating builtin skills…');
execFileSync(process.execPath, ['scripts/generate-skills.mjs'], { stdio: 'inherit' });

const requireShim = "import { createRequire as __shipyardCreateRequire } from 'node:module';\nconst require = __shipyardCreateRequire(import.meta.url);";

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
};

console.log('\nBundling server…');
await build({ ...common, entryPoints: ['packages/server/src/server.ts'], outfile: 'packages/server/dist/server.mjs', banner: { js: requireShim } });

console.log('\nBundling CLI…');
await build({
  ...common,
  entryPoints: ['packages/cli/src/cli.ts'],
  outfile: 'packages/cli/dist/cli.mjs',
  banner: { js: requireShim },
});
fs.chmodSync(path.join(root, 'packages/cli/dist/cli.mjs'), 0o755);

console.log('\nBundling MCP stdio entry…');
await build({ ...common, entryPoints: ['packages/cli/src/cli.ts'], outfile: 'packages/mcp/dist/stdio.mjs', banner: { js: requireShim } });

console.log('\nBuilding web UI…');
execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'build'], { cwd: path.join(root, 'apps/web'), stdio: 'inherit' });

console.log('\nBuild complete:');
for (const file of ['packages/server/dist/server.mjs', 'packages/cli/dist/cli.mjs', 'apps/web/dist/index.html']) {
  const stat = fs.statSync(path.join(root, file));
  console.log(`  ${file} (${(stat.size / 1024).toFixed(0)} KiB)`);
}
