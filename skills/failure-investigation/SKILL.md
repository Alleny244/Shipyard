---
name: failure-investigation
description: "Diagnose failing and flaky tests: classify the failure, reproduce it, isolate the cause, and produce an evidence-backed handoff. Use when a test or build fails intermittently, in CI only, or for unclear reasons."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: quality
  tags:
    - "debugging"
    - "flaky-tests"
    - "triage"
    - "root-cause"
    - "diagnostics"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "failure logs"
    - "test command"
    - "revision"
    - "environment details"
  outputs:
    - "failure classification"
    - "minimal reproduction"
    - "root cause hypothesis with evidence"
    - "recommended owner/action"
  prerequisites:
    - "Failure output, logs, and the command that produced them."
    - "The revision and environment where it failed."
    - "A workspace able to run the failing test in isolation."
  dependencies:
    - "test-execution"
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "git-history"
    - "artifacts"
---

# Failure Investigation

Turn a raw failure into a classified, reproducible diagnosis. Prevent wasted developer cycles caused by misdiagnosing environment issues as code defects (or vice versa).

## When to use this skill

- A test fails intermittently or only in CI.
- A failure message is ambiguous or points at the wrong layer.
- A previously passing suite now fails and the cause is unclear.
- A test times out, leaks state, or depends on ordering.

## Prerequisites

- Failure output, logs, and the command that produced them.
- The revision and environment where it failed.
- A workspace able to run the failing test in isolation.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `failure` | yes | Exact command, output, exit code, and CI/local context. |
| `workspace` | yes | Checkout at the failing revision, plus the base revision if available. |
| `history` | no | Recent commits, related flakes, and prior fixes. |

## Workflow

1. Capture the exact failure: command, revision, environment, exit code, full error, and which step failed first.
2. Classify the failure before investigating: deterministic implementation failure, specification/assertion mismatch, environment/infrastructure, dependency/network, configuration, or flake.
3. Reproduce locally with the same revision and command. If it does not reproduce, compare environment, versions, caches, parallelism, and data.
4. Run the failing test in isolation, then with its file, then with the full suite, to detect order dependence and shared state.
5. For suspected flakes, repeat the test with a fixed seed N times and record the pass/fail rate. Vary concurrency and timing to expose races.
6. Minimise the reproduction: remove unrelated setup, narrow the input, and instrument only what is needed.
7. Form a specific root-cause hypothesis and test it. Distinguish cause from correlation; cite file:line or log evidence.
8. Check whether the failure predates the change by running the base revision or inspecting CI history.
9. Identify the owning layer (code under test, test itself, harness, infrastructure, dependency) and the correct next action.
10. If a code fix is needed, hand off to bug-fixing with the reproduction and hypothesis. If infrastructure, hand off to environment-provisioning or CI investigation.
11. Record the diagnosis, evidence, and confidence. Never mark a flaky test as fixed without evidence.

## Output contract

Return:

```json
{
  "failure": "test name / command",
  "classification": "implementation|assertion|environment|dependency|configuration|flake",
  "confidence": 0.7,
  "deterministic": false,
  "reproduction": {"command": "...", "rate": "3/20 failures", "seed": "..."},
  "firstFailingStep": "...",
  "rootCauseHypothesis": "...",
  "evidence": [{"source": "file:line|log", "detail": "..."}],
  "owner": "code|test|infra|dependency",
  "recommendedAction": "...",
  "handoff": "bug-fixing|environment-provisioning|ci-investigation|test-development"
}
```

## Failure handling

- Failure cannot be reproduced locally: report environment differences and request the exact CI image, logs, and seed.
- Logs are insufficient: add targeted instrumentation on a scratch branch, then remove it before handoff.
- Flake rate is too low to diagnose: run a bounded stress loop, record the rate, and hand off with the reproduction command rather than guessing.
- The failure is in a third-party dependency: capture version and upstream issue link; propose a pin or workaround.
- CI and local disagree consistently: treat the CI environment as the source of truth and reproduce it with the same image and flags.

## Quality gates

- [ ] The failure is reproduced or the inability to reproduce is documented with evidence.
- [ ] Classification is justified by evidence, not by the error text alone.
- [ ] Order dependence and parallelism have been checked.
- [ ] A flake has a measured rate and a stress reproduction command.
- [ ] The root-cause hypothesis is falsifiable and specific.
- [ ] The handoff names the next skill and the exact artifact to use.

## Guardrails

- Do not retry until green and declare success.
- Do not delete, skip, or quarantine a test without explicit approval and a tracking issue.
- Do not modify production code just to make a test pass without understanding the cause.
- Do not add permanent debug logging or credentials.

## Notes

- Use `scripts/reproduce-failure.sh` to repeat a command and measure flakiness before investigating further.
- Shipyard persists this diagnosis and can route it to the developer or CI agent automatically.


## Bundled resources

- `scripts/reproduce-failure.sh` — Runs a command repeatedly, reports pass/fail rate, and captures failing logs for flake investigation.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
