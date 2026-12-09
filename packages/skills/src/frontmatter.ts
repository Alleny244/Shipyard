import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { SkillCompatibility } from '@shipyard/shared';

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const skillFrontmatterSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(NAME_RE, 'name must be lowercase kebab-case (a-z0-9 and single hyphens)'),
  description: z.string().min(10).max(1024),
  license: z.string().max(100).optional(),
  version: z.string().max(50).optional(),
  'allowed-tools': z.array(z.string()).optional(),
  metadata: z
    .object({
      version: z.string().max(50).optional(),
      category: z.string().max(80).optional(),
      tags: z.array(z.string().max(60)).max(30).optional(),
      compatibility: z
        .object({
          shipyard: z.string().max(100).optional(),
          agents: z.array(z.string().max(80)).max(30).optional(),
        })
        .passthrough()
        .optional(),
      inputs: z.array(z.string().max(300)).max(30).optional(),
      outputs: z.array(z.string().max(300)).max(30).optional(),
      prerequisites: z.array(z.string().max(300)).max(30).optional(),
      dependencies: z.array(z.string().max(80)).max(30).optional(),
      allowedTools: z.array(z.string().max(80)).max(40).optional(),
    })
    .passthrough()
    .optional(),
}).passthrough();

export type SkillFrontmatter = z.infer<typeof skillFrontmatterSchema>;

export interface ParsedSkillFile {
  frontmatter: SkillFrontmatter | null;
  body: string;
  raw: string;
  errors: string[];
  warnings: string[];
}

/**
 * Parses a SKILL.md per the Agent Skills spec: YAML frontmatter delimited by `---`,
 * followed by markdown instructions. Tolerant of CRLF and a BOM.
 */
export function parseSkillFile(raw: string, expectedDirName?: string): ParsedSkillFile {
  const errors: string[] = [];
  const warnings: string[] = [];
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---')) {
    return {
      frontmatter: null,
      body: text,
      raw,
      errors: ['SKILL.md must start with YAML frontmatter delimited by ---'],
      warnings,
    };
  }
  const end = text.indexOf('\n---', 3);
  if (end < 0) {
    return {
      frontmatter: null,
      body: text,
      raw,
      errors: ['YAML frontmatter is not closed with ---'],
      warnings,
    };
  }
  const yamlText = text.slice(text.indexOf('\n') + 1, end);
  const body = text.slice(end + 4).replace(/^\n+/, '');
  let parsed: unknown;
  try {
    parsed = parseYaml(yamlText);
  } catch (error) {
    return {
      frontmatter: null,
      body,
      raw,
      errors: [`Invalid YAML frontmatter: ${(error as Error).message}`],
      warnings,
    };
  }
  const result = skillFrontmatterSchema.safeParse(parsed);
  if (!result.success) {
    for (const issue of result.error.issues) {
      errors.push(`frontmatter.${issue.path.join('.') || '(root)'}: ${issue.message}`);
    }
    return { frontmatter: null, body, raw, errors, warnings };
  }
  const frontmatter = result.data;
  if (expectedDirName && frontmatter.name !== expectedDirName) {
    warnings.push(
      `frontmatter name "${frontmatter.name}" does not match directory "${expectedDirName}" (the spec requires them to match)`,
    );
  }
  if (!body.trim()) errors.push('SKILL.md body has no instructions');
  if (body.trim() && !/^#\s+/m.test(body)) warnings.push('SKILL.md body has no top-level heading');
  if (!frontmatter.description || frontmatter.description.length < 20) {
    warnings.push('description is very short; agents use it for discovery');
  }
  return { frontmatter, body, raw, errors, warnings };
}

export function versionOf(frontmatter: SkillFrontmatter): string {
  return frontmatter.version ?? frontmatter.metadata?.version ?? '0.0.0';
}

export function compatibilityOf(frontmatter: SkillFrontmatter): SkillCompatibility {
  return {
    shipyard: frontmatter.metadata?.compatibility?.shipyard ?? '>=0.1.0',
    agents: frontmatter.metadata?.compatibility?.agents ?? [
      'claude-code',
      'cursor',
      'codex',
      'opencode',
      'any-agent-skills-compatible',
    ],
  };
}

export function allowedToolsOf(frontmatter: SkillFrontmatter): string[] {
  return frontmatter.metadata?.allowedTools ?? frontmatter['allowed-tools'] ?? [];
}

export function skillNameFromPath(filePath: string): string {
  return path.basename(path.dirname(filePath));
}

export function readSkillFile(filePath: string): string {
  return readFileSync(filePath, 'utf8');
}
