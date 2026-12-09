#!/usr/bin/env bash
# scan.sh - heuristic security grep. Output is leads, not findings.
# Usage: ./scan.sh [path]
set -u
ROOT="${1:-.}"
cd "$ROOT" || exit 2
EXCLUDES="--exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=build --exclude-dir=vendor --exclude-dir=coverage"

echo "== dangerous execution =="
grep -rInE $EXCLUDES 'eval\(|new Function\(|child_process|execSync\(|exec\(|spawnSynch?\(' . 2>/dev/null | head -30

echo
echo "== possible injection =="
grep -rInE $EXCLUDES '(SELECT|INSERT|UPDATE|DELETE).*(\+|\$\{)|rawQuery|sequelize\.query|dangerouslySetInnerHTML|innerHTML\s*=' . 2>/dev/null | head -30

echo
echo "== disabled TLS / permissive CORS =="
grep -rInE $EXCLUDES 'rejectUnauthorized\s*:\s*false|verify\s*=\s*False|NODE_TLS_REJECT_UNAUTHORIZED|Access-Control-Allow-Origin.*\*|InsecureSkipVerify' . 2>/dev/null | head -20

echo
echo "== secret-like strings =="
grep -rInE $EXCLUDES -- '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{20,}' . 2>/dev/null | head -20

echo
echo "== unsafe file handling =="
grep -rInE $EXCLUDES 'path\.join\(.*(req\.|params|query|body)|extractAll|tar\.x|unzip|sendFile\(.*req' . 2>/dev/null | head -20

echo
echo "== dependency audit =="
if [ -f package.json ]; then
  npm audit --audit-level=high 2>&1 | head -40 || true
elif [ -f pyproject.toml ]; then
  python3 -m pip_audit 2>&1 | head -40 || echo "(pip-audit unavailable)"
fi

echo
echo "Review every hit manually. A clean scan does not mean the code is secure."
