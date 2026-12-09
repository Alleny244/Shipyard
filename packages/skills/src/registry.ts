import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SkillCatalogEntry, SkillInfo } from '@shipyard/shared';
import { AGENT_SKILL_DEFAULTS, satisfiesVersion, sha256, SHIPYARD_VERSION, TASK_TYPE_SKILLS } from '@shipyard/shared';
import {
  allowedToolsOf,
  compatibilityOf,
  parseSkillFile,
  versionOf,
  type ParsedSkillFile,
} from './frontmatter.js';

export interface SkillSourceRoot {
  path: string;
  source: 'builtin' | 'external';
}

export interface SkillValidationResult {
  name: string;
  dir: string;
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export interface SearchOptions {
  query?: string;
  taskType?: string;
  role?: string;
  category?: string;
  tags?: string[];
  limit?: number;
  includeDisabled?: boolean;
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'with', 'to', 'of', 'in', 'on', 'is', 'are',
  'this', 'that', 'it', 'be', 'as', 'at', 'by', 'from', 'use', 'when', 'into', 'all',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !STOP_WORDS.has(t));
}

/** naive plural stemming so `test` matches `tests` and `flaky` matches `flakes` */
function stemToken(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

function wordSet(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 1 && !STOP_WORDS.has(t))
      .map(stemToken),
  );
}

/** Resolve the repository-root `skills/` directory in dev, bundled and CLI contexts. */
export function resolveBuiltinSkillsDir(): string {
  const env = process.env.SHIPYARD_SKILLS_DIR;
  if (env) return path.resolve(env);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'skills'),
    path.resolve(here, '../../../skills'), // packages/skills/src -> repo/skills
    path.resolve(here, '../../../../skills'), // bundled dist -> repo/skills
    path.resolve(here, '../../skills'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'issue-analysis', 'SKILL.md'))) return candidate;
  }
  return path.resolve(process.cwd(), 'skills');
}

async function listFiles(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full, base)));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out.sort();
}

async function checksumDir(dir: string, files: string[]): Promise<string> {
  const chunks: string[] = [];
  for (const file of files) {
    const full = path.join(dir, file);
    const stat = await fsp.stat(full).catch(() => null);
    if (!stat || stat.size > 512 * 1024) continue;
    chunks.push(`${file}:${sha256(await fsp.readFile(full))}`);
  }
  return sha256(chunks.sort().join('\n')).slice(0, 16);
}

/** Load and fully validate a single skill directory. */
export async function readSkillDir(
  dir: string,
  source: 'builtin' | 'external',
  enabledNames: Set<string> | null,
): Promise<{ skill: SkillInfo | null; validation: SkillValidationResult }> {
  const skillFile = path.join(dir, 'SKILL.md');
  const name = path.basename(dir);
  if (!fs.existsSync(skillFile)) {
    return {
      skill: null,
      validation: { name, dir, ok: false, errors: ['missing SKILL.md'], warnings: [] },
    };
  }
  const raw = await fsp.readFile(skillFile, 'utf8');
  const parsed: ParsedSkillFile = parseSkillFile(raw, name);
  if (!parsed.frontmatter || parsed.errors.length > 0) {
    return {
      skill: null,
      validation: { name, dir, ok: false, errors: parsed.errors, warnings: parsed.warnings },
    };
  }
  const fm = parsed.frontmatter;
  const files = await listFiles(dir);
  const skill: SkillInfo = {
    name: fm.name,
    description: fm.description,
    version: versionOf(fm),
    category: fm.metadata?.category ?? 'uncategorized',
    tags: fm.metadata?.tags ?? [],
    license: fm.license ?? 'unspecified',
    compatibility: compatibilityOf(fm),
    inputs: fm.metadata?.inputs ?? [],
    outputs: fm.metadata?.outputs ?? [],
    prerequisites: fm.metadata?.prerequisites ?? [],
    allowedTools: allowedToolsOf(fm),
    dependencies: fm.metadata?.dependencies ?? [],
    files,
    dir,
    enabled: enabledNames === null ? true : enabledNames.has(fm.name),
    source,
    checksum: await checksumDir(dir, files),
    body: parsed.body,
  };
  return {
    skill,
    validation: { name: fm.name, dir, ok: true, errors: [], warnings: parsed.warnings },
  };
}

/**
 * Registry over one or more skill roots. Builtin skills ship with Shipyard; external
 * skills can be imported at runtime. Duplicate names: first root wins (builtin).
 */
export class SkillRegistry {
  private skills = new Map<string, SkillInfo>();
  private validation = new Map<string, SkillValidationResult>();
  private enabledNames: Set<string> | null = null;
  private loaded = false;

