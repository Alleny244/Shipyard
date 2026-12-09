#!/usr/bin/env bash
# outdated.sh - read-only dependency inventory and outdated report.
set -u
cd "${1:-.}" || exit 2

if [ -f package.json ] || [ -f package-lock.json ]; then
  echo "== node (npm) =="
  node -e "const p=require('./package.json'); console.log('direct deps:', Object.keys(p.dependencies||{}).length, 'dev:', Object.keys(p.devDependencies||{}).length)" 2>/dev/null
  npm outdated --json 2>/dev/null || echo "(npm outdated returned no parseable output)"
  echo "-- audit --"
  npm audit --json 2>/dev/null | head -c 4000 || echo "(audit unavailable)"
  exit 0
fi

if [ -f pnpm-lock.yaml ]; then
  echo "== node (pnpm) =="; pnpm outdated 2>/dev/null; pnpm audit 2>/dev/null; exit 0
fi
if [ -f yarn.lock ]; then
  echo "== node (yarn) =="; yarn outdated 2>/dev/null; exit 0
fi

if [ -f pyproject.toml ] || [ -f requirements.txt ]; then
  echo "== python =="
  command -v uv >/dev/null 2>&1 && uv pip list --outdated 2>/dev/null
  python3 -m pip list --outdated 2>/dev/null || echo "(pip unavailable)"
  python3 -m pip_audit 2>/dev/null || echo "(pip-audit not installed)"
  exit 0
fi

if [ -f go.mod ]; then
  echo "== go =="; go list -m -u all 2>/dev/null | head -60; exit 0
fi
if [ -f Cargo.toml ]; then
  echo "== rust =="
  command -v cargo-outdated >/dev/null 2>&1 && cargo outdated 2>/dev/null || echo "(install cargo-outdated for a report)"
  exit 0
fi

echo "No supported manifest found in $(pwd)"
exit 1
