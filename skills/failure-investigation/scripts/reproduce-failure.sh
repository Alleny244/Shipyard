#!/usr/bin/env bash
# reproduce-failure.sh - repeated execution to measure flakiness.
# Usage: ./reproduce-failure.sh <iterations> <command...>
set -u
N="${1:-10}"; shift || { echo "usage: $0 <iterations> <command...>" >&2; exit 2; }
[ "$#" -eq 0 ] && { echo "usage: $0 <iterations> <command...>" >&2; exit 2; }
ART="${SHIPYARD_ARTIFACTS:-$PWD/.test-artifacts}"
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