  constructor(
    readonly roots: SkillSourceRoot[],
    private options: {
      shipyardVersion?: string;
      enforceCompatibility?: boolean;
      compatibilityRange?: string;
    } = {},
  ) {}

  static async create(
    roots: SkillSourceRoot[],
    options: { shipyardVersion?: string; enabledNames?: string[] | null; compatibilityRange?: string } = {},
  ): Promise<SkillRegistry> {
    const registry = new SkillRegistry(roots, {
      shipyardVersion: options.shipyardVersion ?? SHIPYARD_VERSION,
      compatibilityRange: options.compatibilityRange,
    });
    registry.enabledNames = options.enabledNames ? new Set(options.enabledNames) : null;
    await registry.load();
    return registry;
  }

  async load(): Promise<SkillInfo[]> {
    this.skills.clear();
    this.validation.clear();
    for (const root of this.roots) {
      const exists = await fsp
        .access(root.path)
        .then(() => true)
        .catch(() => false);
      if (!exists) continue;
      const entries = await fsp.readdir(root.path, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dir = path.join(root.path, entry.name);
        const { skill, validation } = await readSkillDir(dir, root.source, this.enabledNames);
        this.validation.set(`${root.source}:${entry.name}`, validation);
        if (!skill) continue;
        // Builtin roots are listed first; do not let external skills shadow them.
        if (this.skills.has(skill.name)) continue;
        if (this.options.enforceCompatibility) {
          const range = this.options.compatibilityRange ?? skill.compatibility.shipyard;
          if (!satisfiesVersion(this.options.shipyardVersion ?? SHIPYARD_VERSION, range)) {
            validation.warnings.push(`incompatible with Shipyard ${this.options.shipyardVersion} (requires ${range})`);
          }
        }
        this.skills.set(skill.name, skill);
      }
    }
    this.loaded = true;
    return this.all();
  }

  all(includeDisabled = true): SkillInfo[] {
    const values = [...this.skills.values()].sort((a, b) => a.name.localeCompare(b.name));
    return includeDisabled ? values : values.filter((s) => s.enabled);
  }

  get(name: string): SkillInfo | undefined {
    return this.skills.get(name);
  }

  require(name: string): SkillInfo {
    const skill = this.skills.get(name);
    if (!skill) throw new Error(`Unknown skill: ${name}`);
    return skill;
  }

