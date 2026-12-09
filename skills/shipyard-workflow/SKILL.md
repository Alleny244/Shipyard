---
name: shipyard-workflow
description: "Execute an engineering change through the full Shipyard pipeline policy: classify, explore, require, plan, implement, test, repair, review, validate, deliver — with honest failure reporting and approval gates. Use for any non-trivial code change when you want the same enforced process the Shipyard control plane runs, in order, without skipping stages."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: workflow
  tags:
    - "pipeline"
    - "policy"
    - "process"
    - "quality-gate"
    - "orchestration"
    - "honest-failure"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "change request"
    - "repository workspace"
    - "approval decisions"
  outputs:
    - "implemented change"
    - "executed test evidence"
    - "review findings and resolutions"
    - "delivery artifact (branch, commit, or PR)"
  prerequisites:
    - "A repository checkout and a concrete change request (issue, bug report, or feature description)."
    - "Access to the project test commands (or the ability to discover them via repository-exploration)."
    - "The sibling skills available for loading: repository-exploration, requirements-analysis, implementation-planning, bug-fixing or feature-development, test-execution, code-review, security-review, quality-assessment."
  dependencies:
    - "repository-exploration"
    - "requirements-analysis"
    - "implementation-planning"
    - "bug-fixing"
    - "feature-development"
    - "test-execution"
    - "code-review"
    - "security-review"
    - "quality-assessment"
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "edit"
    - "artifacts"
---

# Shipyard Workflow Policy

Reproduce the Shipyard task pipeline as a mandatory, ordered workflow. Individual skills describe *how* to do a stage well; this skill enforces *that* every stage runs, in order, with real evidence — because agents skip stages unless required to.

## When to use this skill

- You are about to implement a bug fix, feature, or refactoring and want the full gated pipeline.
- You caught yourself (or your agent) implementing without a plan, testing without implementing, or delivering without reviewing.
- You want the same guarantees Shipyard gives: nothing is reported as passing unless it ran and passed.
- You are acting as the developer, QE, and reviewer in one session and need the role separation to survive.

## Prerequisites

- A repository checkout and a concrete change request (issue, bug report, or feature description).
- Access to the project test commands (or the ability to discover them via repository-exploration).
- The sibling skills available for loading: repository-exploration, requirements-analysis, implementation-planning, bug-fixing or feature-development, test-execution, code-review, security-review, quality-assessment.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `request` | yes | The bug, feature, or change to make, with acceptance criteria or a reproduction. |
| `workspace` | yes | Checkout at the affected revision. |
| `approvals` | no | Explicit user approval to proceed past the plan gate and the delivery gate. |

## Workflow

1. Run the stages in this exact order. Do not start a stage before the previous one passes its gate. If you cannot complete a stage, stop and report honestly — a skipped stage is a failed task, not a shortcut.
2. Stage 1 — Classify: determine the change type (bug fix, feature, refactor, test, docs) and confidence from the request itself. Route to bug-fixing for defects, feature-development for features.
3. Stage 2 — Explore: load repository-exploration. Identify the project test commands, conventions, and the code paths the change touches, before editing anything.
4. Stage 3 — Requirements: load requirements-analysis. Produce a short, testable brief: expected behaviour, acceptance criteria, non-goals.
5. Stage 4 — Plan: load implementation-planning. Produce a step plan. Each step names the files touched and how it will be verified.
6. GATE — Plan approval: present the plan and wait for explicit user approval before implementing. If the user is not available, stop here; do not proceed on assumed approval.
7. Stage 5 — Implement: load bug-fixing or feature-development and execute the plan steps. Apply the smallest correct change; no unrelated refactoring. If implementation produces no repository changes, fail the task honestly — never claim an empty change as success.
8. Stage 6 — Test: load test-execution and run the project real test command(s). Record the exact commands and counts. Results are pass, product failure, environment error, or policy block — a blocked or skipped command is never a pass.
9. Stage 7 — QE repair: if tests fail as product failures, load the relevant QE skills (regression-analysis, failure-investigation), fix, and re-run. Bound this loop (default: 3 iterations) and report the count.
10. Stage 8 — Review: load code-review AND security-review over the actual diff. Every blocking finding must be fixed and re-tested — acknowledging a finding is not resolving it.
11. Stage 9 — Developer repair loop: while review reports blocking findings, fix them and repeat stages 6–8. Bound this loop (default: 3 iterations). Unresolved blocking findings fail the task.
12. Stage 10 — Validate: load quality-assessment. The final suite must pass and the assessment verdict must be pass or pass-with-conditions. Unmet acceptance criteria, unexecuted checks, or unresolved blocking findings fail the task.
13. GATE — Delivery approval: present the evidence summary and wait for explicit approval before committing, pushing, or opening a PR. Push only with permission; never force-push.
14. Stage 11 — Deliver: commit with a conventional message referencing the request, deliver on a branch or PR, and report the artifact.
15. Report: produce the final report — what was requested, what was done, executed commands with results, review findings and resolutions, residual risks, and what was NOT verified.

## Output contract

Return a stage-by-stage report:

```markdown
## Pipeline result: completed | failed | blocked
| Stage | Status | Evidence |
| --- | --- | --- |
| classify | done | type: bug fix (confidence 0.9) |
| explore | done | test cmd: `npm test` |
| requirements | done | 2 acceptance criteria |
| plan | approved | 3 steps, approved by user |
| implement | done | 2 files changed |
| test | done | `npm test` -> 47 passed, 0 failed |
| qe-repair | not-needed | 0 iterations |
| review | done | 1 finding, fixed, re-tested |
| validate | done | verdict: pass |
| deliver | approved | branch fix-xyz, PR #12 |
## Residual risks / unverified areas
## Follow-ups
```

## Failure handling

- A stage cannot be completed: stop, report the stage and the exact environment gap, and request the missing artifact. Do not silently skip ahead.
- Implementation produces no changes: fail the task with "implementation produced no repository changes"; never report success for an empty diff.
- Tests cannot run (environment error): distinguish environment error from product failure; do not count the task as tested.
- Review findings are not resolvable within the repair budget: fail the task with the open findings listed.
- Approval is unavailable at a gate: leave the task blocked at that gate; never self-approve.
- The change request changes mid-flight: restart from stage 3 with the new requirements; do not patch the old plan incrementally.

## Quality gates

- [ ] Every stage in the table has an explicit status — done, not-needed (with reason), or failed.
- [ ] Every test result cites the exact command and counts; nothing is inferred.
- [ ] Plan and delivery gates show who approved and when, or the task is blocked.
- [ ] Review findings are listed with severity and resolution status.
- [ ] The final report states residual risks and unverified areas.
- [ ] No stage was skipped silently.

## Guardrails

- Never skip a stage because it "looks unnecessary" — mark it not-needed with a reason instead.
- Never self-approve a gate.
- Never report a check as passing without its executed command in this session.
- Never merge implementation and review into one step: review reads the diff after implementation is complete.
- Never deliver on an unapproved or failing change.
- If you are unsure whether a stage applies, run it and report the result — cheap honesty beats expensive assumption.

## Notes

- This skill is the portable encoding of the Shipyard task runner policy (packages/agents). Inside Shipyard the pipeline is enforced by code; outside it, this skill is advisory — the quality gates checklist is how the caller audits compliance.
- Pair it with the sibling skills: this skill says *what order*, they say *how*.
- When running inside an agent with skill commands (e.g. pi), the stages can be forced with /skill: names per stage.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
