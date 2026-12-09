#!/usr/bin/env bash
# fetch-review-comments.sh - read review threads for the current PR/MR.
# Usage: ./fetch-review-comments.sh [pr-number]
set -u
PR="${1:-}"
ART="${SHIPYARD_ARTIFACTS:-$PWD/.review-artifacts}"
mkdir -p "$ART"

if command -v gh >/dev/null 2>&1 && git remote -v | grep -q github.com; then
  if [ -z "$PR" ]; then
    PR=$(gh pr view --json number -q .number 2>/dev/null) || { echo "no open PR for this branch" >&2; exit 3; }
  fi
  echo "== PR #$PR =="
  gh pr view "$PR" --json title,state,reviewDecision,url,headRefName,baseRefName 2>&1 | tee "$ART/pr.json"
  echo "== reviews =="
  gh pr view "$PR" --json reviews 2>&1 | tee "$ART/reviews.json"
  echo "== review comments (with threads) =="
  gh api "repos/{owner}/{repo}/pulls/$PR/comments" --paginate 2>&1 | tee "$ART/comments.json"
  echo "== issue comments =="
  gh pr view "$PR" --json comments 2>&1 | tee "$ART/issue-comments.json"
elif command -v glab >/dev/null 2>&1 && git remote -v | grep -q gitlab; then
  echo "== MR discussions =="
  glab mr view ${PR:+"$PR"} --comments 2>&1 | tee "$ART/mr-comments.txt"
  glab mr note list ${PR:+"$PR"} 2>&1 | tee "$ART/mr-notes.txt" || true
else
  echo "No supported host CLI detected (gh/glab)" >&2
  exit 4
fi
echo "artifacts: $ART"
