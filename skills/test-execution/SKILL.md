---
name: test-execution
description: "Execute test suites and interpret results with real evidence: detect the canonical command, run it in an isolated environment, capture logs and artifacts, and distinguish implementation failures from environment failures. Use whenever validation must be proven, not assumed."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: quality
  tags:
    - "test-execution"
    - "validation"
    - "ci"
    - "logs"
    - "artifacts"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "test command"
    - "workspace"
    - "environment requirements"
    - "expected outcomes"
  outputs:
    - "execution evidence"
    - "pass/fail summary"
    - "parsed counts"
    - "failure classification"
    - "artifacts"
  prerequisites:
    - "Repository profile with the canonical test command."
    - "An isolated workspace with dependencies installed."
    - "Environment requirements: services, credentials, fixtures, timeouts."
  dependencies:
    - "test-strategy"
    - "environment-provisioning"
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "artifacts"
---

# Test Execution

Produce trustworthy validation evidence. A test that was not executed cannot be reported as passing; an environment failure cannot be reported as a code failure. This skill enforces that distinction.

## When to use this skill

- A change needs validation before review or delivery.
- A test suite or build must be run and its output interpreted.
- CI and local results disagree.
- You must decide whether a failure is caused by code, environment, or flakiness.

## Prerequisites

- Repository profile with the canonical test command.
- An isolated workspace with dependencies installed.
- Environment requirements: services, credentials, fixtures, timeouts.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `command` | yes | Canonical test command, with suite/filter arguments when relevant. |
| `workspace` | yes | Isolated checkout at the revision under test. |
| `environment` | no | Required services, env vars (names only), timeouts, and setup steps. |

## Workflow

1. Resolve the test command from the repository (declared script, CI config, or documented command). Prefer the project’s command over a generic guess.
2. Verify the environment before running: dependencies installed, services healthy, required env var names present (never print values), disk and timeouts adequate.
3. Capture the baseline state: revision/commit, branch, dirty files, tool versions, and command exactly as run.
4. Run the suite with a bounded timeout and capture stdout, stderr, exit code, duration, and generated reports (JUnit, coverage, screenshots, traces).
5. Parse pass/fail/skip counts where the runner supports it. If parsing is impossible, report raw results — never invent counts.
6. On failure, extract the first meaningful error and stack trace, the failing test name, and the reproduction command for that test.
7. Classify each failure: implementation defect, assertion/spec mismatch, environment/infrastructure, dependency/network, configuration, or flake.
8. Re-run the failing tests in isolation to rule out order dependence. For suspected flakes, repeat with a fixed seed and report the pass rate.
9. Separate pre-existing failures from new ones by checking the baseline revision when feasible.
10. Store logs and artifacts with paths the reviewer can inspect, redacting secrets.
11. Report the final result with evidence: command, environment, exit code, counts, failure classification, and artifact locations.
12. If the suite cannot run, report it as blocked with the exact prerequisite missing. Never convert "not run" into "passed".

## Output contract

Return:

```json
{
  "command": "npm test",
  "revision": "abc123",
  "startedAt": "ISO",
  "durationMs": 42000,
  "exitCode": 1,
  "counts": {"passed": 118, "failed": 2, "skipped": 1, "total": 121},
  "result": "failed",
  "failures": [{"test": "cart rejects empty", "classification": "implementation", "error": "...", "repro": "npm test -- cart.spec.ts"}],
  "environmentFailures": [],
  "artifacts": [{"name": "junit.xml", "path": ".shipyard/artifacts/task/junit.xml"}],
  "notes": "..."
}
```

## Failure handling

- Command not found: check the package manager and install state; fall back to the framework’s direct runner only if documented.
- Missing services/credentials: report a blocked environment, not a failing test. Provide the exact prerequisite.
- Timeout: capture partial output, identify the hanging test, rerun that test alone with a longer timeout.
- Runner crashes before listing tests: treat as environment/build failure until proven otherwise.
- Flaky result: repeat with fixed seeds, report the rate, and hand off to failure-investigation.
- Disk/network unavailable: capture the error, clean partial artifacts, and report the limitation.

## Quality gates

- [ ] The command, revision, and environment are recorded exactly.
- [ ] Exit code and raw output are preserved as evidence.
- [ ] Pass/fail counts come from runner output or are explicitly unavailable.
- [ ] Every failure is classified with evidence, not guessed.
- [ ] New failures are distinguished from pre-existing ones.
- [ ] Artifacts and logs are stored and redacted.
- [ ] No suite is reported green without a successful execution.

## Guardrails

- Never fabricate test results, counts, or coverage.
- Never disable, skip, or weaken tests to obtain a green run.
- Do not print secret environment values.
- Do not run destructive commands or interact with production systems.
- Do not install arbitrary packages from untrusted sources to make a test run.

## Notes

- Shipyard records the parsed result as a validation artifact and blocks delivery when required suites did not run or failed.
- Use `environment-provisioning` when the suite needs services or containers.


## Bundled resources

- `scripts/run-tests.sh` — Detects the project test runner, runs it with logging and timeout, and preserves the exit code.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
