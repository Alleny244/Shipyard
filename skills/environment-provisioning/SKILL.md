---
name: environment-provisioning
description: "Provision isolated test environments using local processes, containers, or virtual machines, with dependencies, services, seed data, health checks, and cleanup. Use when tests need databases, caches, browsers, or service dependencies."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: quality
  tags:
    - "environment"
    - "docker"
    - "podman"
    - "containers"
    - "test-infrastructure"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "service requirements"
    - "project Docker/Compose files"
    - "env var names"
    - "seed data"
    - "resource limits"
  outputs:
    - "running environment"
    - "health check evidence"
    - "connection details (no secrets)"
    - "cleanup record"
  prerequisites:
    - "Container runtime (Podman/Docker) or VM tooling, or permission to run local services."
    - "Project requirements: images, ports, env var names, volumes, seed scripts."
    - "Permission to create and destroy isolated resources."
  dependencies:
    - "repository-exploration"
  allowedTools:
    - "read"
    - "shell"
    - "container"
    - "artifacts"
---

# Environment Provisioning

Create a reproducible environment for real validation, then remove it cleanly. Environment failures must be distinguishable from code failures, so provisioning is explicit, health-checked, and recorded.

## When to use this skill

- Integration, API, or E2E tests need services (database, cache, broker, browser).
- The local machine lacks a runtime or dependency version required by the project.
- Tests must run without network access or with isolated data.
- A CI environment must be reproduced locally.

## Prerequisites

- Container runtime (Podman/Docker) or VM tooling, or permission to run local services.
- Project requirements: images, ports, env var names, volumes, seed scripts.
- Permission to create and destroy isolated resources.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `services` | yes | Databases, caches, brokers, browsers, or other dependencies. |
| `project` | yes | Workspace with Dockerfile/Compose or setup docs. |
| `isolation` | no | Network policy, ports, resource limits, and cleanup requirements. |

## Workflow

1. Read project-provided environment definitions first: Compose files, Dockerfiles, Makefile targets, devcontainer config, CI service definitions.
2. Choose the lightest isolation that satisfies the need: local process for pure unit tests, container for services, VM only for kernel/OS-specific requirements.
3. Select pinned image versions/digests. Avoid `latest`. Record the image reference in the evidence.
4. Prepare a dedicated network and volume per task; publish ports only on localhost and only when required.
5. Inject configuration by variable name from an isolated env file; never bake secrets into images, compose files, or logs.
6. Seed deterministic test data via a versioned script. Do not copy production data.
7. Start services and wait for health checks with bounded retries. Capture logs when a health check fails.
8. Run a smoke check (connection, migration version, endpoint) before handing the environment to the test runner.
9. Record connection details with secrets redacted, plus the exact start commands.
10. Tear down containers, networks, volumes, temp files, and seeded data. Verify nothing is left running.
11. If provisioning fails, capture logs and classify as an environment failure; do not report code test failures from an environment that never became healthy.

## Output contract

Return:

```markdown
## Environment
- driver: local|podman|docker|vm
- images (pinned):
- network/ports:
## Services and health checks
| Service | Health command | Status |
## Configuration (names only)
## Seed data
## Handoff details
## Cleanup performed
## Failures and logs
```

## Failure handling

- No container runtime: fall back to local services if safe, or report the environment as blocked.
- Image pull fails: record the registry error; try a cached digest or documented alternative; do not silently use an unpinned image.
- Port conflict: allocate a free port dynamically and pass it through configuration.
- Health check never passes: collect service logs, tear down, and classify as environment failure.
- Disk/memory limit hit: reduce services or request larger limits; never delete unrelated data.
- Provisioning leaves orphan resources: run cleanup explicitly and verify before reporting.

## Quality gates

- [ ] Images are pinned and recorded.
- [ ] Services pass health checks before tests run.
- [ ] Network exposure is limited to what tests require.
- [ ] Secrets are injected, never committed or logged.
- [ ] Seed data is deterministic and non-production.
- [ ] Cleanup is performed and verified.
- [ ] Environment failures are labelled distinctly from code failures.

## Guardrails

- Do not run privileged containers or mount the Docker socket unless explicitly approved.
- Do not expose ports on public interfaces.
- Do not use production databases, credentials, or data.
- Do not leave background processes or volumes after the task.

## Bundled resources

- `scripts/provision.sh` — Starts a container with a health check and registers cleanup; falls back to reporting unavailable runtimes.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
