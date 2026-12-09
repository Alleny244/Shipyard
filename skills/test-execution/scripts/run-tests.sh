#!/usr/bin/env bash
# run-tests.sh - run the project test suite with evidence capture.
# Usage: ./run-tests.sh [workspace] [extra test args...]
set -u
WS="${1:-.}"; shift || true
cd "$WS" || { echo "error: cannot enter $WS" >&2; exit 2; }
LOG_DIR="${SHIPYARD_ARTIFACTS:-$PWD/.test-artifacts}"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/test-run-$(date +%s).log"
TIMEOUT="${TEST_TIMEOUT:-1800}"

run() {
  echo "+ $*" | tee -a "$LOG"
  timeout "$TIMEOUT" "$@" 2>&1 | tee -a "$LOG"
  return ${PIPESTATUS[0]}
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
