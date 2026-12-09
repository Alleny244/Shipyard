const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'test-execution',
    title: 'Test Execution',
    description:
      'Execute test suites and interpret results with real evidence: detect the canonical command, run it in an isolated environment, capture logs and artifacts, and distinguish implementation failures from environment failures. Use whenever validation must be proven, not assumed.',
    category: 'quality',
    tags: ['test-execution', 'validation', 'ci', 'logs', 'artifacts'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Produce trustworthy validation evidence. A test that was not executed cannot be reported as passing; an environment failure cannot be reported as a code failure. This skill enforces that distinction.',
    whenToUse: [
      'A change needs validation before review or delivery.',
      'A test suite or build must be run and its output interpreted.',
      'CI and local results disagree.',
      'You must decide whether a failure is caused by code, environment, or flakiness.',
    ],
    prerequisites: [
      'Repository profile with the canonical test command.',
      'An isolated workspace with dependencies installed.',
      'Environment requirements: services, credentials, fixtures, timeouts.',
    ],
    inputs: ['test command', 'workspace', 'environment requirements', 'expected outcomes'],
    inputSpecs: [
      { name: 'command', required: true, description: 'Canonical test command, with suite/filter arguments when relevant.' },
      { name: 'workspace', required: true, description: 'Isolated checkout at the revision under test.' },
      { name: 'environment', required: false, description: 'Required services, env vars (names only), timeouts, and setup steps.' },
    ],
    outputs: ['execution evidence', 'pass/fail summary', 'parsed counts', 'failure classification', 'artifacts'],
    allowedTools: ['read', 'search', 'shell', 'artifacts'],
    dependencies: ['test-strategy', 'environment-provisioning'],
    workflow: [
      'Resolve the test command from the repository (declared script, CI config, or documented command). Prefer the project’s command over a generic guess.',
      'Verify the environment before running: dependencies installed, services healthy, required env var names present (never print values), disk and timeouts adequate.',
      'Capture the baseline state: revision/commit, branch, dirty files, tool versions, and command exactly as run.',
      'Run the suite with a bounded timeout and capture stdout, stderr, exit code, duration, and generated reports (JUnit, coverage, screenshots, traces).',
      'Parse pass/fail/skip counts where the runner supports it. If parsing is impossible, report raw results — never invent counts.',
      'On failure, extract the first meaningful error and stack trace, the failing test name, and the reproduction command for that test.',
      'Classify each failure: implementation defect, assertion/spec mismatch, environment/infrastructure, dependency/network, configuration, or flake.',
      'Re-run the failing tests in isolation to rule out order dependence. For suspected flakes, repeat with a fixed seed and report the pass rate.',
      'Separate pre-existing failures from new ones by checking the baseline revision when feasible.',
      'Store logs and artifacts with paths the reviewer can inspect, redacting secrets.',
      'Report the final result with evidence: command, environment, exit code, counts, failure classification, and artifact locations.',
      'If the suite cannot run, report it as blocked with the exact prerequisite missing. Never convert "not run" into "passed".',
    ],
    outputContract:
      'Return:\n\n```json\n{\n  "command": "npm test",\n  "revision": "abc123",\n  "startedAt": "ISO",\n  "durationMs": 42000,\n  "exitCode": 1,\n  "counts": {"passed": 118, "failed": 2, "skipped": 1, "total": 121},\n  "result": "failed",\n  "failures": [{"test": "cart rejects empty", "classification": "implementation", "error": "...", "repro": "npm test -- cart.spec.ts"}],\n  "environmentFailures": [],\n  "artifacts": [{"name": "junit.xml", "path": ".shipyard/artifacts/task/junit.xml"}],\n  "notes": "..."\n}\n```',
    failureHandling: [
      'Command not found: check the package manager and install state; fall back to the framework’s direct runner only if documented.',
      'Missing services/credentials: report a blocked environment, not a failing test. Provide the exact prerequisite.',
      'Timeout: capture partial output, identify the hanging test, rerun that test alone with a longer timeout.',
      'Runner crashes before listing tests: treat as environment/build failure until proven otherwise.',
      'Flaky result: repeat with fixed seeds, report the rate, and hand off to failure-investigation.',
      'Disk/network unavailable: capture the error, clean partial artifacts, and report the limitation.',
    ],
    qualityGates: [
      'The command, revision, and environment are recorded exactly.',
      'Exit code and raw output are preserved as evidence.',
      'Pass/fail counts come from runner output or are explicitly unavailable.',
      'Every failure is classified with evidence, not guessed.',
      'New failures are distinguished from pre-existing ones.',
      'Artifacts and logs are stored and redacted.',
      'No suite is reported green without a successful execution.',
    ],
    guardrails: [
      'Never fabricate test results, counts, or coverage.',
      'Never disable, skip, or weaken tests to obtain a green run.',
      'Do not print secret environment values.',
      'Do not run destructive commands or interact with production systems.',
      'Do not install arbitrary packages from untrusted sources to make a test run.',
    ],
    notes: [
      'Shipyard records the parsed result as a validation artifact and blocks delivery when required suites did not run or failed.',
      'Use `environment-provisioning` when the suite needs services or containers.',
    ],
    files: [
      {
        path: 'scripts/run-tests.sh',
        description: 'Detects the project test runner, runs it with logging and timeout, and preserves the exit code.',
        content: `#!/usr/bin/env bash
# run-tests.sh - run the project test suite with evidence capture.
# Usage: ./run-tests.sh [workspace] [extra test args...]
set -u
WS="\${1:-.}"; shift || true
cd "$WS" || { echo "error: cannot enter $WS" >&2; exit 2; }
LOG_DIR="\${SHIPYARD_ARTIFACTS:-\$PWD/.test-artifacts}"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/test-run-$(date +%s).log"
TIMEOUT="\${TEST_TIMEOUT:-1800}"

run() {
  echo "+ $*" | tee -a "$LOG"
  timeout "$TIMEOUT" "$@" 2>&1 | tee -a "$LOG"
  return \${PIPESTATUS[0]}
}

if [ -f package.json ]; then
  if grep -q '"test"' package.json; then
    command -v npm >/dev/null || { echo "npm missing" >&2; exit 3; }
    run npm test -- "$@"
  elif [ -f vitest.config.ts ] || [ -f vitest.config.js ]; then run npx --no-install vitest run "$@"
  elif [ -f jest.config.js ] || [ -f jest.config.ts ]; then run npx --no-install jest "$@"
  else echo "No test script or recognized runner in $(pwd)" >&2; exit 4; fi
elif [ -f pyproject.toml ] || [ -f requirements.txt ]; then
  command -v pytest >/dev/null && run pytest "$@" || { echo "pytest not installed" >&2; exit 3; }
elif [ -f go.mod ]; then run go test ./... "$@"
elif [ -f Cargo.toml ]; then run cargo test "$@"
elif [ -f Makefile ] && grep -qE '^test:' Makefile; then run make test
else
  echo "No supported test runner detected" >&2; exit 4
fi
CODE=$?
echo "exit=$CODE log=$LOG"
exit $CODE
`,
      },
    ],
  },

  {
    name: 'environment-provisioning',
    title: 'Environment Provisioning',
    description:
      'Provision isolated test environments using local processes, containers, or virtual machines, with dependencies, services, seed data, health checks, and cleanup. Use when tests need databases, caches, browsers, or service dependencies.',
    category: 'quality',
    tags: ['environment', 'docker', 'podman', 'containers', 'test-infrastructure'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Create a reproducible environment for real validation, then remove it cleanly. Environment failures must be distinguishable from code failures, so provisioning is explicit, health-checked, and recorded.',
    whenToUse: [
      'Integration, API, or E2E tests need services (database, cache, broker, browser).',
      'The local machine lacks a runtime or dependency version required by the project.',
      'Tests must run without network access or with isolated data.',
      'A CI environment must be reproduced locally.',
    ],
    prerequisites: [
      'Container runtime (Podman/Docker) or VM tooling, or permission to run local services.',
      'Project requirements: images, ports, env var names, volumes, seed scripts.',
      'Permission to create and destroy isolated resources.',
    ],
    inputs: ['service requirements', 'project Docker/Compose files', 'env var names', 'seed data', 'resource limits'],
    inputSpecs: [
      { name: 'services', required: true, description: 'Databases, caches, brokers, browsers, or other dependencies.' },
      { name: 'project', required: true, description: 'Workspace with Dockerfile/Compose or setup docs.' },
      { name: 'isolation', required: false, description: 'Network policy, ports, resource limits, and cleanup requirements.' },
    ],
    outputs: ['running environment', 'health check evidence', 'connection details (no secrets)', 'cleanup record'],
    allowedTools: ['read', 'shell', 'container', 'artifacts'],
    dependencies: ['repository-exploration'],
    workflow: [
      'Read project-provided environment definitions first: Compose files, Dockerfiles, Makefile targets, devcontainer config, CI service definitions.',
      'Choose the lightest isolation that satisfies the need: local process for pure unit tests, container for services, VM only for kernel/OS-specific requirements.',
      'Select pinned image versions/digests. Avoid `latest`. Record the image reference in the evidence.',
      'Prepare a dedicated network and volume per task; publish ports only on localhost and only when required.',
      'Inject configuration by variable name from an isolated env file; never bake secrets into images, compose files, or logs.',
      'Seed deterministic test data via a versioned script. Do not copy production data.',
      'Start services and wait for health checks with bounded retries. Capture logs when a health check fails.',
      'Run a smoke check (connection, migration version, endpoint) before handing the environment to the test runner.',
      'Record connection details with secrets redacted, plus the exact start commands.',
      'Tear down containers, networks, volumes, temp files, and seeded data. Verify nothing is left running.',
      'If provisioning fails, capture logs and classify as an environment failure; do not report code test failures from an environment that never became healthy.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Environment\n- driver: local|podman|docker|vm\n- images (pinned):\n- network/ports:\n## Services and health checks\n| Service | Health command | Status |\n## Configuration (names only)\n## Seed data\n## Handoff details\n## Cleanup performed\n## Failures and logs\n```',
    failureHandling: [
      'No container runtime: fall back to local services if safe, or report the environment as blocked.',
      'Image pull fails: record the registry error; try a cached digest or documented alternative; do not silently use an unpinned image.',
      'Port conflict: allocate a free port dynamically and pass it through configuration.',
      'Health check never passes: collect service logs, tear down, and classify as environment failure.',
      'Disk/memory limit hit: reduce services or request larger limits; never delete unrelated data.',
      'Provisioning leaves orphan resources: run cleanup explicitly and verify before reporting.',
    ],
    qualityGates: [
      'Images are pinned and recorded.',
      'Services pass health checks before tests run.',
      'Network exposure is limited to what tests require.',
      'Secrets are injected, never committed or logged.',
      'Seed data is deterministic and non-production.',
      'Cleanup is performed and verified.',
      'Environment failures are labelled distinctly from code failures.',
    ],
    guardrails: [
      'Do not run privileged containers or mount the Docker socket unless explicitly approved.',
      'Do not expose ports on public interfaces.',
      'Do not use production databases, credentials, or data.',
      'Do not leave background processes or volumes after the task.',
    ],
    files: [
      {
        path: 'scripts/provision.sh',
        description: 'Starts a container with a health check and registers cleanup; falls back to reporting unavailable runtimes.',
        content: `#!/usr/bin/env bash
# provision.sh - minimal test-service provisioner.
# Usage: IMAGE=postgres:16-alpine HEALTH_CMD='pg_isready -U test' ./provision.sh
set -u
IMAGE="\${IMAGE:-}"
NAME="\${NAME:-shipyard-test-$$}"
PORT="\${PORT:-}"
HEALTH_CMD="\${HEALTH_CMD:-}"
RUNTIME=""
for r in podman docker; do command -v "$r" >/dev/null 2>&1 && { RUNTIME="$r"; break; }; done
[ -z "$RUNTIME" ] && { echo "error: no container runtime found (podman/docker)" >&2; exit 3; }
[ -z "$IMAGE" ] && { echo "error: IMAGE is required" >&2; exit 2; }

PORT_ARGS=""
[ -n "$PORT" ] && PORT_ARGS="-p 127.0.0.1:\${PORT}:\${PORT}"
echo "+ $RUNTIME run --rm -d --name $NAME $PORT_ARGS $IMAGE"
CID=$($RUNTIME run --rm -d --name "$NAME" $PORT_ARGS "$IMAGE") || { echo "error: failed to start container" >&2; exit 4; }

cleanup() {
  echo "+ $RUNTIME rm -f $NAME"
  $RUNTIME rm -f "$NAME" >/dev/null 2>&1
  echo "cleanup: done"
}
trap cleanup EXIT INT TERM

if [ -n "$HEALTH_CMD" ]; then
  for i in $(seq 1 30); do
    if $RUNTIME exec "$NAME" sh -c "$HEALTH_CMD" >/dev/null 2>&1; then
      echo "health: ok after \${i}s"
      echo "container: $NAME runtime: $RUNTIME"
      echo "streaming logs; send SIGTERM to tear down"
      $RUNTIME logs -f "$NAME" 2>/dev/null || while :; do sleep 5; done
      exit 0
    fi
    sleep 1
  done
  echo "health: FAILED" >&2
  $RUNTIME logs "$NAME" 2>&1 | tail -50 >&2
  exit 5
fi

echo "container: $NAME runtime: $RUNTIME (no health check configured)"
$RUNTIME logs -f "$NAME" 2>/dev/null || while :; do sleep 5; done
`,
      },
    ],
  },
];
