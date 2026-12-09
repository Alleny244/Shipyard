---
name: code-refactoring
description: "Refactor existing code safely while preserving observable behaviour, using characterization tests, small reversible steps, and continuous validation. Use for restructuring, simplification, deduplication, and technical-debt reduction."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: development
  tags:
    - "refactor"
    - "technical-debt"
    - "behaviour-preservation"
    - "cleanup"
    - "maintainability"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "refactoring goal"
    - "target files/modules"
    - "existing tests"
    - "behaviour contract"
  outputs:
    - "refactored code"
    - "characterization/regression tests"
    - "behaviour-preservation evidence"
    - "complexity metrics"
  prerequisites:
    - "A working test suite, or time to add characterization tests first."
    - "Repository profile and conventions."
    - "A clear statement of the behaviour contract to preserve."
  dependencies:
    - "repository-exploration"
    - "test-strategy"
  allowedTools:
    - "read"
    - "search"
    - "write"
    - "shell"
    - "git"
---

# Code Refactoring

Improve structure without changing behaviour. Refactoring is only complete when existing behaviour is proven unchanged by tests and the improvement is measurable.

## When to use this skill

- Restructuring modules, extracting abstractions, renaming, or removing duplication.
- Reducing technical debt or complexity before a feature.
- Preparing code for a migration while keeping the public contract stable.
- A reviewer requested maintainability improvements with no behaviour change.

## Prerequisites

- A working test suite, or time to add characterization tests first.
- Repository profile and conventions.
- A clear statement of the behaviour contract to preserve.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `goal` | yes | Specific structural outcome, e.g. "extract HTTP client from handlers". |
| `targets` | yes | Files or modules in scope, and explicit out-of-scope areas. |
| `contract` | yes | Observable behaviour that must not change: public APIs, errors, side effects. |

## Workflow

1. Define the behaviour contract: public APIs, inputs/outputs, error types, side effects, ordering, performance expectations.
2. Establish a baseline: run the relevant suites and record results. Add characterization tests where contract coverage is missing.
3. Choose a concrete refactoring pattern (extract function/module, move, rename, inline, parameter object, polymorphism) and write it in the plan.
4. Refactor in small, reversible steps. Each step should compile and keep tests green.
5. Use automated refactoring tools or mechanical edits where possible; never mix logic changes with moves.
6. After each step run the fastest relevant tests; run the full affected suite before the next major step.
7. Remove dead code only after proving it is unreachable (reference search, entry points, dynamic usage).
8. Document deliberate public API changes and provide a deprecation path if any are unavoidable.
9. Measure the improvement: duplication, complexity, coupling, test runtime, or readability heuristics. State before/after.
10. Review the final diff for accidental behaviour changes, formatting noise, and leftover scaffolding.

## Output contract

Return:

```markdown
## Refactoring goal
## Behaviour contract
## Baseline (tests and metrics)
## Steps taken (each with validation)
## Result (metrics before -> after)
## Public API changes (none, or migration path)
## Validation evidence
## Out-of-scope follow-ups
```

## Failure handling

- No tests cover the behaviour: add characterization tests before refactoring; if impossible, stop and report the risk.
- Tests are flaky: fix or quarantine the flake with evidence before relying on the suite.
- A refactoring step causes behaviour change: revert that step and re-plan rather than adjusting expectations.
- The public API must change: treat it as a feature/breaking change with deprecation, versioning, and approval, not a pure refactor.
- Scope explodes: stop at a stable point, leave the tree green, and split the remainder into follow-ups.

## Quality gates

- [ ] Behaviour-preservation tests pass before and after.
- [ ] No public contract changed without an explicit migration path.
- [ ] No unrelated feature work in the diff.
- [ ] Each commit or step leaves the tree buildable and testable.
- [ ] Measured improvement is stated, not just asserted.
- [ ] Dead code removal is backed by reference analysis.

## Guardrails

- Never combine large refactors with behaviour changes in one change set.
- Never rename or move files without updating imports, docs, and build config.
- Never remove error handling or tests in the name of simplification.
- Keep the default branch green: no long-lived incomplete refactor.

## Bundled resources

- `references/refactoring-patterns.md` — Common safe refactoring moves and the evidence each requires.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
