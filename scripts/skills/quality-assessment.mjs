const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'quality-assessment',
    title: 'Quality Assessment',
    description:
      'Assess the overall quality and readiness of a change using executed evidence: tests, static analysis, coverage, review findings, risk, and acceptance criteria. Use before delivery or when deciding whether a change is safe to merge.',
    category: 'quality',
    tags: ['quality-gate', 'release-readiness', 'evidence', 'risk', 'acceptance'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Produce a defensible verdict on a change. Quality assessment aggregates real results — not opinions — and states residual risk, unverified areas, and the conditions under which the change should not merge.',
    whenToUse: [
      'A change is ready for review or delivery and needs an objective readiness check.',
      'You must decide whether failing checks block merge.',
      'Review findings and test results must be consolidated into one verdict.',
      'A release candidate needs a quality gate.',
    ],
    prerequisites: [
      'Executed validation results (tests, build, lint, typecheck, security scan).',
      'Acceptance criteria and the change diff.',
      'Review findings and known risks.',
    ],
    inputs: ['diff', 'acceptance criteria', 'validation results', 'review findings', 'risk context'],
    inputSpecs: [
      { name: 'diff', required: true, description: 'The complete change under assessment.' },
      { name: 'criteria', required: true, description: 'Acceptance criteria and non-goals.' },
      { name: 'evidence', required: true, description: 'Executed command results, test counts, static analysis, and review findings.' },
    ],
    outputs: ['quality verdict', 'evidence summary', 'blocking findings', 'residual risk', 'merge recommendation'],
    allowedTools: ['read', 'search', 'shell', 'artifacts'],
    dependencies: ['test-execution', 'code-review', 'security-review', 'regression-analysis'],
    workflow: [
      'Verify evidence provenance: every check must have a command, revision, timestamp, and result. Treat unexecuted checks as unknown, never as passed.',
      'Check acceptance criteria one by one and cite the evidence that proves each. Mark unmet or partially met criteria explicitly.',
      'Review test results: new tests, regression tests, failures, skips, and flaky rate. Confirm high-risk paths have negative tests.',
      'Check static analysis: lint, typecheck, build, dependency audit, secret scan, licence scan where available. Record real tool output.',
      'Consolidate review findings by severity. Confirm blocking issues are fixed, not merely acknowledged.',
      'Assess compatibility and migration risk: API/schema changes, defaults, data migrations, rollback feasibility.',
      'Assess security risk: auth boundaries, input validation, secrets, new dependencies, unsafe patterns.',
      'Assess operational risk: performance impact, resource use, observability, feature flags, blast radius.',
      'Identify unverified areas and state the residual risk in plain language.',
      'Assign a verdict: PASS (merge), PASS WITH CONDITIONS (list conditions), or FAIL (blocking issues). Justify it with evidence.',
      'Recommend the minimal additional validation needed to raise confidence, if any.',
    ],
    outputContract:
      'Return:\n\n```json\n{\n  "verdict": "pass|pass_with_conditions|fail",\n  "confidence": 0.85,\n  "acceptance": [{"criterion": "AC1", "status": "met|partial|unmet", "evidence": "npm test -> 118 passed"}],\n  "checks": [{"name": "unit tests", "command": "npm test", "result": "pass", "revision": "abc123"}],\n  "blockingFindings": [{"severity": "high", "title": "...", "source": "reviewer", "status": "open"}],\n  "residualRisks": ["..."],\n  "conditions": ["..."],\n  "recommendation": "merge|fix-then-merge|do-not-merge",\n  "unverifiedAreas": ["..."]\n}\n```',
    failureHandling: [
      'Validation was not executed: verdict is FAIL or PASS WITH CONDITIONS at best; list the missing evidence.',
      'Results are from a different revision: invalidate them and re-run against the change under assessment.',
      'Review findings disagree: report both and escalate the specific conflict rather than averaging opinions.',
      'Flaky suite obscures the result: report the rate and require stabilisation or targeted evidence.',
      'Time or environment constraints prevent full validation: state exactly what is unverified and reduce the scope of the verdict.',
    ],
    qualityGates: [
      'Every check has real executed output with a revision.',
      'Every acceptance criterion is marked met/partial/unmet with evidence.',
      'Blocking findings are explicitly listed with status.',
      'Residual risk is stated, not hidden behind a score.',
      'The verdict is consistent with the evidence collected.',
      'No unverified claim is presented as fact.',
    ],
    guardrails: [
      'Do not average away a critical failure.',
      'Do not approve a change with unaddressed security or data-loss risk.',
      'Do not treat "reviewed by an AI" as evidence of correctness.',
      'Do not mark checks as passed based on configuration, assumptions, or previous runs.',
    ],
    notes: [
      'Shipyard gates delivery on this verdict: FAIL blocks PR creation, PASS WITH CONDITIONS requires explicit acknowledgement.',
      'The assessment is stored as an artifact and summarised in the task report.',
    ],
    files: [
      {
        path: 'scripts/quality-gate.sh',
        description: 'Runs available quality commands (lint, typecheck, build, tests, audit) and prints a machine-readable summary.',
        content: `#!/usr/bin/env bash
# quality-gate.sh - run declared quality commands and report real results.
# Usage: ./quality-gate.sh [workspace]
set -u
WS="\${1:-.}"; cd "$WS" || { echo "cannot enter $WS" >&2; exit 2; }
OUT="\${SHIPYARD_ARTIFACTS:-$PWD/.test-artifacts}"
mkdir -p "$OUT"
SUMMARY="$OUT/quality-gate.json"
OVERALL=0
ITEMS=""

json_escape() { printf '%s' "$1" | sed 's/\\\\/\\\\\\\\/g; s/"/\\\\"/g' | tr '\\n' ' '; }

run_check() {
  NAME="$1"; CMD="$2"
  [ -z "$CMD" ] && return 0
  echo "== $NAME: $CMD"
  LOG="$OUT/quality-$NAME.log"
  if timeout "\${CHECK_TIMEOUT:-1200}" sh -c "$CMD" >"$LOG" 2>&1; then
    RESULT="pass"
  else
    RESULT="fail"; OVERALL=1
  fi
  echo "   $RESULT (log: $LOG)"
  ITEMS="$ITEMS{\\"name\\":\\"$NAME\\",\\"command\\":\\"$(json_escape "$CMD")\\",\\"result\\":\\"$RESULT\\",\\"log\\":\\"$(json_escape "$LOG")\\"},"
}

if [ -f package.json ] && command -v node >/dev/null 2>&1; then
  SCRIPT() { node -e "const p=require('./package.json'); process.stdout.write((p.scripts&&p.scripts['$1'])||'')" 2>/dev/null; }
  LINT=$(SCRIPT lint); TYPECHECK=$(SCRIPT typecheck); BUILD=$(SCRIPT build); TEST=$(SCRIPT test)
  [ -n "$LINT" ] && run_check lint "npm run lint"
  [ -n "$TYPECHECK" ] && run_check typecheck "npm run typecheck"
  [ -n "$BUILD" ] && run_check build "npm run build"
  [ -n "$TEST" ] && run_check tests "npm test"
  command -v npm >/dev/null 2>&1 && run_check audit "npm audit --audit-level=high"
elif [ -f pyproject.toml ]; then
  command -v ruff >/dev/null && run_check lint "ruff check ."
  command -v mypy >/dev/null && run_check typecheck "mypy ."
  command -v pytest >/dev/null && run_check tests "pytest -q"
elif [ -f go.mod ]; then
  run_check build "go build ./..."
  run_check tests "go test ./..."
elif [ -f Cargo.toml ]; then
  run_check build "cargo build"
  run_check tests "cargo test"
fi

echo "{\\"overall\\":\\"$([ $OVERALL -eq 0 ] && echo pass || echo fail)\\",\\"checks\\":[\${ITEMS%,}]}" | tee "$SUMMARY"
exit $OVERALL
`,
      },
    ],
  },
];
