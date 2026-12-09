---
name: test-development
description: "Generate unit, integration, API, and end-to-end tests that are deterministic, isolated, and meaningful. Use when implementing a change, fixing a bug, or filling coverage gaps defined by a test strategy."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: quality
  tags:
    - "tests"
    - "unit-test"
    - "integration-test"
    - "e2e"
    - "fixtures"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "test strategy"
    - "code under test"
    - "framework and conventions"
    - "fixtures/factories"
  outputs:
    - "new/updated tests"
    - "fixtures"
    - "test execution evidence"
    - "coverage notes"
  prerequisites:
    - "Test strategy or acceptance criteria."
    - "Repository test framework and conventions."
    - "A runnable test command and workspace."
  dependencies:
    - "test-strategy"
    - "repository-exploration"
  allowedTools:
    - "read"
    - "search"
    - "write"
    - "shell"
---

# Test Development

Write tests that fail for the right reason, assert observable behaviour, and remain trustworthy over time. Tests are production code: they need names, structure, and maintenance.

## When to use this skill

- A new feature or bug fix needs coverage.
- A test strategy identified missing levels or edge cases.
- Existing tests are flaky, unclear, or assert implementation details.
- You need fixtures or test doubles for a boundary.

## Prerequisites

- Test strategy or acceptance criteria.
- Repository test framework and conventions.
- A runnable test command and workspace.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `strategy` | yes | Test-level matrix, risks, and acceptance criteria. |
| `code` | yes | Implementation or interface under test. |
| `conventions` | no | Existing test layout, naming, factories, and assertions style. |

## Workflow

1. Read the implementation and existing tests. Match the framework, file layout, naming, and assertion style.
2. Write the smallest test that fails without the change and passes with it. Run it to prove both states when fixing a bug.
3. Use Arrange–Act–Assert. Name tests by behaviour ("rejects an empty cart") not by method name.
4. Assert observable outcomes: return values, thrown errors, persisted state, emitted events, HTTP responses. Avoid asserting private calls or internal ordering unless it is the contract.
5. Cover one happy path, boundaries (empty, max, unicode, null/undefined, numeric limits), and failure modes (timeouts, denied permissions, malformed input).
6. Replace real external systems with test doubles at the boundary; use real implementations when the boundary itself is under test.
7. Make tests deterministic: inject clocks and randomness, seed data, isolate state, and avoid sleeps. Use fake timers for async timing.
8. Create minimal fixtures/factories with sensible defaults; never copy production data or secrets.
9. Ensure cleanup: temp dirs, database transactions, servers, open handles. Tests must pass in any order and in parallel.
10. Run the new tests plus the surrounding suite. Confirm no order dependence by running in isolation and with the full suite.
11. Record coverage impact and any intentional gaps for the quality-assessment skill.

## Output contract

Return:

```markdown
## Tests added/updated
## What each test proves
## Failure-before/pass-after evidence (for bug fixes)
## Determinism notes (time, randomness, isolation)
## Coverage impact
## Remaining gaps
```

## Failure handling

- Test framework is missing or broken: fix the harness first or choose the language-native runner; report the limitation.
- The code is untestable due to hidden dependencies: introduce the smallest seam (dependency injection, adapter) without changing behaviour.
- A test is inherently flaky: remove timing dependence, isolate state, and add diagnostics; do not paper over with retries.
- Snapshot tests would be huge or unstable: assert specific fields and semantics instead.
- Coverage tooling unavailable: report tests added and evidence, not an invented percentage.
- Tests cannot run in this environment: write them, mark the environment requirement, and do not claim they passed.

## Quality gates

- [ ] Each test asserts one clear behaviour and has a descriptive name.
- [ ] No test depends on execution order, real time, or unseeded randomness.
- [ ] External services are replaced or explicitly required.
- [ ] Both success and failure paths are covered for high-risk code.
- [ ] No production data, secrets, or network calls to real third parties.
- [ ] The new tests pass when run alone and with the full suite.
- [ ] No existing test was weakened or skipped.

## Guardrails

- Do not write tests that only assert mocks were called when behaviour can be observed directly.
- Do not use arbitrary sleeps.
- Do not commit generated snapshots without reviewing them.
- Do not leave `test.only` or skipped tests in the suite.

---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
