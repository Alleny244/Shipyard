# Test level selection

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
