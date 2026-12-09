#!/usr/bin/env bash
# fetch-ci-failure.sh - inspect recent CI failures with gh or glab.
# Usage: ./fetch-ci-failure.sh [github|gitlab] [--limit N]
set -u
HOST="${1:-github}"; shift || true
LIMIT=5
[ "${1:-}" = "--limit" ] && LIMIT="${2:-5}"
ART="${SHIPYARD_ARTIFACTS:-$PWD/.ci-artifacts}"
mkdir -p "$ART"

if [ "$HOST" = "github" ]; then
  command -v gh >/dev/null || { echo "gh CLI not installed" >&2; exit 3; }
  echo "== recent failing runs =="
  gh run list --limit "$LIMIT" --status failure --json databaseId,displayTitle,headBranch,workflowName,createdAt 2>&1 | tee "$ART/failing-runs.json"
  ID=$(gh run list --limit "$LIMIT" --status failure --json databaseId -q '.[0].databaseId' 2>/dev/null)
  if [ -n "$ID" ] && [ "$ID" != "null" ]; then
    echo "== failed jobs for run $ID =="
    gh run view "$ID" --log-failed 2>&1 | tee "$ART/run-$ID.log" | tail -120
  fi
elif [ "$HOST" = "gitlab" ]; then
  command -v glab >/dev/null || { echo "glab CLI not installed" >&2; exit 3; }
  echo "== recent failed pipelines =="
  glab ci list --status failed --per-page "$LIMIT" 2>&1 | tee "$ART/failing-pipelines.txt"
  echo "== latest failed job log =="
  glab ci trace 2>&1 | tee "$ART/latest-job.log" | tail -120
else
  echo "usage: $0 [github|gitlab]" >&2; exit 2
fi
echo "artifacts: $ART"
