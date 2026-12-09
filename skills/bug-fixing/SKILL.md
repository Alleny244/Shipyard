---
name: bug-fixing
description: "Investigate and fix bugs by reproducing first, finding the root cause, adding a regression test, and applying the smallest correct fix. Use for defects, crashes, incorrect behaviour, and regressions."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: development
  tags:
    - "bug"
    - "fix"
    - "root-cause"
    - "regression-test"
    - "debugging"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "bug report"
    - "reproduction steps"
    - "expected vs actual behaviour"
    - "workspace"
  outputs:
    - "root cause explanation"
    - "regression test"
    - "minimal fix"
    - "validation evidence"
  prerequisites:
    - "Issue analysis with reproduction steps, or enough information to construct them."
    - "Repository profile and the canonical test command."
    - "A workspace where the bug can be reproduced."
  dependencies:
    - "issue-analysis"
    - "repository-exploration"
  allowedTools:
    - "read"
    - "search"
    - "write"
    - "shell"
    - "git"
---

# Bug Fixing

Replace symptom patching with evidence-driven repair: reproduce, isolate, explain, fix at the root, and lock the behaviour with a regression test.

## When to use this skill

- A reported defect has a clear failure mode or error.
- A previously working behaviour regressed.
- A crash, incorrect result, or data corruption needs root-cause analysis.
- A CI failure points to a real code defect; use ci-investigation first for infrastructure causes.

## Prerequisites

- Issue analysis with reproduction steps, or enough information to construct them.
- Repository profile and the canonical test command.
- A workspace where the bug can be reproduced.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `report` | yes | Bug description with expected/actual behaviour and environment. |
| `workspace` | yes | Checkout at the affected revision. |
| `logs` | no | Stack traces, CI logs, or trace IDs. |

## Workflow

1. Reproduce the bug before changing anything. Record the exact command, input, environment, and observed output.
2. If it does not reproduce, gather evidence about version, configuration, data, platform, and timing before guessing.
3. Reduce the reproduction to the smallest case that still fails. Remove unrelated setup.
4. Locate the failure boundary by tracing code paths, logs, and data. State the invariant that is violated.
5. Explain the root cause in writing: why the code behaves this way and why it was not caught. Distinguish it from downstream symptoms.
6. Write a failing regression test that fails for the right reason at the unit or integration layer closest to the cause.
7. Apply the smallest fix that addresses the cause. Do not mix in refactoring or unrelated improvements.
8. Run the regression test and the surrounding suite. Check behaviour changes in adjacent paths.
9. Search for the same pattern elsewhere and fix additional instances only if they are the same defect.
10. If the bug involved data corruption or security exposure, define remediation and monitoring steps.
11. Document the root cause, fix, and validation in the change report.

## Output contract

Return:

```markdown
## Root cause
## Evidence (reproduction before fix)
## Fix
## Regression test
## Validation
- command -> result (before -> after)
## Blast radius / related instances
## Follow-ups
```

## Failure handling

- Cannot reproduce: report the exact environment gaps and request the missing artifact; do not apply a speculative fix.
- Root cause is in a third-party dependency: document evidence, pin or work around safely, and open an upstream issue; do not patch vendored code silently.
- The fix requires a behaviour change outside bug scope: propose it separately and keep this fix minimal.
- The regression test cannot be written at the ideal layer: place it at the closest executable layer and document the gap.
- The bug is intermittent or concurrency-related: use `failure-investigation` and provide stress/repeat evidence.
- Fixing would require a destructive data migration: require approval and a backup/rollback plan.

## Quality gates

- [ ] A reproduction exists and fails before the fix.
- [ ] The root cause is explained with code-level evidence, not correlation.
- [ ] The regression test fails without the fix and passes with it.
- [ ] The fix is minimal and does not alter unrelated behaviour.
- [ ] The full relevant test suite passes with no new skips.
- [ ] Security and data-integrity implications are explicitly assessed.

## Guardrails

- Never fix a symptom while leaving the cause in place and claiming success.
- Never delete or weaken a test to make the suite green.
- Never commit credentials or debugging artifacts.
- Do not apply a fix you cannot explain.

---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
