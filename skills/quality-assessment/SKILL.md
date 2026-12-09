---
name: quality-assessment
description: "Assess the overall quality and readiness of a change using executed evidence: tests, static analysis, coverage, review findings, risk, and acceptance criteria. Use before delivery or when deciding whether a change is safe to merge."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: quality
  tags:
    - "quality-gate"
    - "release-readiness"
    - "evidence"
    - "risk"
    - "acceptance"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "diff"
    - "acceptance criteria"
    - "validation results"
    - "review findings"
    - "risk context"
  outputs:
    - "quality verdict"
    - "evidence summary"
    - "blocking findings"
    - "residual risk"
    - "merge recommendation"
  prerequisites:
    - "Executed validation results (tests, build, lint, typecheck, security scan)."
    - "Acceptance criteria and the change diff."
    - "Review findings and known risks."
  dependencies:
    - "test-execution"
    - "code-review"
    - "security-review"
    - "regression-analysis"
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "artifacts"
---

# Quality Assessment

Produce a defensible verdict on a change. Quality assessment aggregates real results — not opinions — and states residual risk, unverified areas, and the conditions under which the change should not merge.

## When to use this skill

- A change is ready for review or delivery and needs an objective readiness check.
- You must decide whether failing checks block merge.
- Review findings and test results must be consolidated into one verdict.
- A release candidate needs a quality gate.

## Prerequisites

- Executed validation results (tests, build, lint, typecheck, security scan).
- Acceptance criteria and the change diff.
- Review findings and known risks.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `diff` | yes | The complete change under assessment. |
| `criteria` | yes | Acceptance criteria and non-goals. |
| `evidence` | yes | Executed command results, test counts, static analysis, and review findings. |

## Workflow

1. Verify evidence provenance: every check must have a command, revision, timestamp, and result. Treat unexecuted checks as unknown, never as passed.
2. Check acceptance criteria one by one and cite the evidence that proves each. Mark unmet or partially met criteria explicitly.
3. Review test results: new tests, regression tests, failures, skips, and flaky rate. Confirm high-risk paths have negative tests.
4. Check static analysis: lint, typecheck, build, dependency audit, secret scan, licence scan where available. Record real tool output.
5. Consolidate review findings by severity. Confirm blocking issues are fixed, not merely acknowledged.
6. Assess compatibility and migration risk: API/schema changes, defaults, data migrations, rollback feasibility.
7. Assess security risk: auth boundaries, input validation, secrets, new dependencies, unsafe patterns.
8. Assess operational risk: performance impact, resource use, observability, feature flags, blast radius.
9. Identify unverified areas and state the residual risk in plain language.
10. Assign a verdict: PASS (merge), PASS WITH CONDITIONS (list conditions), or FAIL (blocking issues). Justify it with evidence.
11. Recommend the minimal additional validation needed to raise confidence, if any.

## Output contract

Return:

```json
{
  "verdict": "pass|pass_with_conditions|fail",
  "confidence": 0.85,
  "acceptance": [{"criterion": "AC1", "status": "met|partial|unmet", "evidence": "npm test -> 118 passed"}],
  "checks": [{"name": "unit tests", "command": "npm test", "result": "pass", "revision": "abc123"}],
  "blockingFindings": [{"severity": "high", "title": "...", "source": "reviewer", "status": "open"}],
  "residualRisks": ["..."],
  "conditions": ["..."],
  "recommendation": "merge|fix-then-merge|do-not-merge",
  "unverifiedAreas": ["..."]
}
```

## Failure handling

- Validation was not executed: verdict is FAIL or PASS WITH CONDITIONS at best; list the missing evidence.
- Results are from a different revision: invalidate them and re-run against the change under assessment.
- Review findings disagree: report both and escalate the specific conflict rather than averaging opinions.
- Flaky suite obscures the result: report the rate and require stabilisation or targeted evidence.
- Time or environment constraints prevent full validation: state exactly what is unverified and reduce the scope of the verdict.

## Quality gates

- [ ] Every check has real executed output with a revision.
- [ ] Every acceptance criterion is marked met/partial/unmet with evidence.
- [ ] Blocking findings are explicitly listed with status.
- [ ] Residual risk is stated, not hidden behind a score.
- [ ] The verdict is consistent with the evidence collected.
- [ ] No unverified claim is presented as fact.

## Guardrails

- Do not average away a critical failure.
- Do not approve a change with unaddressed security or data-loss risk.
- Do not treat "reviewed by an AI" as evidence of correctness.
- Do not mark checks as passed based on configuration, assumptions, or previous runs.

## Notes

- Shipyard gates delivery on this verdict: FAIL blocks PR creation, PASS WITH CONDITIONS requires explicit acknowledgement.
- The assessment is stored as an artifact and summarised in the task report.


## Bundled resources

- `scripts/quality-gate.sh` — Runs available quality commands (lint, typecheck, build, tests, audit) and prints a machine-readable summary.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
