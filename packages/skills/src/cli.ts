#!/usr/bin/env node
/**
 * Shipyard Skills CLI — list, search, show, validate, install, catalog.
 * Works without the Shipyard application: `tsx packages/skills/src/cli.ts ...`.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveBuiltinSkillsDir,
  SkillRegistry,
  type SkillSourceRoot,
} from './registry.js';
import { SHIPYARD_VERSION } from '@shipyard/shared';

function parseArgs(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const [key, inline] = arg.slice(2).split('=');
      if (inline !== undefined) flags[key] = inline;
      else if (argv[i + 1] && !argv[i + 1].startsWith('-')) flags[key] = argv[++i];
      else flags[key] = true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

async function buildRegistry(extraDirs: string[] = []): Promise<SkillRegistry> {
  const builtin = resolveBuiltinSkillsDir();
  const roots: SkillSourceRoot[] = [{ path: builtin, source: 'builtin' }];
  const dataDir = process.env.SHIPYARD_DATA_DIR
    ? path.resolve(process.env.SHIPYARD_DATA_DIR)
    : path.resolve(process.cwd(), '.shipyard');
  roots.push({ path: path.join(dataDir, 'skills', 'external'), source: 'external' });
  for (const dir of extraDirs) roots.unshift({ path: path.resolve(dir), source: 'external' });
  return SkillRegistry.create(roots, { shipyardVersion: SHIPYARD_VERSION, enabledNames: null });
}

function usage(): void {
  console.log(`Shipyard Agent Skills CLI

Usage:
  shipyard-skills list [--json] [--include-disabled]
  shipyard-skills search <query> [--task-type <type>] [--role <role>] [--limit N] [--json]
  shipyard-skills show <name> [--json]
  shipyard-skills categories
  shipyard-skills validate [--dir <skills-dir>] [--json]
  shipyard-skills catalog [--write] [--out <file>]
  shipyard-skills install <source-dir> [--to <dir>] [--force]
  shipyard-skills import <SKILL.md> [--to <dir>]

Environment:
  SHIPYARD_SKILLS_DIR   override the builtin skills directory
  SHIPYARD_DATA_DIR     data directory (external skills live in <data>/skills/external)
`);
}

async function main(): Promise<number> {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const command = positional[0];
  if (!command || command === 'help' || flags.help) {
    usage();
    return 0;
  }

  if (command === 'validate') {
    const dir = typeof flags.dir === 'string' ? path.resolve(flags.dir) : resolveBuiltinSkillsDir();
    const results = await SkillRegistry.validateDirectory(dir);
    const failed = results.filter((r) => !r.ok);
    if (flags.json) {
      console.log(JSON.stringify({ dir, count: results.length, failed: failed.length, results }, null, 2));
    } else {
      for (const r of results) {
        const marker = r.ok ? '✓' : '✗';
        const warn = r.warnings.length ? ` (${r.warnings.length} warning${r.warnings.length > 1 ? 's' : ''})` : '';
        console.log(`${marker} ${r.name}${warn}`);
        for (const e of r.errors) console.log(`    error: ${e}`);
        for (const w of r.warnings) console.log(`    warning: ${w}`);
      }
      console.log(`\n${results.length - failed.length}/${results.length} skills valid in ${dir}`);
    }
    return failed.length === 0 ? 0 : 1;
  }

  const registry = await buildRegistry();

  switch (command) {
    case 'list': {
      const skills = registry.all(Boolean(flags['include-disabled']));
      if (flags.json) {
        console.log(JSON.stringify(skills.map(({ body, dir, ...rest }) => rest), null, 2));
      } else {
        const byCategory = new Map<string, typeof skills>();
        for (const skill of skills) {
          const list = byCategory.get(skill.category) ?? [];
          list.push(skill);
          byCategory.set(skill.category, list);
        }
        for (const [category, list] of [...byCategory.entries()].sort()) {
          console.log(`\n${category} (${list.length})`);
          for (const skill of list) {
            console.log(`  ${skill.name.padEnd(34)} v${skill.version.padEnd(8)} ${skill.enabled ? '' : '[disabled] '}${skill.description.slice(0, 90)}${skill.description.length > 90 ? '…' : ''}`);
          }
        }
        console.log(`\n${skills.length} skills`);
      }
      return 0;
    }

    case 'categories': {
      const cats = registry.categories();
      if (flags.json) console.log(JSON.stringify(cats, null, 2));
      else for (const c of cats) console.log(`${c.category.padEnd(28)} ${c.count}`);
      return 0;
    }

    case 'search': {
      const query = positional.slice(1).join(' ');
      if (!query) {
        console.error('search requires a query');
        return 2;
      }
      const results = registry.search({
        query,
        taskType: typeof flags['task-type'] === 'string' ? flags['task-type'] : undefined,
        role: typeof flags.role === 'string' ? flags.role : undefined,
        limit: typeof flags.limit === 'string' ? Number(flags.limit) : 10,
      });
      if (flags.json) console.log(JSON.stringify(results.map(({ body, ...rest }) => rest), null, 2));
      else {
        for (const skill of results) {
          console.log(`${skill.name} v${skill.version} [${skill.category}]`);
          console.log(`  ${skill.description}`);
        }
        if (results.length === 0) console.log('No matching skills');
      }
      return 0;
    }

    case 'show': {
      const name = positional[1];
      if (!name) {
        console.error('show requires a skill name');
        return 2;
      }
      const skill = registry.get(name);
      if (!skill) {
        console.error(`Unknown skill: ${name}`);
        return 1;
      }
      if (flags.json) console.log(JSON.stringify({ ...skill, dir: skill.dir }, null, 2));
      else {
        const raw = fs.readFileSync(path.join(skill.dir, 'SKILL.md'), 'utf8');
        console.log(raw);
      }
      return 0;
    }

    case 'catalog': {
      const entries = registry.catalog();
      const builtinRoot = resolveBuiltinSkillsDir();
      const catalog = {
        generatedAt: new Date().toISOString(),
        shipyardVersion: SHIPYARD_VERSION,
        count: entries.length,
        licenses: [...new Set(entries.map((e) => e.license))].sort(),
        categories: registry.categories(),
        skills: entries.map((entry) => ({
          ...entry,
          path: path.relative(builtinRoot, entry.path).split(path.sep).join('/'),
        })),
      };
      const target = typeof flags.out === 'string' ? path.resolve(flags.out) : path.join(resolveBuiltinSkillsDir(), 'catalog.json');
      if (flags.write || typeof flags.out === 'string') {
        fs.writeFileSync(target, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
        console.log(`Wrote ${entries.length} skills to ${target}`);
      } else {
        console.log(JSON.stringify(catalog, null, 2));
      }
      return 0;
    }

    case 'install': {
      const source = positional[1];
      if (!source) {
        console.error('install requires a source directory');
        return 2;
      }
      const target =
        typeof flags.to === 'string'
          ? path.resolve(flags.to)
          : path.join(
              process.env.SHIPYARD_DATA_DIR ? path.resolve(process.env.SHIPYARD_DATA_DIR) : path.resolve('.shipyard'),
              'skills',
              'external',
            );
      fs.mkdirSync(target, { recursive: true });
      const skill = await registry.installSourceDir(path.resolve(source), target, Boolean(flags.force));
      console.log(`Installed ${skill.name} v${skill.version} -> ${skill.dir}`);
      return 0;
    }

    case 'import': {
      const file = positional[1];
      if (!file) {
        console.error('import requires a path to SKILL.md');
        return 2;
      }
      const content = fs.readFileSync(path.resolve(file), 'utf8');
      const target =
        typeof flags.to === 'string'
          ? path.resolve(flags.to)
          : path.join(
              process.env.SHIPYARD_DATA_DIR ? path.resolve(process.env.SHIPYARD_DATA_DIR) : path.resolve('.shipyard'),
              'skills',
              'external',
            );
      const skill = await registry.importFromContent(content, [], target);
      console.log(`Imported ${skill.name} v${skill.version} -> ${skill.dir}`);
      return 0;
    }

    default:
      console.error(`Unknown command: ${command}`);
      usage();
      return 2;
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