  categories(): { category: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const skill of this.skills.values()) {
      counts.set(skill.category, (counts.get(skill.category) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => a.category.localeCompare(b.category));
  }

  /** Rank by name, description, tags, category, task type and agent role. */
  search(options: SearchOptions = {}): SkillInfo[] {
    const limit = options.limit ?? 12;
    const queryTokens = tokenize(options.query ?? '');
    const scored: { skill: SkillInfo; score: number }[] = [];
    for (const skill of this.skills.values()) {
      if (!options.includeDisabled && !skill.enabled) continue;
      if (options.category && skill.category !== options.category) continue;
      if (options.tags?.length && !options.tags.some((t) => skill.tags.includes(t))) continue;
      let score = 0;
      const nameWords = wordSet(`${skill.name} ${skill.category}`);
      const tagWords = wordSet(skill.tags.join(' '));
      const descriptionWords = wordSet(skill.description);
      const bodyWords = wordSet(skill.body);
      const normalizedPhrase = (options.query ?? '').toLowerCase().replace(/[-_/]+/g, ' ').trim();
      const haystacks = [
        `${skill.name} ${skill.category}`.replace(/[-_/]+/g, ' ').toLowerCase(),
        skill.tags.join(' ').replace(/[-_/]+/g, ' ').toLowerCase(),
        skill.description.toLowerCase(),
      ];
      if (normalizedPhrase.length > 2) {
        if (haystacks[0].includes(normalizedPhrase)) score += 8;
        if (haystacks[1].includes(normalizedPhrase)) score += 8;
        else if (haystacks[2].includes(normalizedPhrase)) score += 4;
      }
      for (const token of queryTokens) {
        const stem = stemToken(token);
        if (nameWords.has(stem)) score += 6;
        if (tagWords.has(stem)) score += 6;
        else if (skill.tags.some((t) => t.toLowerCase().includes(token))) score += 2;
        if (descriptionWords.has(stem)) score += 3;
        if (bodyWords.has(stem)) score += 1;
      }
      if (options.taskType && (TASK_TYPE_SKILLS[options.taskType] ?? []).includes(skill.name)) score += 8;
      if (options.role && (AGENT_SKILL_DEFAULTS[options.role] ?? []).includes(skill.name)) score += 10;
      if (options.query === undefined && queryTokens.length === 0) score += 1;
      if (score > 0) scored.push({ skill, score });
    }
    return scored
      .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
      .slice(0, limit)
      .map((s) => s.skill);
  }

  catalog(): SkillCatalogEntry[] {
    return this.all().map((skill) => ({
      name: skill.name,
      description: skill.description,
      version: skill.version,
      category: skill.category,
      tags: skill.tags,
      license: skill.license,
      compatibility: skill.compatibility,
      inputs: skill.inputs,
      outputs: skill.outputs,
      prerequisites: skill.prerequisites,
      allowedTools: skill.allowedTools,
      dependencies: skill.dependencies,
      path: skill.dir,
      checksum: skill.checksum,
    }));
  }

  validations(): SkillValidationResult[] {
    return [...this.validation.values()];
  }

  setEnabledNames(names: string[] | null): void {
    const set = names ? new Set(names) : null;
    this.enabledNames = set;
    for (const skill of this.skills.values()) {
      skill.enabled = set === null ? true : set.has(skill.name);
    }
  }

  /**
   * Copy a validated skill directory into a target root. Used by `shipyard skills install`
   * and by the server when importing external skills.
   */
  async installSourceDir(sourceDir: string, targetRoot: string, overwrite = false): Promise<SkillInfo> {
    const { skill, validation } = await readSkillDir(sourceDir, 'external', null);
    if (!skill) throw new Error(`Invalid skill at ${sourceDir}: ${validation.errors.join('; ')}`);
    const targetDir = path.join(targetRoot, skill.name);
    if (fs.existsSync(targetDir) && !overwrite) {
      throw new Error(`Skill ${skill.name} already exists at ${targetDir}`);
    }
    await fsp.mkdir(targetDir, { recursive: true });
    await fsp.cp(sourceDir, targetDir, { recursive: true, force: true });
    const loaded = await readSkillDir(targetDir, 'external', this.enabledNames);
    if (!loaded.skill) throw new Error('Installed skill failed validation');
    this.skills.set(loaded.skill.name, loaded.skill);
    return loaded.skill;
  }

  /**
   * Import a skill from a SKILL.md body plus optional supporting files. Paths are
   * confined to the skill directory (no traversal).
   */
  async importFromContent(
    content: string,
    files: { path: string; content: string }[] = [],
    targetRoot?: string,
    overwrite = true,
  ): Promise<SkillInfo> {
    const parsed = parseSkillFile(content);
    if (!parsed.frontmatter || parsed.errors.length) {
      throw new Error(`Invalid SKILL.md: ${parsed.errors.join('; ') || 'missing frontmatter'}`);
    }
    const name = parsed.frontmatter.name;
    const root = targetRoot ?? this.roots.find((r) => r.source === 'external')?.path;
    if (!root) throw new Error('No external skill root configured');
    const targetDir = path.join(root, name);
    await fsp.mkdir(targetDir, { recursive: true });
    await fsp.writeFile(path.join(targetDir, 'SKILL.md'), content, 'utf8');
    for (const file of files) {
      const normalized = path.normalize(file.path).replace(/^(\.\.(\/|\\|$))+/, '');
      const full = path.join(targetDir, normalized);
      if (!full.startsWith(targetDir + path.sep)) throw new Error(`Unsafe file path: ${file.path}`);
      await fsp.mkdir(path.dirname(full), { recursive: true });
      await fsp.writeFile(full, file.content, 'utf8');
    }
    const { skill, validation } = await readSkillDir(targetDir, 'external', this.enabledNames);
    if (!skill) {
      await fsp.rm(targetDir, { recursive: true, force: true });
      throw new Error(`Imported skill is invalid: ${validation.errors.join('; ')}`);
    }
    if (overwrite) this.skills.set(skill.name, skill);
    return skill;
  }

  /** Validate every directory without requiring the registry to be usable. */
  static async validateDirectory(dir: string): Promise<SkillValidationResult[]> {
    const results: SkillValidationResult[] = [];
    const exists = await fsp.access(dir).then(() => true).catch(() => false);
    if (!exists) return results;
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const { validation } = await readSkillDir(path.join(dir, entry.name), 'builtin', null);
      results.push(validation);
    }
    return results.sort((a, b) => a.name.localeCompare(b.name));
  }

  get isLoaded(): boolean {
    return this.loaded;
  }
}

export function skillInstructions(skills: SkillInfo[], maxCharsPerSkill = 12_000): string {
  if (skills.length === 0) return 'No skills were selected.';
  return skills
    .map(
      (skill) =>
        `<skill name="${skill.name}" version="${skill.version}">\n${skill.body.slice(0, maxCharsPerSkill)}\n</skill>`,
    )
    .join('\n\n');
}
