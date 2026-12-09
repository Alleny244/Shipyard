const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'code-refactoring',
    title: 'Code Refactoring',
    description:
      'Refactor existing code safely while preserving observable behaviour, using characterization tests, small reversible steps, and continuous validation. Use for restructuring, simplification, deduplication, and technical-debt reduction.',
    category: 'development',
    tags: ['refactor', 'technical-debt', 'behaviour-preservation', 'cleanup', 'maintainability'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Improve structure without changing behaviour. Refactoring is only complete when existing behaviour is proven unchanged by tests and the improvement is measurable.',
    whenToUse: [
      'Restructuring modules, extracting abstractions, renaming, or removing duplication.',
      'Reducing technical debt or complexity before a feature.',
      'Preparing code for a migration while keeping the public contract stable.',
      'A reviewer requested maintainability improvements with no behaviour change.',
    ],
    prerequisites: [
      'A working test suite, or time to add characterization tests first.',
      'Repository profile and conventions.',
      'A clear statement of the behaviour contract to preserve.',
    ],
    inputs: ['refactoring goal', 'target files/modules', 'existing tests', 'behaviour contract'],
    inputSpecs: [
      { name: 'goal', required: true, description: 'Specific structural outcome, e.g. "extract HTTP client from handlers".' },
      { name: 'targets', required: true, description: 'Files or modules in scope, and explicit out-of-scope areas.' },
      { name: 'contract', required: true, description: 'Observable behaviour that must not change: public APIs, errors, side effects.' },
    ],
    outputs: ['refactored code', 'characterization/regression tests', 'behaviour-preservation evidence', 'complexity metrics'],
    allowedTools: ['read', 'search', 'write', 'shell', 'git'],
    dependencies: ['repository-exploration', 'test-strategy'],
    workflow: [
      'Define the behaviour contract: public APIs, inputs/outputs, error types, side effects, ordering, performance expectations.',
      'Establish a baseline: run the relevant suites and record results. Add characterization tests where contract coverage is missing.',
      'Choose a concrete refactoring pattern (extract function/module, move, rename, inline, parameter object, polymorphism) and write it in the plan.',
      'Refactor in small, reversible steps. Each step should compile and keep tests green.',
      'Use automated refactoring tools or mechanical edits where possible; never mix logic changes with moves.',
      'After each step run the fastest relevant tests; run the full affected suite before the next major step.',
      'Remove dead code only after proving it is unreachable (reference search, entry points, dynamic usage).',
      'Document deliberate public API changes and provide a deprecation path if any are unavoidable.',
      'Measure the improvement: duplication, complexity, coupling, test runtime, or readability heuristics. State before/after.',
      'Review the final diff for accidental behaviour changes, formatting noise, and leftover scaffolding.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Refactoring goal\n## Behaviour contract\n## Baseline (tests and metrics)\n## Steps taken (each with validation)\n## Result (metrics before -> after)\n## Public API changes (none, or migration path)\n## Validation evidence\n## Out-of-scope follow-ups\n```',
    failureHandling: [
      'No tests cover the behaviour: add characterization tests before refactoring; if impossible, stop and report the risk.',
      'Tests are flaky: fix or quarantine the flake with evidence before relying on the suite.',
      'A refactoring step causes behaviour change: revert that step and re-plan rather than adjusting expectations.',
      'The public API must change: treat it as a feature/breaking change with deprecation, versioning, and approval, not a pure refactor.',
      'Scope explodes: stop at a stable point, leave the tree green, and split the remainder into follow-ups.',
    ],
    qualityGates: [
      'Behaviour-preservation tests pass before and after.',
      'No public contract changed without an explicit migration path.',
      'No unrelated feature work in the diff.',
      'Each commit or step leaves the tree buildable and testable.',
      'Measured improvement is stated, not just asserted.',
      'Dead code removal is backed by reference analysis.',
    ],
    guardrails: [
      'Never combine large refactors with behaviour changes in one change set.',
      'Never rename or move files without updating imports, docs, and build config.',
      'Never remove error handling or tests in the name of simplification.',
      'Keep the default branch green: no long-lived incomplete refactor.',
    ],
    files: [
      {
        path: 'references/refactoring-patterns.md',
        description: 'Common safe refactoring moves and the evidence each requires.',
        content: `# Safe refactoring patterns

| Pattern | When | Evidence required |
| --- | --- | --- |
| Extract function | Long function, repeated block | Tests around callers; no behaviour change |
| Extract module | Mixed responsibilities | Import graph check; public surface unchanged |
| Move file | Misplaced ownership | All imports/build config updated; tests pass |
| Rename symbol | Unclear naming | Language server rename; no reflection/dynamic usage |
| Inline | Indirection adds no value | Single caller proven; tests pass |
| Introduce parameter object | Many related args | Call-site compilation; defaults preserved |
| Replace conditional with polymorphism | Growing type switch | Table-driven tests for each branch |
| Remove dead code | No references reachable | Static search + entrypoint review |
| Deduplicate | Identical logic in 2+ places | Unified tests cover each former caller |

Rules: one pattern per step, validate after each step, and never change behaviour to make the pattern fit.
`,
      },
    ],
  },

  {
    name: 'dependency-management',
    title: 'Dependency Management',
    description:
      'Upgrade, add, or remove dependencies safely by reviewing changelogs, breaking changes, security advisories, licences, and compatibility. Use for version bumps, vulnerability remediation, and dependency hygiene.',
    category: 'development',
    tags: ['dependencies', 'upgrade', 'security', 'lockfile', 'compatibility'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Change dependency versions or sets with evidence: what changed upstream, what breaks, which tests prove compatibility, and how to roll back. Automated bump PRs are only useful when they are actually validated.',
    whenToUse: [
      'Upgrading a direct or transitive dependency, including major-version bumps.',
      'Responding to a security advisory or licence issue.',
      'Removing unused dependencies or replacing a deprecated package.',
      'Evaluating a new dependency before adding it.',
    ],
    prerequisites: [
      'Repository profile with package manager and lockfile.',
      'Access to dependency metadata and changelogs (registry, advisory database).',
      'A working test/build toolchain in the workspace.',
    ],
    inputs: ['package manager and lockfile', 'target dependencies or audit report', 'changelogs and advisories', 'compatibility constraints'],
    inputSpecs: [
      { name: 'targets', required: true, description: 'Packages and target versions, or "outdated"/"audit" to discover them.' },
      { name: 'workspace', required: true, description: 'Checkout with lockfile and tests.' },
      { name: 'policy', required: false, description: 'Allowed licences, minimum versions, major-bump rules, maintenance window.' },
    ],
    outputs: ['upgraded dependencies and lockfile', 'breaking-change analysis', 'compatibility test evidence', 'rollback plan'],
    allowedTools: ['read', 'search', 'write', 'shell', 'git'],
    dependencies: ['repository-exploration', 'test-execution', 'security-review'],
    workflow: [
      'Inventory current dependencies and versions. Identify direct vs transitive and which are actually used.',
      'Determine the goal: security fix, bug fix, feature need, or hygiene. Prefer the smallest version change that meets it.',
      'Read upstream release notes and changelogs for every version between current and target. List breaking changes, deprecations, and migration steps.',
      'Check peer dependencies, engine/runtime requirements, and known incompatibilities with the rest of the dependency graph.',
      'Check security advisories and licences for the target version and record the result.',
      'Update one dependency or tightly coupled group at a time and regenerate the lockfile with the project’s package manager and flags.',
      'Run install from the lockfile in a clean environment to prove reproducibility.',
      'Run the full relevant validation: build, typecheck, lint, unit, integration, and any compatibility matrix. Fix code for API changes rather than pinning silently.',
      'For major upgrades, test the documented migration paths and update config, imports, and polyfills.',
      'Measure impact where relevant: bundle size, startup time, test runtime. Record before/after.',
      'If validation fails and the fix is out of scope, revert to a safe version and report the blocker with the exact error.',
      'Document the upgrade, evidence, and rollback command.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Goal\n## Changes (package: from -> to, direct/transitive)\n## Breaking changes reviewed\n## Validation matrix\n| Command | Result |\n## Security / licence outcome\n## Size / performance impact (optional)\n## Rollback\n## Deferred upgrades and reasons\n```',
    failureHandling: [
      'Upstream changelog unavailable: inspect the diff or release commits; if still unknowable, treat the bump as high risk and widen testing.',
      'Peer/runtime incompatibility: choose a compatible version or upgrade the peer first; do not force with ignored peer checks.',
      'Tests fail after the bump: determine whether it is an expected API migration or an upstream regression; revert if it cannot be fixed within scope.',
      'Lockfile conflict or registry outage: do not hand-edit the lockfile; restore the previous lockfile and report.',
      'A security advisory has no fixed version: document compensating controls and escalate; never suppress the advisory without a recorded rationale.',
      'Licence is unacceptable: do not merge; propose an alternative package.',
    ],
    qualityGates: [
      'Lockfile is regenerated by the package manager and committed.',
      'Changelog review covers every skipped version, including breaking changes.',
      'Clean install from the lockfile succeeds.',
      'Build, typecheck, lint, and relevant test suites pass.',
      'Security and licence checks are recorded for the target version.',
      'Rollback is a single, tested command.',
    ],
    guardrails: [
      'Do not use `--force`, `--legacy-peer-deps`, or ignore-scripts to make an incompatible bump pass without approval.',
      'Do not upgrade unrelated packages in the same change.',
      'Do not add a dependency for functionality that is trivial or already available.',
      'Do not run package scripts from untrusted packages with elevated permissions.',
    ],
    notes: [
      'For CVE-driven work, pair this skill with `security-review` and include the advisory ID in the PR.',
      'Shipyard’s proactive scanner can propose outdated and vulnerable dependency tasks.',
    ],
    files: [
      {
        path: 'scripts/outdated.sh',
        description: 'Detects the package manager and prints outdated/audit information without modifying files.',
        content: `#!/usr/bin/env bash
# outdated.sh - read-only dependency inventory and outdated report.
set -u
cd "\${1:-.}" || exit 2

if [ -f package.json ] || [ -f package-lock.json ]; then
  echo "== node (npm) =="
  node -e "const p=require('./package.json'); console.log('direct deps:', Object.keys(p.dependencies||{}).length, 'dev:', Object.keys(p.devDependencies||{}).length)" 2>/dev/null
  npm outdated --json 2>/dev/null || echo "(npm outdated returned no parseable output)"
  echo "-- audit --"
  npm audit --json 2>/dev/null | head -c 4000 || echo "(audit unavailable)"
  exit 0
fi

if [ -f pnpm-lock.yaml ]; then
  echo "== node (pnpm) =="; pnpm outdated 2>/dev/null; pnpm audit 2>/dev/null; exit 0
fi
if [ -f yarn.lock ]; then
  echo "== node (yarn) =="; yarn outdated 2>/dev/null; exit 0
fi

if [ -f pyproject.toml ] || [ -f requirements.txt ]; then
  echo "== python =="
  command -v uv >/dev/null 2>&1 && uv pip list --outdated 2>/dev/null
  python3 -m pip list --outdated 2>/dev/null || echo "(pip unavailable)"
  python3 -m pip_audit 2>/dev/null || echo "(pip-audit not installed)"
  exit 0
fi

if [ -f go.mod ]; then
  echo "== go =="; go list -m -u all 2>/dev/null | head -60; exit 0
fi
if [ -f Cargo.toml ]; then
  echo "== rust =="
  command -v cargo-outdated >/dev/null 2>&1 && cargo outdated 2>/dev/null || echo "(install cargo-outdated for a report)"
  exit 0
fi

echo "No supported manifest found in $(pwd)"
exit 1
`,
      },
      {
        path: 'references/upgrade-playbook.md',
        description: 'Major-version upgrade checklist used by the dependency agent.',
        content: `# Upgrade playbook

1. Read the full changelog between current and target versions.
2. List breaking changes and map each to files in this repository.
3. Check runtime/engine, peer dependencies, and transitive conflicts.
4. Update one dependency at a time; regenerate the lockfile with the native tool.
5. Compile/typecheck before running tests to surface API breaks quickly.
6. Run unit -> integration -> E2E in that order; stop at the first real failure.
7. For each break, apply the documented migration, not a workaround pin.
8. Re-check security advisories and licence for the new version.
9. Record performance/bundle impact for user-facing packages.
10. Revert the entire change if a blocker cannot be resolved in scope; do not merge a partially migrated tree.
`,
      },
    ],
  },
];
