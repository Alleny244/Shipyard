#!/usr/bin/env node
/**
 * Generates the checked-in Agent Skills under /skills from structured content.
 * The generated SKILL.md files are the product artifact; this script only keeps the
 * repeated frontmatter/markdown structure consistent. Run `npm run skills:validate`
 * and `npm run skills:catalog` afterwards.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skills as discovery } from './skills/discovery.mjs';
import { skills as discoveryPlanning } from './skills/discovery-planning.mjs';
import { skills as developmentCore } from './skills/development-core.mjs';
import { skills as developmentAdvanced } from './skills/development-advanced.mjs';
import { skills as crossDocs } from './skills/cross-docs.mjs';
import { skills as qualityStrategy } from './skills/quality-strategy.mjs';
import { skills as qualityExecution } from './skills/quality-execution.mjs';
import { skills as qualityAnalysis } from './skills/quality-analysis.mjs';
import { skills as qualityAssessment } from './skills/quality-assessment.mjs';
import { skills as review } from './skills/review.mjs';
import { skills as ciDelivery } from './skills/ci-delivery.mjs';
import { skills as release } from './skills/release.mjs';
import { skills as workflowPolicy } from './skills/workflow-policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillsRoot = path.join(root, 'skills');

const yamlList = (items, indent = '    ') =>
  items.length === 0 ? ' []' : '\n' + items.map((i) => `${indent}- ${JSON.stringify(i)}`).join('\n');

function render(skill) {
  const fm = [
    '---',
    `name: ${skill.name}`,
    `description: ${JSON.stringify(skill.description)}`,
    `license: ${skill.license ?? 'Apache-2.0'}`,
    'metadata:',
    `  version: ${skill.version ?? '1.0.0'}`,
    `  category: ${skill.category}`,
    `  tags:${yamlList(skill.tags)}`,
    '  compatibility:',
    '    shipyard: ">=0.1.0"',
    `    agents:${yamlList(skill.agentCompatibility ?? ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'], '      ')}`,
    `  inputs:${yamlList(skill.inputs)}`,
    `  outputs:${yamlList(skill.outputs)}`,
    `  prerequisites:${yamlList(skill.prerequisites)}`,
    `  dependencies:${yamlList(skill.dependencies ?? [])}`,
    `  allowedTools:${yamlList(skill.allowedTools ?? ['read', 'search', 'shell'])}`,
    '---',
  ].join('\n');

  const section = (title, body) => (body ? `\n## ${title}\n\n${body}\n` : '');
  const bullets = (items) => items.map((i) => `- ${i}`).join('\n');
  const numbered = (items) => items.map((i, idx) => `${idx + 1}. ${i}`).join('\n');

  const inputsTable = [
    '| Input | Required | Description |',
    '| --- | --- | --- |',
    ...skill.inputSpecs.map(
      (i) => `| \`${i.name}\` | ${i.required ? 'yes' : 'no'} | ${i.description} |`,
    ),
  ].join('\n');

  const body = [
    `# ${skill.title}`,
    '',
    skill.purpose,
    '',
    '## When to use this skill',
    '',
    bullets(skill.whenToUse),
    '',
    '## Prerequisites',
    '',
    bullets(skill.prerequisites),
    '',
    '## Inputs',
    '',
    inputsTable,
    '',
    '## Workflow',
    '',
    numbered(skill.workflow),
    '',
    '## Output contract',
    '',
    skill.outputContract,
    '',
    '## Failure handling',
    '',
    bullets(skill.failureHandling),
    '',
    '## Quality gates',
    '',
    skill.qualityGates.map((g) => `- [ ] ${g}`).join('\n'),
    '',
    '## Guardrails',
    '',
    bullets(skill.guardrails),
    ...(skill.notes ? [section('Notes', bullets(skill.notes))] : []),
    ...(skill.files?.length
      ? [
          section(
            'Bundled resources',
            bullets(
              skill.files.map(
                (f) => `\`${f.path}\` — ${f.description}`,
              ),
            ),
          ),
        ]
      : []),
    '\n---\n\n_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._',
    '',
  ].join('\n');

  return `${fm}\n\n${body}`;
}

function writeFile(rel, content, executable = false) {
  const full = path.join(skillsRoot, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  if (executable) fs.chmodSync(full, 0o755);
}

const all = [
  ...discovery,
  ...discoveryPlanning,
  ...developmentCore,
  ...developmentAdvanced,
  ...crossDocs,
  ...qualityStrategy,
  ...qualityExecution,
  ...qualityAnalysis,
  ...qualityAssessment,
  ...review,
  ...ciDelivery,
  ...release,
  ...workflowPolicy,
];
const seen = new Set();
for (const skill of all) {
  if (seen.has(skill.name)) throw new Error(`Duplicate skill: ${skill.name}`);
  seen.add(skill.name);
  writeFile(path.join(skill.name, 'SKILL.md'), render(skill));
  for (const file of skill.files ?? []) {
    writeFile(path.join(skill.name, file.path), file.content, file.executable ?? file.path.startsWith('scripts/'));
  }
}

writeFile(
  'README.md',
  `# Shipyard Agent Skills

Shipyard's engineering capabilities are published as portable [Agent Skills](https://agentskills.io/).
Each directory is a self-contained skill: a \`SKILL.md\` with YAML frontmatter (name, description,
version, compatibility, inputs/outputs), optional \`references/\` and executable \`scripts/\`.

There are ${all.length} skills across four categories: engineering discovery, development, quality
engineering, and review & delivery.

## Use them outside Shipyard

Any Agent Skills–compatible agent (Claude Code, Cursor, Codex, OpenCode, custom runtimes) can
discover and load these skills directly:

\`\`\`bash
# Copy the skills you need into your agent's skills directory, or keep a shared checkout.
cp -r skills/bug-fixing ~/.claude/skills/bug-fixing
cp -r skills/test-execution ~/.cursor/skills/test-execution

# Or point an agent at this directory and let it discover SKILL.md files.
ls skills/*/SKILL.md
\`\`\`

Skills do not import Shipyard code. Supporting scripts use only \`bash\`, \`git\`, and standard
Unix tools, so they run anywhere. Model choice, prompt style and tool names are never hardcoded.

## Discover

\`\`\`bash
npm run skills -- list                       # all skills with versions and categories
npm run skills -- search "flaky integration" # ranked discovery
npm run skills -- show bug-fixing            # full instructions
npm run skills -- validate                   # spec + compatibility validation
npm run skills -- catalog --write            # regenerate skills/catalog.json
\`\`\`

\`catalog.json\` is the machine-readable index (descriptions, versions, compatibility, checksums).
Shipyard's MCP servers expose the same catalog via \`list_skills\` and \`get_skill\`.

## Versioning and compatibility

Skills are versioned independently with semver. Frontmatter compatibility declares the Shipyard
release range and compatible agent runtimes. Ships are immutable: bump \`metadata.version\` when
instructions or scripts change. \`checksum\` in the catalog enables integrity checks and change
detection when importing third-party skills.

## Importing external skills

\`\`\`bash
npm run skills -- install /path/to/skill --to "$SHIPYARD_DATA_DIR/skills/external"
\`\`\`

Shipyard validates external skills (name format, description length, frontmatter, body) and
refuses directory traversal. Enable or disable imported skills from the dashboard's Skill
Marketplace. Skills shadowing a builtin name are ignored.
`,
);

console.log(`Generated ${all.length} skills in ${skillsRoot}`);
