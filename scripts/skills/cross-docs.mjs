const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'cross-repository-development',
    title: 'Cross-Repository Development',
    description:
      'Coordinate changes across multiple repositories: map dependencies, define contracts, sequence rollouts, and keep every repository independently valid. Use for shared-library upgrades, API changes, and coordinated feature delivery.',
    category: 'development',
    tags: ['cross-repo', 'monorepo', 'coordination', 'contracts', 'rollout'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Deliver a multi-repository change without breaking consumers: contract-first design, compatibility windows, ordered delivery, and verification in every affected repository.',
    whenToUse: [
      'A change to a shared library, schema, API, or configuration affects multiple repositories.',
      'A feature spans a service and its clients.',
      'An upgrade requires coordinated version bumps downstream.',
      'A monorepo package boundary requires multiple publishes.',
    ],
    prerequisites: [
      'Access to every affected repository.',
      'Dependency graph: who consumes whom, and which versions.',
      'Requirements and acceptance criteria for the end-to-end outcome.',
    ],
    inputs: ['repositories and ownership', 'dependency graph/contracts', 'requirements', 'rollout constraints'],
    inputSpecs: [
      { name: 'repositories', required: true, description: 'Repositories or packages with owners and branches.' },
      { name: 'contract', required: true, description: 'The shared interface, schema, or version that changes.' },
      { name: 'constraints', required: false, description: 'Release windows, compatibility requirements, deployment order.' },
    ],
    outputs: ['dependency/impact map', 'contract change plan', 'ordered PR plan', 'compatibility and rollout plan'],
    allowedTools: ['read', 'search', 'shell', 'git', 'cross-repo'],
    dependencies: ['repository-exploration', 'implementation-planning'],
    workflow: [
      'Build the dependency map: which repositories consume the changing contract, at which versions, and who owns them.',
      'Identify the contract: API schema, wire format, database shape, package exports, or configuration keys. Make it explicit and versioned.',
      'Prefer backward-compatible expansion: add new fields/endpoints/flags before removing or changing existing ones.',
      'Design the rollout order: producer publishes an additive change -> consumers adopt -> old path deprecated -> cleanup after the window.',
      'Create one plan per repository with its own validation commands, plus a coordination plan for ordering.',
      'Implement the producer change first and validate it independently. Do not rely on unreleased downstream code.',
      'Update consumers against the published or locally linked version; run each repository’s own tests.',
      'Add contract tests or fixtures that fail if producer and consumer diverge.',
      'Prepare PRs per repository with cross-links, release notes, and an explicit merge order. Use draft PRs to signal not-ready.',
      'Define verification for the integrated outcome: end-to-end test, staging smoke, or contract verification.',
      'Document rollback per repository and for the coordinated set.',
      'Track completion: all PRs merged in order, versions published, consumers upgraded, deprecations removed only after the window.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Contract\n## Dependency map\n| Repo | Role | Current version | Owner |\n## Compatibility strategy\n## Ordered delivery plan\n| Order | Repo | Change | PR | Validation |\n## Integrated verification\n## Rollback\n## Risks and open questions\n```',
    failureHandling: [
      'A repository is inaccessible: proceed with the known set, mark the gap as blocking for integrated validation, and escalate ownership.',
      'A consumer cannot upgrade in the window: keep the compatible path, extend deprecation, and record the follow-up.',
      'Ordering cannot be satisfied (shared release train): use feature flags or versioned endpoints to decouple deploys.',
      'Contract mismatch discovered late: stop, add a contract test that captures it, and fix the producer first.',
      'Partial delivery is unavoidable: leave every repository valid and never merge a consumer depending on an unpublished producer.',
    ],
    qualityGates: [
      'Every affected repository is identified with evidence from dependency metadata.',
      'The contract change is versioned and backward compatible, or explicitly breaking with an approved migration.',
      'Each repository is independently green after its change.',
      'Integrated validation exists and is recorded, not assumed.',
      'Merge order is explicit and enforced by PR dependencies/notes.',
      'Rollback exists per repository and for the coordinated set.',
    ],
    guardrails: [
      'Do not merge a consumer against an unreleased producer version.',
      'Do not change a wire contract without a compatibility plan.',
      'Do not claim cross-repository success without integrated evidence.',
      'Respect each repository’s contribution and review rules.',
    ],
    files: [
      {
        path: 'references/coordination-playbook.md',
        description: 'Coordination patterns: expand/contract, versioned endpoints, flags, and merge trains.',
        content: `# Cross-repository coordination playbook

## Patterns

- **Expand/contract** — add the new shape, migrate consumers, then remove the old shape after a measured window.
- **Versioned endpoint/package** — publish v2 alongside v1; consumers pin explicitly.
- **Feature flag** — deploy code dark, enable per consumer or environment.
- **Merge train** — merge producer first, then consumers in dependency order; never invert.

## Required artifacts

1. Contract definition (schema/OpenAPI/types) checked into the producer repository.
2. Consumer inventory with versions.
3. Per-repo validation commands and results.
4. Integrated verification (contract test, staging smoke, E2E).
5. Rollback steps and trigger conditions.
6. Deprecation removal date and owner.

## Anti-patterns

- Merging consumers first and "fixing forward".
- Breaking a schema and relying on coordinated deploys.
- Silent version drift between repositories.
- Cross-repo changes without a single accountable owner.
`,
      },
    ],
  },

  {
    name: 'documentation-development',
    title: 'Documentation Development',
    description:
      'Create and update documentation that matches the code: READMEs, guides, API reference, docstrings, examples, changelogs, and migration notes. Use when a change alters documented behaviour or documentation is missing or stale.',
    category: 'development',
    tags: ['documentation', 'readme', 'api-docs', 'changelog', 'examples'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Produce accurate, navigable documentation for a specific audience, verified against the implementation. Documentation is part of the change, not an afterthought.',
    whenToUse: [
      'A user-facing behaviour, API, configuration option, or CLI changed.',
      'A README, guide, docstring, or example is missing, stale, or wrong.',
      'A new feature needs usage instructions, migration notes, or a changelog entry.',
      'A support question reveals a documentation gap.',
    ],
    prerequisites: [
      'The implementation or a reviewed diff to document.',
      'Repository profile and documentation conventions.',
      'Audience and the task the documentation must support.',
    ],
    inputs: ['code/diff', 'target audience', 'existing docs and style guide', 'acceptance criteria'],
    inputSpecs: [
      { name: 'subject', required: true, description: 'Feature, API, change, or gap to document.' },
      { name: 'audience', required: false, description: 'End users, integrators, operators, or contributors.' },
      { name: 'sources', required: true, description: 'Code, tests, diffs, and existing docs used as ground truth.' },
    ],
    outputs: ['documentation changes', 'verified examples', 'changelog entry', 'docs consistency check'],
    allowedTools: ['read', 'search', 'write', 'shell'],
    dependencies: ['repository-exploration'],
    workflow: [
      'Identify the audience and the job the reader is trying to do. Write for that job, not for the implementation.',
      'Read code and tests to establish ground truth: parameter names, defaults, error messages, limits, and edge cases.',
      'Locate the canonical place for this content (README section, docs/, API reference, docstring, changelog). Follow existing structure and tone.',
      'Draft the minimal complete content: what it does, when to use it, prerequisites, a working example, common errors, and links.',
      'Use executable examples. Run them against the real code when possible; otherwise mark them clearly as illustrative.',
      'Document failure behaviour, limits, and security considerations — including what not to do.',
      'Update all affected surfaces together: README, API docs, CLI help, examples, changelog, migration guide, config reference.',
      'Check internal links, anchors, version references, and stale screenshots or diagrams.',
      'Verify code snippets compile/run or are marked pseudo-code. Remove references to APIs that no longer exist.',
      'Self-review for accuracy, brevity, scannability, and inclusive language. Prefer short sentences and concrete examples.',
      'For release-visible changes, add a changelog entry with user impact and migration step.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Audience and goal\n## Files updated\n## Content summary\n## Examples verified (command -> result)\n## Links and references checked\n## Gaps and follow-ups\n```',
    failureHandling: [
      'The implementation is ambiguous or unfinished: document only verified behaviour and mark the rest as pending.',
      'No canonical docs location exists: propose one following repository conventions and keep the change minimal.',
      'Examples cannot be executed (missing credentials/services): state prerequisites explicitly and label the example as unexecuted.',
      'Docs contradict code: trust the code, cite the file, fix the docs, and flag the discrepancy.',
      'Translation/localisation required: keep source edits and translations separate and mark untranslated strings.',
    ],
    qualityGates: [
      'All statements match current code or tests.',
      'Every command and code sample is copy-pasteable and correct, or explicitly marked illustrative.',
      'Links and anchors resolve.',
      'The change includes a changelog entry when behaviour is user-visible.',
      'The documentation answers the audience’s task, not internal implementation trivia.',
      'Deprecated or removed APIs are no longer documented as current.',
    ],
    guardrails: [
      'Do not document secrets, internal hostnames, or personal data.',
      'Do not invent configuration options or APIs.',
      'Do not rewrite unrelated documentation or reformat the whole file.',
      'Do not claim examples were run if they were not.',
    ],
    files: [
      {
        path: 'references/doc-structure.md',
        description: 'Structure guide for READMEs, how-to guides, API reference, and changelogs.',
        content: `# Documentation structure guide

## README
1. What it is (one sentence)
2. Why it exists / key capability
3. Install / prerequisites
4. Quick start (verified example)
5. Configuration reference
6. Common workflows
7. Troubleshooting
8. Contributing / licence links

## How-to guide
- Goal stated in the title ("Configure SSO with Okta")
- Prerequisites and required permissions
- Numbered steps with commands
- Expected output after each step
- Failure modes and how to recover

## API reference
- Signature / endpoint / option
- Required vs optional parameters, defaults, types
- Returns and errors (status codes, error shapes)
- One minimal example and one realistic example
- Version/deprecation notes

## Changelog
Keep a Changelog format: Added, Changed, Deprecated, Removed, Fixed, Security.
Write for users: what changed and what they must do, not internal ticket numbers alone.
`,
      },
    ],
  },
];
