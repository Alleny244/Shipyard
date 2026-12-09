#!/usr/bin/env bash
# create-pr.sh - guarded PR/MR creation via gh or glab.
# Usage: ./create-pr.sh <base-branch> <title> <body-file>
set -u
BASE="${1:-main}"; TITLE="${2:-}"; BODY_FILE="${3:-}"
[ -z "$TITLE" ] || [ -z "$BODY_FILE" ] && { echo "usage: $0 <base> <title> <body-file>" >&2; exit 2; }
[ -f "$BODY_FILE" ] || { echo "body file not found: $BODY_FILE" >&2; exit 2; }

if [ -n "$(git status --porcelain)" ]; then
  echo "error: working tree is dirty; commit or stash first" >&2
  exit 3
fi
BRANCH=$(git rev-parse --abbrev-ref HEAD)
[ "$BRANCH" = "$BASE" ] && { echo "error: refusing to open a PR from the base branch" >&2; exit 3; }
echo "branch=$BRANCH base=$BASE"
git log --oneline "$BASE"..HEAD | head -20

if command -v gh >/dev/null 2>&1 && git remote -v | grep -q github.com; then
  gh pr create --base "$BASE" --head "$BRANCH" --title "$TITLE" --body-file "$BODY_FILE" --draft
elif command -v glab >/dev/null 2>&1 && git remote -v | grep -q gitlab; then
  glab mr create --target-branch "$BASE" --title "$TITLE" --description "$(cat "$BODY_FILE")" --draft
else
  echo "No supported host CLI detected (gh/glab). Push the branch and open the PR manually." >&2
  exit 4
fi
echo "Created as draft. Review checks, then mark ready when validation is complete."
