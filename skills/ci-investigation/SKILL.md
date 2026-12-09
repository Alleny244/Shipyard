---
name: ci-investigation
description: "Investigate CI pipeline failures: locate the first failing job, retrieve logs, classify infrastructure versus code causes, reproduce locally, and recommend or implement a fix. Use when a build, test, or deployment pipeline fails."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: delivery
  tags:
    - "ci"
    - "pipeline"
    - "github-actions"
    - "gitlab-ci"
    - "build-failure"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "pipeline run URL or ID"
    - "failing job logs"
    - "commit/ref"
    - "CI configuration"
  outputs:
    - "failure classification"
    - "first failing step"
    - "root cause"
    - "fix or rerun recommendation"
    - "verification evidence"
  prerequisites:
    - "Access to CI logs and run metadata (read-only credentials)."
    - "The failing commit/ref and the base branch."
    - "A local workspace capable of running the failing command."
  dependencies:
    - "test-execution"
    - "failure-investigation"
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "ci-api"
---

# CI Investigation

Resolve pipeline failures without guesswork. CI failures are frequently environmental, cache-related, or ordering-related; this skill separates those from real regressions and produces a verified fix or a precise escalation.

## When to use this skill

- A CI/CD pipeline fails and the cause is not obvious from the summary.
- A job fails only in CI and not locally (or vice versa).
- A flaky job blocks merges.
- A deployment step fails and must be distinguished from a test failure.

## Prerequisites

- Access to CI logs and run metadata (read-only credentials).
- The failing commit/ref and the base branch.
- A local workspace capable of running the failing command.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `run` | yes | CI run/job identifier or URL, including the failing job name. |
| `ref` | yes | Commit SHA and branch/merge request under test. |
| `config` | no | CI workflow file and environment variables (names only). |

## Workflow

1. Fetch the pipeline/run metadata: status per job, duration, runner image, and the first job that failed (not every downstream cancellation).
2. Read the failing job log from the beginning of the failing step, not just the tail. Capture the first meaningful error.
3. Compare CI configuration with the local environment: runtime version, OS, env vars (names), services, cache, parallelism, and working directory.
4. Classify the cause: code regression, test instability, dependency/registry, cache contamination, configuration, resource exhaustion, infrastructure/runner, or permissions.
5. Reproduce the failing command locally with the same runtime and environment. If it does not reproduce, reproduce the CI environment (container image, env, flags).
6. Check whether the failure is pre-existing on the base branch or introduced by this commit; use CI history or run the base revision.
7. Identify the smallest fix: code change, dependency pin, cache key change, CI config correction, flake stabilisation, or rerun if infrastructure.
8. Apply the fix in the repository (or request a rerun with evidence for infrastructure causes). Never mask a failure by weakening checks.
9. Push/re-run and verify the pipeline reaches the expected state. Capture the new run evidence.
10. Document the root cause, fix, and how to prevent recurrence (e.g., cache key, version pin, health check).

## Output contract

Return:

```json
{
  "run": "...",
  "firstFailingJob": "...",
  "firstFailingStep": "...",
  "classification": "code|test-flake|dependency|configuration|cache|resource|infrastructure|permissions",
  "rootCause": "...",
  "evidence": [{"source": "log|file|command", "detail": "..."}],
  "fix": {"type": "code|ci-config|dependency|rerun|infra", "description": "..."},
  "verification": {"command": "...", "result": "..."},
  "prevention": "..."
}
```

## Failure handling

- CI logs are inaccessible: request the specific log artifact or permission; do not guess from the job name.
- Infrastructure failure (runner offline, registry outage): report with evidence and retry according to policy; do not change code.
- Flaky job: measure the failure rate, stabilise or quarantine with approval, and open a tracking task.
- Local reproduction impossible: run the CI image locally with the same env; if still impossible, report the environment gap.
- Fix requires secrets or elevated permissions: stop and escalate; never exfiltrate credentials or disable security checks.
- Multiple simultaneous failures: fix the earliest root cause first; downstream jobs often recover automatically.

## Quality gates

- [ ] The first failing job and step are identified, not downstream cancellations.
- [ ] The failure is classified with evidence from logs/environment.
- [ ] A local or CI-image reproduction exists, or the inability is documented.
- [ ] The fix addresses the cause and does not weaken checks.
- [ ] A new pipeline run verifies the fix.
- [ ] Prevention measures are recorded.

## Guardrails

- Do not retry blindly more than the configured limit.
- Do not disable tests, linting, security scans, or required checks to make CI green.
- Do not print secrets from logs; redact them.
- Do not modify production or deployment credentials.

## Notes

- Shipyard’s CI agent uses the host adapter (GitHub Actions / GitLab pipelines) to fetch runs and logs; `scripts/fetch-ci-failure.sh` does the same with `gh` or `glab`.
- Infrastructure failures are reported as environment failures and never counted as code validation.


## Bundled resources

- `scripts/fetch-ci-failure.sh` — Fetches recent failing runs and logs via the GitHub or GitLab CLI (read-only).


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
