---
name: code-review
description: "Independently review a change for correctness, maintainability, tests, compatibility, and unintended behaviour. Use after implementation and before delivery, with a fresh context and the diff as the primary artifact."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: review
  tags:
    - "code-review"
    - "correctness"
    - "maintainability"
    - "diff"
    - "findings"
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
    - "requirements"
    - "test evidence"
    - "repository conventions"
  outputs:
    - "structured findings"
    - "review verdict"
    - "blocking issues list"
    - "test gap recommendations"
  prerequisites:
    - "The complete diff against the base branch."
    - "Acceptance criteria and requirements."
    - "Test results and repository conventions."
    - "Fresh context: do not rely on the author’s summary alone."
  dependencies:
    - "quality-assessment"
    - "regression-analysis"
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "git-diff"
---

# Code Review

Find real defects and risks before a human does. Review should be independent of the author’s reasoning, evidence-based, and prioritised: correctness and security first, style last.

## When to use this skill

- An implementation is complete and needs an independent review.
- A PR or diff must be assessed for merge readiness.
- A refactor needs verification that behaviour is preserved.
- You must decide whether review findings are blocking or optional.

## Prerequisites

- The complete diff against the base branch.
- Acceptance criteria and requirements.
- Test results and repository conventions.
- Fresh context: do not rely on the author’s summary alone.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `diff` | yes | Full diff including context, not just changed lines. |
| `requirements` | yes | Acceptance criteria and non-goals used to judge correctness. |
| `evidence` | no | Test/lint/typecheck output and known risks. |

## Workflow

1. Understand intent from the requirements and diff, then read the surrounding code, not only the changed hunks.
2. Check correctness first: logic errors, off-by-one, null/empty handling, error paths, resource cleanup, concurrency, and data consistency.
3. Check the change actually satisfies each acceptance criterion. Identify behaviour that changed unintentionally.
4. Check tests: do they fail without the change, assert behaviour, cover boundaries and failures, and avoid flakiness? Flag missing regression coverage.
5. Check compatibility: public APIs, schemas, defaults, error messages, config keys, migrations, and downstream consumers.
6. Check maintainability: naming, cohesion, duplication, dead code, complexity, and consistency with repository conventions.
7. Check security-sensitive surfaces: input validation, authz, secrets, injection, unsafe deserialisation, and logging of sensitive data.
8. Check performance where relevant: algorithmic complexity, N+1 queries, unbounded growth, blocking calls in hot paths.
9. Search for the same pattern elsewhere; a fix applied in one place may be needed in siblings.
10. Verify claims in the description against the diff and test evidence. Do not accept "tests pass" without seeing results.
11. Write findings with severity (critical/high/medium/low), exact file:line, evidence, and a concrete suggestion. Avoid personal style preferences and unactionable nitpicks.
12. Give a verdict: APPROVE, APPROVE WITH COMMENTS, or REQUEST CHANGES, based on blocking findings only.

## Output contract

Return JSON followed by a short prose summary:

```json
{
  "verdict": "approve|approve_with_comments|request_changes",
  "summary": "...",
  "findings": [
    {
      "severity": "high",
      "category": "correctness|tests|security|compatibility|maintainability|performance",
      "file": "src/cart.ts",
      "line": 42,
      "title": "Empty cart division by zero",
      "detail": "total / items.length throws when items is empty; the original guard was removed.",
      "suggestion": "Restore the guard or return 0 for an empty cart, and add a regression test."
    }
  ],
  "testGaps": ["..."],
  "blockingCount": 1
}
```

## Failure handling

- Diff is too large to review reliably: review the highest-risk files first, state what was not reviewed, and request a split.
- Requirements are missing: review against observable behaviour and flag the missing criteria as a risk.
- Tests were not run or results are unavailable: do not approve; list the missing evidence.
- The change is correct but unreviewable (generated code): verify the generator/inputs and mark generated files as such.
- Reviewer and author disagree: restate the observable risk, cite evidence, and escalate to the human reviewer rather than looping.

## Quality gates

- [ ] Every finding names a file (and line when possible) and an actionable fix.
- [ ] Correctness and security findings are separated from style preferences.
- [ ] Acceptance criteria coverage is explicitly assessed.
- [ ] Test evidence is verified, not assumed.
- [ ] The verdict follows from the blocking findings.
- [ ] No fabricated line numbers or files.

## Guardrails

- Do not rewrite the implementation during review unless explicitly asked; report findings.
- Do not approve based on the author’s summary alone.
- Do not flag formatting that the formatter owns.
- Do not disclose secrets or sensitive data in review comments.

## Notes

- Shipyard gives the reviewer a fresh context containing the diff, requirements, and test evidence — never the developer’s internal chain of thought.
- Blocking findings are sent back to the developer agent with a bounded retry budget.


## Bundled resources

- `references/review-checklist.md` — Review checklist ordered by risk, used to avoid style-first reviews.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
