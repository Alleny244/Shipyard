const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'failure-investigation',
    title: 'Failure Investigation',
    description:
      'Diagnose failing and flaky tests: classify the failure, reproduce it, isolate the cause, and produce an evidence-backed handoff. Use when a test or build fails intermittently, in CI only, or for unclear reasons.',
    category: 'quality',
    tags: ['debugging', 'flaky-tests', 'triage', 'root-cause', 'diagnostics'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Turn a raw failure into a classified, reproducible diagnosis. Prevent wasted developer cycles caused by misdiagnosing environment issues as code defects (or vice versa).',
    whenToUse: [
      'A test fails intermittently or only in CI.',
      'A failure message is ambiguous or points at the wrong layer.',
      'A previously passing suite now fails and the cause is unclear.',
      'A test times out, leaks state, or depends on ordering.',
    ],
    prerequisites: [
      'Failure output, logs, and the command that produced them.',
      'The revision and environment where it failed.',
      'A workspace able to run the failing test in isolation.',
    ],
    inputs: ['failure logs', 'test command', 'revision', 'environment details'],
    inputSpecs: [
      { name: 'failure', required: true, description: 'Exact command, output, exit code, and CI/local context.' },
      { name: 'workspace', required: true, description: 'Checkout at the failing revision, plus the base revision if available.' },
      { name: 'history', required: false, description: 'Recent commits, related flakes, and prior fixes.' },
    ],
    outputs: ['failure classification', 'minimal reproduction', 'root cause hypothesis with evidence', 'recommended owner/action'],
    allowedTools: ['read', 'search', 'shell', 'git-history', 'artifacts'],
    dependencies: ['test-execution'],
    workflow: [
      'Capture the exact failure: command, revision, environment, exit code, full error, and which step failed first.',
      'Classify the failure before investigating: deterministic implementation failure, specification/assertion mismatch, environment/infrastructure, dependency/network, configuration, or flake.',
      'Reproduce locally with the same revision and command. If it does not reproduce, compare environment, versions, caches, parallelism, and data.',
      'Run the failing test in isolation, then with its file, then with the full suite, to detect order dependence and shared state.',
      'For suspected flakes, repeat the test with a fixed seed N times and record the pass/fail rate. Vary concurrency and timing to expose races.',
      'Minimise the reproduction: remove unrelated setup, narrow the input, and instrument only what is needed.',
      'Form a specific root-cause hypothesis and test it. Distinguish cause from correlation; cite file:line or log evidence.',
      'Check whether the failure predates the change by running the base revision or inspecting CI history.',
      'Identify the owning layer (code under test, test itself, harness, infrastructure, dependency) and the correct next action.',
      'If a code fix is needed, hand off to bug-fixing with the reproduction and hypothesis. If infrastructure, hand off to environment-provisioning or CI investigation.',
      'Record the diagnosis, evidence, and confidence. Never mark a flaky test as fixed without evidence.',
    ],
    outputContract:
      'Return:\n\n```json\n{\n  "failure": "test name / command",\n  "classification": "implementation|assertion|environment|dependency|configuration|flake",\n  "confidence": 0.7,\n  "deterministic": false,\n  "reproduction": {"command": "...", "rate": "3/20 failures", "seed": "..."},\n  "firstFailingStep": "...",\n  "rootCauseHypothesis": "...",\n  "evidence": [{"source": "file:line|log", "detail": "..."}],\n  "owner": "code|test|infra|dependency",\n  "recommendedAction": "...",\n  "handoff": "bug-fixing|environment-provisioning|ci-investigation|test-development"\n}\n```',
    failureHandling: [
      'Failure cannot be reproduced locally: report environment differences and request the exact CI image, logs, and seed.',
      'Logs are insufficient: add targeted instrumentation on a scratch branch, then remove it before handoff.',
      'Flake rate is too low to diagnose: run a bounded stress loop, record the rate, and hand off with the reproduction command rather than guessing.',
      'The failure is in a third-party dependency: capture version and upstream issue link; propose a pin or workaround.',
      'CI and local disagree consistently: treat the CI environment as the source of truth and reproduce it with the same image and flags.',
    ],
    qualityGates: [
      'The failure is reproduced or the inability to reproduce is documented with evidence.',
      'Classification is justified by evidence, not by the error text alone.',
      'Order dependence and parallelism have been checked.',
      'A flake has a measured rate and a stress reproduction command.',
      'The root-cause hypothesis is falsifiable and specific.',
      'The handoff names the next skill and the exact artifact to use.',
    ],
    guardrails: [
      'Do not retry until green and declare success.',
      'Do not delete, skip, or quarantine a test without explicit approval and a tracking issue.',
      'Do not modify production code just to make a test pass without understanding the cause.',
      'Do not add permanent debug logging or credentials.',
    ],
    notes: [
      'Use `scripts/reproduce-failure.sh` to repeat a command and measure flakiness before investigating further.',
      'Shipyard persists this diagnosis and can route it to the developer or CI agent automatically.',
    ],
    files: [
      {
        path: 'scripts/reproduce-failure.sh',
        description: 'Runs a command repeatedly, reports pass/fail rate, and captures failing logs for flake investigation.',
        content: `#!/usr/bin/env bash
# reproduce-failure.sh - repeated execution to measure flakiness.
# Usage: ./reproduce-failure.sh <iterations> <command...>
set -u
N="\${1:-10}"; shift || { echo "usage: $0 <iterations> <command...>" >&2; exit 2; }
[ "$#" -eq 0 ] && { echo "usage: $0 <iterations> <command...>" >&2; exit 2; }
ART="\${SHIPYARD_ARTIFACTS:-$PWD/.test-artifacts}"
mkdir -p "$ART"
PASS=0; FAIL=0
for i in $(seq 1 "$N"); do
  LOG="$ART/repro-$i.log"
  if "$@" >"$LOG" 2>&1; then
    PASS=$((PASS+1))
    echo "run $i: PASS"
  else
    FAIL=$((FAIL+1))
    echo "run $i: FAIL (log: $LOG)"
  fi
done
echo "----"
echo "runs=$N pass=$PASS fail=$FAIL"
[ "$FAIL" -eq 0 ] && exit 0
exit 1
`,
      },
    ],
  },

  {
    name: 'regression-analysis',
    title: 'Regression Analysis',
    description:
      'Identify possible regressions introduced by a change: select affected tests, compare behaviour against the base revision, and recommend regression coverage. Use after implementation, during review, and for bug fixes and refactors.',
    category: 'quality',
    tags: ['regression', 'test-selection', 'bisect', 'compatibility', 'impact-analysis'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Answer "what else could this break?" with evidence. Regression analysis connects a diff to behaviour, consumers, and tests so that review and validation focus on real risk rather than the whole suite.',
    whenToUse: [
      'A change modifies shared code, public APIs, configuration, or data formats.',
      'A bug fix or refactor must prove unchanged behaviour.',
      'You need a focused regression suite for a PR or release.',
      'A failure appeared after a merge and the culprit must be found.',
    ],
    prerequisites: [
      'The change diff and base revision.',
      'Repository profile and dependency graph.',
      'Working test commands and (ideally) CI history.',
    ],
    inputs: ['diff', 'base revision', 'test topology', 'dependency graph'],
    inputSpecs: [
      { name: 'diff', required: true, description: 'Change under analysis, including commit range.' },
      { name: 'base', required: true, description: 'Base branch/revision used for comparison or bisect.' },
      { name: 'scope', required: false, description: 'Known consumers, features, or compatibility matrix to check.' },
    ],
    outputs: ['impact map', 'selected regression tests', 'behaviour comparison evidence', 'regression gaps'],
    allowedTools: ['read', 'search', 'shell', 'git-history'],
    dependencies: ['repository-exploration', 'test-execution'],
    workflow: [
      'Read the diff and list changed symbols, public interfaces, data shapes, config keys, and dependencies.',
      'Map changed code to callers and consumers using search and the dependency graph. Include cross-package and cross-repository consumers where known.',
      'Identify behaviour contracts at risk: API responses, error semantics, ordering, defaults, serialisation, database schema, CLI flags, performance budgets.',
      'Select regression tests by impact: tests covering changed symbols, their callers, and boundary contracts. Prefer targeted selection over "run everything", but include the full affected suite.',
      'Run the selected suites on the change and, where feasible, on the base revision to compare outcomes.',
      'Inspect diffs in snapshots, generated outputs, and fixtures. Confirm every changed expectation is intentional.',
      'Check for silent compatibility breaks: removed/renamed exports, changed defaults, widened/narrowed types, altered error messages used by clients.',
      'If a regression is reported, use `git bisect` across the commit range and confirm the culprit with a targeted test.',
      'Identify missing regression coverage and specify the tests to add. A bug fix without a regression test is incomplete.',
      'Produce the impact map with evidence and a recommended validation set for CI.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Change summary\n## Impact map\n| Changed symbol/file | Consumers | Risk | Regression test |\n## Behaviour comparison (base vs change)\n## Compatibility findings\n## Regression gaps and recommended tests\n## Recommended validation set\n```',
    failureHandling: [
      'Base revision cannot be built: use the closest green revision and document the difference.',
      'No tests cover the changed area: mark it as a high-risk gap and recommend characterization tests before merge.',
      'Bisect is blocked by unbuildable commits: skip and record them; bisect the buildable subset.',
      'Change spans multiple repositories: list untested consumers explicitly and request integrated validation.',
      'Snapshots changed broadly: review each diff; if the change is unintended, treat it as a regression rather than updating snapshots.',
    ],
    qualityGates: [
      'The impact map is based on actual references, not guesses.',
      'Behaviour comparison includes at least one evidence source (test, snapshot, manual command).',
      'Every changed expectation is classified as intentional or suspicious.',
      'Public compatibility changes are explicitly listed.',
      'Recommended regression tests map to identified risks.',
      'No regression is declared fixed without a passing targeted test.',
    ],
    guardrails: [
      'Do not update snapshots simply to make tests pass.',
      'Do not claim "no regressions" without running the affected suites.',
      'Do not ignore consumers outside the repository when the contract is shared.',
      'Respect `.gitignore` and avoid modifying unrelated files during bisect.',
    ],
  },
];
