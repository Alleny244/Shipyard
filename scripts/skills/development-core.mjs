const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'feature-development',
    title: 'Feature Development',
    description:
      'Implement new features and enhancements that follow existing repository conventions, include tests, and preserve backward compatibility. Use when adding capability or extending behaviour in an understood codebase.',
    category: 'development',
    tags: ['feature', 'implementation', 'coding', 'backward-compatibility', 'definition-of-done'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Ship a small, coherent, production-quality feature change: idiomatic code, tests, docs, and no unrelated churn. The change should look like it was written by the team that owns the repository.',
    whenToUse: [
      'Adding a new capability, endpoint, command, option, or integration point.',
      'Extending existing behaviour with new inputs, outputs, or configuration.',
      'Implementing an enhancement with defined acceptance criteria.',
    ],
    prerequisites: [
      'Repository profile with build/test commands and conventions.',
      'Requirements and acceptance criteria.',
      'An implementation plan for anything beyond a local change.',
      'A writable workspace on a task branch, never the default branch.',
    ],
    inputs: ['requirements and acceptance criteria', 'repository profile', 'implementation plan', 'workspace path'],
    inputSpecs: [
      { name: 'requirements', required: true, description: 'Acceptance criteria and non-goals for the feature.' },
      { name: 'plan', required: false, description: 'Ordered implementation steps with file targets.' },
      { name: 'workspace', required: true, description: 'Isolated checkout where changes are applied.' },
    ],
    outputs: ['implementation diff', 'tests', 'documentation updates', 'self-review notes', 'validation evidence'],
    allowedTools: ['read', 'search', 'write', 'shell', 'git'],
    dependencies: ['repository-exploration', 'requirements-analysis', 'implementation-planning'],
    workflow: [
      'Read the affected files end-to-end before editing. Find existing patterns for similar features and copy their structure.',
      'Confirm the feature does not already exist partially. Reuse existing utilities instead of duplicating logic.',
      'Design the smallest coherent change: public surface, data flow, error handling, configuration, migration if needed.',
      'Implement in small increments. Keep unrelated refactoring out of the feature diff.',
      'Handle failure modes explicitly: validation, empty states, timeouts, permissions, backward compatibility.',
      'Add or update tests alongside the code: at least one happy path, one boundary case, and one failure mode per acceptance criterion.',
      'Update documentation, examples, types, help text, and changelog when the public surface changes.',
      'Run the repository formatter, linter, typecheck, and relevant tests. Fix failures caused by the change; never disable checks.',
      'Self-review the diff: remove debug output, stale TODOs, dead code, and accidental file changes.',
      'Confirm every acceptance criterion is satisfied and record evidence (command + result) for each.',
      'Hand off a concise summary: what changed, why, how it was validated, and what the reviewer should scrutinise.',
    ],
    outputContract:
      'Return a change report:\n\n```markdown\n## Summary\n## Files changed (with purpose)\n## Behaviour and compatibility notes\n## Tests added/updated\n## Validation evidence\n- command -> exit code / pass-fail counts\n## Acceptance criteria coverage\n| AC | Status | Evidence |\n## Follow-ups (explicitly out of scope)\n```',
    failureHandling: [
      'A required dependency or service is missing: implement behind the existing abstraction with a clear error and record the unverified path.',
      'Tests fail for pre-existing reasons: capture the baseline failure, isolate the new failure, and do not claim green.',
      'The feature requires a schema/API change that breaks compatibility: stop and propose a migration or versioning approach first.',
      'The plan conflicts with repository conventions: follow the conventions and record the deviation from the plan.',
      'Scope grows beyond the acceptance criteria: finish the smallest valuable slice and list the rest as follow-ups.',
      'A step cannot be completed within budget: leave the workspace buildable, report the exact blocker, and hand off state.',
    ],
    qualityGates: [
      'All acceptance criteria have corresponding tests or explicit validation evidence.',
      'No existing tests were skipped, weakened, or deleted to make the change pass.',
      'No secrets, debug logs, or commented-out code remain.',
      'Public API changes are documented and compatible or explicitly versioned.',
      'Lint, typecheck, and relevant test suites pass, or failures are proven pre-existing.',
      'The diff is limited to the feature and its tests/docs.',
    ],
    guardrails: [
      'Do not commit to the default branch or push without permission.',
      'Do not add new dependencies without justification and a licence/security check.',
      'Do not disable CI checks, bypass hooks, or use destructive git commands.',
      'Do not read or print credentials; use documented environment variables.',
      'Do not rewrite unrelated files for formatting.',
    ],
    notes: [
      'Prefer the repository’s existing error and logging conventions over generic ones.',
      'If the change is cross-repository, also load `cross-repository-development`.',
    ],
    files: [
      {
        path: 'references/definition-of-done.md',
        description: 'Checklist the developer and reviewer agents share for a feature to be considered done.',
        content: `# Definition of done

- [ ] Acceptance criteria implemented and each has evidence
- [ ] Unit tests for logic and boundaries
- [ ] Integration/API tests where the feature crosses a boundary
- [ ] Error paths handled with actionable messages
- [ ] Input validation at trust boundaries
- [ ] Backward compatibility considered (API, config, data)
- [ ] Types updated; no untyped escape hatches
- [ ] Documentation, examples, and changelog updated
- [ ] Lint, typecheck, build, and relevant tests pass
- [ ] No secrets, debug code, or unrelated changes
- [ ] Diff reviewed by a second context (reviewer agent or human)
- [ ] Rollback path understood
`,
      },
    ],
  },

  {
    name: 'bug-fixing',
    title: 'Bug Fixing',
    description:
      'Investigate and fix bugs by reproducing first, finding the root cause, adding a regression test, and applying the smallest correct fix. Use for defects, crashes, incorrect behaviour, and regressions.',
    category: 'development',
    tags: ['bug', 'fix', 'root-cause', 'regression-test', 'debugging'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Replace symptom patching with evidence-driven repair: reproduce, isolate, explain, fix at the root, and lock the behaviour with a regression test.',
    whenToUse: [
      'A reported defect has a clear failure mode or error.',
      'A previously working behaviour regressed.',
      'A crash, incorrect result, or data corruption needs root-cause analysis.',
      'A CI failure points to a real code defect; use ci-investigation first for infrastructure causes.',
    ],
    prerequisites: [
      'Issue analysis with reproduction steps, or enough information to construct them.',
      'Repository profile and the canonical test command.',
      'A workspace where the bug can be reproduced.',
    ],
    inputs: ['bug report', 'reproduction steps', 'expected vs actual behaviour', 'workspace'],
    inputSpecs: [
      { name: 'report', required: true, description: 'Bug description with expected/actual behaviour and environment.' },
      { name: 'workspace', required: true, description: 'Checkout at the affected revision.' },
      { name: 'logs', required: false, description: 'Stack traces, CI logs, or trace IDs.' },
    ],
    outputs: ['root cause explanation', 'regression test', 'minimal fix', 'validation evidence'],
    allowedTools: ['read', 'search', 'write', 'shell', 'git'],
    dependencies: ['issue-analysis', 'repository-exploration'],
    workflow: [
      'Reproduce the bug before changing anything. Record the exact command, input, environment, and observed output.',
      'If it does not reproduce, gather evidence about version, configuration, data, platform, and timing before guessing.',
      'Reduce the reproduction to the smallest case that still fails. Remove unrelated setup.',
      'Locate the failure boundary by tracing code paths, logs, and data. State the invariant that is violated.',
      'Explain the root cause in writing: why the code behaves this way and why it was not caught. Distinguish it from downstream symptoms.',
      'Write a failing regression test that fails for the right reason at the unit or integration layer closest to the cause.',
      'Apply the smallest fix that addresses the cause. Do not mix in refactoring or unrelated improvements.',
      'Run the regression test and the surrounding suite. Check behaviour changes in adjacent paths.',
      'Search for the same pattern elsewhere and fix additional instances only if they are the same defect.',
      'If the bug involved data corruption or security exposure, define remediation and monitoring steps.',
      'Document the root cause, fix, and validation in the change report.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Root cause\n## Evidence (reproduction before fix)\n## Fix\n## Regression test\n## Validation\n- command -> result (before -> after)\n## Blast radius / related instances\n## Follow-ups\n```',
    failureHandling: [
      'Cannot reproduce: report the exact environment gaps and request the missing artifact; do not apply a speculative fix.',
      'Root cause is in a third-party dependency: document evidence, pin or work around safely, and open an upstream issue; do not patch vendored code silently.',
      'The fix requires a behaviour change outside bug scope: propose it separately and keep this fix minimal.',
      'The regression test cannot be written at the ideal layer: place it at the closest executable layer and document the gap.',
      'The bug is intermittent or concurrency-related: use `failure-investigation` and provide stress/repeat evidence.',
      'Fixing would require a destructive data migration: require approval and a backup/rollback plan.',
    ],
    qualityGates: [
      'A reproduction exists and fails before the fix.',
      'The root cause is explained with code-level evidence, not correlation.',
      'The regression test fails without the fix and passes with it.',
      'The fix is minimal and does not alter unrelated behaviour.',
      'The full relevant test suite passes with no new skips.',
      'Security and data-integrity implications are explicitly assessed.',
    ],
    guardrails: [
      'Never fix a symptom while leaving the cause in place and claiming success.',
      'Never delete or weaken a test to make the suite green.',
      'Never commit credentials or debugging artifacts.',
      'Do not apply a fix you cannot explain.',
    ],
  },
];
