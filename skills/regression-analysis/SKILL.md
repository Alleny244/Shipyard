---
name: regression-analysis
description: "Identify possible regressions introduced by a change: select affected tests, compare behaviour against the base revision, and recommend regression coverage. Use after implementation, during review, and for bug fixes and refactors."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: quality
  tags:
    - "regression"
    - "test-selection"
    - "bisect"
    - "compatibility"
    - "impact-analysis"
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
    - "base revision"
    - "test topology"
    - "dependency graph"
  outputs:
    - "impact map"
    - "selected regression tests"
    - "behaviour comparison evidence"
    - "regression gaps"
  prerequisites:
    - "The change diff and base revision."
    - "Repository profile and dependency graph."
    - "Working test commands and (ideally) CI history."
  dependencies:
    - "repository-exploration"
    - "test-execution"
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "git-history"
---

# Regression Analysis

Answer "what else could this break?" with evidence. Regression analysis connects a diff to behaviour, consumers, and tests so that review and validation focus on real risk rather than the whole suite.

## When to use this skill

- A change modifies shared code, public APIs, configuration, or data formats.
- A bug fix or refactor must prove unchanged behaviour.
- You need a focused regression suite for a PR or release.
- A failure appeared after a merge and the culprit must be found.

## Prerequisites

- The change diff and base revision.
- Repository profile and dependency graph.
- Working test commands and (ideally) CI history.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `diff` | yes | Change under analysis, including commit range. |
| `base` | yes | Base branch/revision used for comparison or bisect. |
| `scope` | no | Known consumers, features, or compatibility matrix to check. |

## Workflow

1. Read the diff and list changed symbols, public interfaces, data shapes, config keys, and dependencies.
2. Map changed code to callers and consumers using search and the dependency graph. Include cross-package and cross-repository consumers where known.
3. Identify behaviour contracts at risk: API responses, error semantics, ordering, defaults, serialisation, database schema, CLI flags, performance budgets.
4. Select regression tests by impact: tests covering changed symbols, their callers, and boundary contracts. Prefer targeted selection over "run everything", but include the full affected suite.
5. Run the selected suites on the change and, where feasible, on the base revision to compare outcomes.
6. Inspect diffs in snapshots, generated outputs, and fixtures. Confirm every changed expectation is intentional.
7. Check for silent compatibility breaks: removed/renamed exports, changed defaults, widened/narrowed types, altered error messages used by clients.
8. If a regression is reported, use `git bisect` across the commit range and confirm the culprit with a targeted test.
9. Identify missing regression coverage and specify the tests to add. A bug fix without a regression test is incomplete.
10. Produce the impact map with evidence and a recommended validation set for CI.

## Output contract

Return:

```markdown
## Change summary
## Impact map
| Changed symbol/file | Consumers | Risk | Regression test |
## Behaviour comparison (base vs change)
## Compatibility findings
## Regression gaps and recommended tests
## Recommended validation set
```

## Failure handling

- Base revision cannot be built: use the closest green revision and document the difference.
- No tests cover the changed area: mark it as a high-risk gap and recommend characterization tests before merge.
- Bisect is blocked by unbuildable commits: skip and record them; bisect the buildable subset.
- Change spans multiple repositories: list untested consumers explicitly and request integrated validation.
- Snapshots changed broadly: review each diff; if the change is unintended, treat it as a regression rather than updating snapshots.

## Quality gates

- [ ] The impact map is based on actual references, not guesses.
- [ ] Behaviour comparison includes at least one evidence source (test, snapshot, manual command).
- [ ] Every changed expectation is classified as intentional or suspicious.
- [ ] Public compatibility changes are explicitly listed.
- [ ] Recommended regression tests map to identified risks.
- [ ] No regression is declared fixed without a passing targeted test.

## Guardrails

- Do not update snapshots simply to make tests pass.
- Do not claim "no regressions" without running the affected suites.
- Do not ignore consumers outside the repository when the contract is shared.
- Respect `.gitignore` and avoid modifying unrelated files during bisect.

---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
