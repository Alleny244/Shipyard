---
name: test-strategy
description: "Design a risk-based test strategy for a change: test levels, coverage targets, environments, data, and exit criteria. Use before writing tests or when deciding what validation is sufficient for a feature, fix, or upgrade."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: quality
  tags:
    - "testing"
    - "strategy"
    - "coverage"
    - "risk"
    - "test-plan"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "change description"
    - "acceptance criteria"
    - "repository test topology"
    - "risk assessment"
  outputs:
    - "test strategy"
    - "test-level matrix"
    - "coverage targets"
    - "environment plan"
    - "exit criteria"
  prerequisites:
    - "Requirements and acceptance criteria."
    - "Repository profile with existing test commands, frameworks, and test topology."
    - "Risk context: blast radius, compatibility constraints, regulated or security-sensitive areas."
  dependencies:
    - "requirements-analysis"
    - "repository-exploration"
  allowedTools:
    - "read"
    - "search"
    - "shell"
---

# Test Strategy

Decide what to test, at which level, and what evidence proves the change is safe. Prevent both under-testing (shipping risk) and over-testing (slow, brittle suites that nobody trusts).

## When to use this skill

- A feature, bug fix, refactor, dependency upgrade, or migration needs a validation plan.
- The existing test suite does not indicate whether a change is safe.
- You must choose between unit, integration, API, E2E, contract, or performance tests.
- CI is slow or flaky and test selection needs to be risk-based.

## Prerequisites

- Requirements and acceptance criteria.
- Repository profile with existing test commands, frameworks, and test topology.
- Risk context: blast radius, compatibility constraints, regulated or security-sensitive areas.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `change` | yes | What is changing and which components are affected. |
| `criteria` | yes | Acceptance criteria and behaviour contracts to verify. |
| `topology` | no | Existing test levels, frameworks, fixtures, and runtime constraints. |

## Workflow

1. List the behaviours and failure modes that matter for this change. Rank by user impact and likelihood of breaking.
2. For each behaviour, choose the lowest test level that can observe it: unit for pure logic, integration for boundaries, API/contract for interfaces, E2E only for critical user journeys.
3. Define the regression surface: existing tests that must run, and tests that should be added because the change touches shared behaviour.
4. Specify coverage targets by risk: security/data-integrity/concurrency paths require explicit negative tests; cosmetic changes may need only a smoke test.
5. Design test data and fixtures: factories, seeds, anonymous samples, cleanup, no production data or secrets.
6. Plan the environment: local process, container, services, network, credentials, timeouts, parallelisation, isolation.
7. Define negative and edge cases: invalid input, empty values, limits, concurrency, retries, partial failure, permissions, i18n.
8. Decide how flakiness will be controlled: deterministic clocks, seeded randomness, isolated state, bounded retries with reporting.
9. Define exit criteria: which suites must pass, coverage minimums, static analysis, and manual checks. State what evidence will be captured.
10. Define what will not be tested and why. Explicit gaps are safer than silent ones.
11. Estimate runtime and cost; propose parallelisation or test selection when the matrix is too slow.
12. Produce the strategy with a traceability table from acceptance criteria to tests.

## Output contract

Return:

```markdown
## Scope and risk
## Test matrix
| Risk/AC | Level | Test | Environment | Priority |
## Regression selection
## Test data and fixtures
## Environments and services
## Flakiness controls
## Exit criteria
## Explicit gaps
```

## Failure handling

- No test framework exists: plan the smallest viable harness (language-native runner first) and treat adoption as a task.
- E2E environment is unavailable: rely on integration/contract tests and document the missing coverage; never claim E2E passed.
- Requirements are untestable: return to requirements analysis before finalising the strategy.
- Suite runtime exceeds the budget: prioritise by risk and define a fast pre-merge subset plus a nightly full run.
- Flaky infrastructure is suspected: add isolation and diagnostics before adding more tests.

## Quality gates

- [ ] Every acceptance criterion maps to at least one planned test or an explicit gap.
- [ ] The strategy uses the lowest effective test level, not E2E by default.
- [ ] Negative and boundary cases are included for high-risk behaviour.
- [ ] Environments, data, and cleanup are specified.
- [ ] Exit criteria are observable and feasible.
- [ ] Runtime is acknowledged and bounded.

## Guardrails

- Do not use production data or real personal data in tests.
- Do not specify shared mutable state between tests.
- Do not rely on arbitrary sleeps or wall-clock timing.
- Do not propose disabling existing failing tests as a strategy.

## Bundled resources

- `references/test-matrix.md` — How to choose test levels by risk, with examples.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
