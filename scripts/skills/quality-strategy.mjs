const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'test-strategy',
    title: 'Test Strategy',
    description:
      'Design a risk-based test strategy for a change: test levels, coverage targets, environments, data, and exit criteria. Use before writing tests or when deciding what validation is sufficient for a feature, fix, or upgrade.',
    category: 'quality',
    tags: ['testing', 'strategy', 'coverage', 'risk', 'test-plan'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Decide what to test, at which level, and what evidence proves the change is safe. Prevent both under-testing (shipping risk) and over-testing (slow, brittle suites that nobody trusts).',
    whenToUse: [
      'A feature, bug fix, refactor, dependency upgrade, or migration needs a validation plan.',
      'The existing test suite does not indicate whether a change is safe.',
      'You must choose between unit, integration, API, E2E, contract, or performance tests.',
      'CI is slow or flaky and test selection needs to be risk-based.',
    ],
    prerequisites: [
      'Requirements and acceptance criteria.',
      'Repository profile with existing test commands, frameworks, and test topology.',
      'Risk context: blast radius, compatibility constraints, regulated or security-sensitive areas.',
    ],
    inputs: ['change description', 'acceptance criteria', 'repository test topology', 'risk assessment'],
    inputSpecs: [
      { name: 'change', required: true, description: 'What is changing and which components are affected.' },
      { name: 'criteria', required: true, description: 'Acceptance criteria and behaviour contracts to verify.' },
      { name: 'topology', required: false, description: 'Existing test levels, frameworks, fixtures, and runtime constraints.' },
    ],
    outputs: ['test strategy', 'test-level matrix', 'coverage targets', 'environment plan', 'exit criteria'],
    allowedTools: ['read', 'search', 'shell'],
    dependencies: ['requirements-analysis', 'repository-exploration'],
    workflow: [
      'List the behaviours and failure modes that matter for this change. Rank by user impact and likelihood of breaking.',
      'For each behaviour, choose the lowest test level that can observe it: unit for pure logic, integration for boundaries, API/contract for interfaces, E2E only for critical user journeys.',
      'Define the regression surface: existing tests that must run, and tests that should be added because the change touches shared behaviour.',
      'Specify coverage targets by risk: security/data-integrity/concurrency paths require explicit negative tests; cosmetic changes may need only a smoke test.',
      'Design test data and fixtures: factories, seeds, anonymous samples, cleanup, no production data or secrets.',
      'Plan the environment: local process, container, services, network, credentials, timeouts, parallelisation, isolation.',
      'Define negative and edge cases: invalid input, empty values, limits, concurrency, retries, partial failure, permissions, i18n.',
      'Decide how flakiness will be controlled: deterministic clocks, seeded randomness, isolated state, bounded retries with reporting.',
      'Define exit criteria: which suites must pass, coverage minimums, static analysis, and manual checks. State what evidence will be captured.',
      'Define what will not be tested and why. Explicit gaps are safer than silent ones.',
      'Estimate runtime and cost; propose parallelisation or test selection when the matrix is too slow.',
      'Produce the strategy with a traceability table from acceptance criteria to tests.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Scope and risk\n## Test matrix\n| Risk/AC | Level | Test | Environment | Priority |\n## Regression selection\n## Test data and fixtures\n## Environments and services\n## Flakiness controls\n## Exit criteria\n## Explicit gaps\n```',
    failureHandling: [
      'No test framework exists: plan the smallest viable harness (language-native runner first) and treat adoption as a task.',
      'E2E environment is unavailable: rely on integration/contract tests and document the missing coverage; never claim E2E passed.',
      'Requirements are untestable: return to requirements analysis before finalising the strategy.',
      'Suite runtime exceeds the budget: prioritise by risk and define a fast pre-merge subset plus a nightly full run.',
      'Flaky infrastructure is suspected: add isolation and diagnostics before adding more tests.',
    ],
    qualityGates: [
      'Every acceptance criterion maps to at least one planned test or an explicit gap.',
      'The strategy uses the lowest effective test level, not E2E by default.',
      'Negative and boundary cases are included for high-risk behaviour.',
      'Environments, data, and cleanup are specified.',
      'Exit criteria are observable and feasible.',
      'Runtime is acknowledged and bounded.',
    ],
    guardrails: [
      'Do not use production data or real personal data in tests.',
      'Do not specify shared mutable state between tests.',
      'Do not rely on arbitrary sleeps or wall-clock timing.',
      'Do not propose disabling existing failing tests as a strategy.',
    ],
    files: [
      {
        path: 'references/test-matrix.md',
        description: 'How to choose test levels by risk, with examples.',
        content: `# Test level selection

| Level | Use when | Avoid when |
| --- | --- | --- |
| Unit | Pure logic, parsing, formatting, small state machines | Behaviour depends on framework wiring or a database |
| Integration | Repository/database/queue/HTTP client boundaries | The only value is testing framework wiring |
| Contract | Producer/consumer or service boundary | Contract is not versioned or owned |
| API | HTTP handlers, validation, auth, error shapes | The logic is already fully covered by unit tests |
| Component | UI with mocked network or a service with test doubles | You need real cross-service ordering |
| E2E | A few critical user journeys | Wide combinatorial coverage |
| Performance | Latency/throughput budgets, regressions | No baseline or stable environment |
| Security | Injection, authz, secrets, dependency CVEs | One-off manual pen testing only |

## Risk multipliers

Increase test depth for: auth/permissions, payments, data deletion/migration, concurrency,
public API changes, serialisation formats, crypto, and anything previously reverted.

## Minimum evidence per change type

- Bug fix: failing-before regression test + affected suite.
- Feature: acceptance tests + edge/failure tests + regression suite.
- Refactor: behaviour-preservation tests (existing or characterization) + full affected suite.
- Dependency upgrade: clean install + build/typecheck + unit/integration + compatibility matrix.
- Docs: link/example verification and (if applicable) docs build.
`,
      },
    ],
  },

  {
    name: 'test-development',
    title: 'Test Development',
    description:
      'Generate unit, integration, API, and end-to-end tests that are deterministic, isolated, and meaningful. Use when implementing a change, fixing a bug, or filling coverage gaps defined by a test strategy.',
    category: 'quality',
    tags: ['tests', 'unit-test', 'integration-test', 'e2e', 'fixtures'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Write tests that fail for the right reason, assert observable behaviour, and remain trustworthy over time. Tests are production code: they need names, structure, and maintenance.',
    whenToUse: [
      'A new feature or bug fix needs coverage.',
      'A test strategy identified missing levels or edge cases.',
      'Existing tests are flaky, unclear, or assert implementation details.',
      'You need fixtures or test doubles for a boundary.',
    ],
    prerequisites: [
      'Test strategy or acceptance criteria.',
      'Repository test framework and conventions.',
      'A runnable test command and workspace.',
    ],
    inputs: ['test strategy', 'code under test', 'framework and conventions', 'fixtures/factories'],
    inputSpecs: [
      { name: 'strategy', required: true, description: 'Test-level matrix, risks, and acceptance criteria.' },
      { name: 'code', required: true, description: 'Implementation or interface under test.' },
      { name: 'conventions', required: false, description: 'Existing test layout, naming, factories, and assertions style.' },
    ],
    outputs: ['new/updated tests', 'fixtures', 'test execution evidence', 'coverage notes'],
    allowedTools: ['read', 'search', 'write', 'shell'],
    dependencies: ['test-strategy', 'repository-exploration'],
    workflow: [
      'Read the implementation and existing tests. Match the framework, file layout, naming, and assertion style.',
      'Write the smallest test that fails without the change and passes with it. Run it to prove both states when fixing a bug.',
      'Use Arrange–Act–Assert. Name tests by behaviour ("rejects an empty cart") not by method name.',
      'Assert observable outcomes: return values, thrown errors, persisted state, emitted events, HTTP responses. Avoid asserting private calls or internal ordering unless it is the contract.',
      'Cover one happy path, boundaries (empty, max, unicode, null/undefined, numeric limits), and failure modes (timeouts, denied permissions, malformed input).',
      'Replace real external systems with test doubles at the boundary; use real implementations when the boundary itself is under test.',
      'Make tests deterministic: inject clocks and randomness, seed data, isolate state, and avoid sleeps. Use fake timers for async timing.',
      'Create minimal fixtures/factories with sensible defaults; never copy production data or secrets.',
      'Ensure cleanup: temp dirs, database transactions, servers, open handles. Tests must pass in any order and in parallel.',
      'Run the new tests plus the surrounding suite. Confirm no order dependence by running in isolation and with the full suite.',
      'Record coverage impact and any intentional gaps for the quality-assessment skill.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Tests added/updated\n## What each test proves\n## Failure-before/pass-after evidence (for bug fixes)\n## Determinism notes (time, randomness, isolation)\n## Coverage impact\n## Remaining gaps\n```',
    failureHandling: [
      'Test framework is missing or broken: fix the harness first or choose the language-native runner; report the limitation.',
      'The code is untestable due to hidden dependencies: introduce the smallest seam (dependency injection, adapter) without changing behaviour.',
      'A test is inherently flaky: remove timing dependence, isolate state, and add diagnostics; do not paper over with retries.',
      'Snapshot tests would be huge or unstable: assert specific fields and semantics instead.',
      'Coverage tooling unavailable: report tests added and evidence, not an invented percentage.',
      'Tests cannot run in this environment: write them, mark the environment requirement, and do not claim they passed.',
    ],
    qualityGates: [
      'Each test asserts one clear behaviour and has a descriptive name.',
      'No test depends on execution order, real time, or unseeded randomness.',
      'External services are replaced or explicitly required.',
      'Both success and failure paths are covered for high-risk code.',
      'No production data, secrets, or network calls to real third parties.',
      'The new tests pass when run alone and with the full suite.',
      'No existing test was weakened or skipped.',
    ],
    guardrails: [
      'Do not write tests that only assert mocks were called when behaviour can be observed directly.',
      'Do not use arbitrary sleeps.',
      'Do not commit generated snapshots without reviewing them.',
      'Do not leave `test.only` or skipped tests in the suite.',
    ],
  },
];
