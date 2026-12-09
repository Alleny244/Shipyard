#!/usr/bin/env bash
# quality-gate.sh - run declared quality commands and report real results.
# Usage: ./quality-gate.sh [workspace]
set -u
WS="${1:-.}"; cd "$WS" || { echo "cannot enter $WS" >&2; exit 2; }
OUT="${SHIPYARD_ARTIFACTS:-$PWD/.test-artifacts}"
mkdir -p "$OUT"
SUMMARY="$OUT/quality-gate.json"
OVERALL=0
ITEMS=""

json_escape() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n' ' '; }

run_check() {
  NAME="$1"; CMD="$2"
  [ -z "$CMD" ] && return 0
  echo "== $NAME: $CMD"
  LOG="$OUT/quality-$NAME.log"
  if timeout "${CHECK_TIMEOUT:-1200}" sh -c "$CMD" >"$LOG" 2>&1; then
    RESULT="pass"
  else
    RESULT="fail"; OVERALL=1
  fi
  echo "   $RESULT (log: $LOG)"
  ITEMS="$ITEMS{\"name\":\"$NAME\",\"command\":\"$(json_escape "$CMD")\",\"result\":\"$RESULT\",\"log\":\"$(json_escape "$LOG")\"},"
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

echo "{\"overall\":\"$([ $OVERALL -eq 0 ] && echo pass || echo fail)\",\"checks\":[${ITEMS%,}]}" | tee "$SUMMARY"
exit $OVERALL
