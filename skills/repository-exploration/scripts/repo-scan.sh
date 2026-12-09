#!/usr/bin/env bash
# repo-scan.sh - read-only repository reconnaissance.
# Usage: ./repo-scan.sh [path]   (defaults to current directory)
set -u
ROOT="${1:-.}"
cd "$ROOT" 2>/dev/null || { echo "error: cannot enter $ROOT" >&2; exit 2; }

echo "== repository =="
basename "$(pwd)"
git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "branch: (not a git repo)"
echo "files: $(find . -type f -not -path './.git/*' -not -path '*/node_modules/*' | wc -l | tr -d ' ')"

echo
echo "== top-level =="
find . -maxdepth 1 -mindepth 1 -not -name '.git' -not -name 'node_modules' | sort | head -40

echo
echo "== manifests =="
find . -maxdepth 3 \( -name package.json -o -name package-lock.json -o -name pnpm-lock.yaml -o -name yarn.lock \
  -o -name pyproject.toml -o -name requirements.txt -o -name poetry.lock -o -name go.mod -o -name Cargo.toml \
  -o -name pom.xml -o -name build.gradle -o -name settings.gradle -o -name Gemfile -o -name composer.json \
  -o -name Makefile -o -name Dockerfile -o -name 'docker-compose*.yml' \) \
  -not -path '*/node_modules/*' -not -path './.git/*' | sort | head -50

echo
echo "== languages (by file count) =="
find . -type f -not -path './.git/*' -not -path '*/node_modules/*' -not -path '*/dist/*' -not -path '*/build/*' \
  | sed -n 's/.*\.\([a-zA-Z0-9_+-]*\)$/\1/p' | sort | uniq -c | sort -rn | head -15

echo
echo "== CI =="
find . -maxdepth 4 \( -path '*.github/workflows/*' -o -name '.gitlab-ci.yml' -o -name 'Jenkinsfile' -o -name '.circleci' \) \
  -not -path './.git/*' | sort | head -20

echo
echo "== test directories =="
find . -maxdepth 3 -type d \( -name test -o -name tests -o -name __tests__ -o -name spec -o -name e2e -o -name integration \) \
  -not -path '*/node_modules/*' | sort | head -20

echo
echo "== declared scripts (package.json) =="
for f in $(find . -maxdepth 3 -name package.json -not -path '*/node_modules/*' | head -5); do
  echo "-- $f"
  if command -v node >/dev/null 2>&1; then
    node -e "const p=require(process.argv[1]); console.log(JSON.stringify(p.scripts||{}, null, 2))" "$(pwd)/${f#./}" 2>/dev/null || echo "(could not parse)"
  else
    grep -A20 '"scripts"' "$f" | head -25
  fi
done

echo
echo "== recent commits =="
git log --oneline -15 2>/dev/null || echo "(no git history)"

echo
echo "== contribution docs =="
find . -maxdepth 2 \( -iname 'CONTRIBUTING*' -o -iname 'CODE_OF_CONDUCT*' -o -iname 'README*' -o -iname 'AGENTS.md' \
  -o -iname 'CLAUDE.md' -o -path '*/PULL_REQUEST_TEMPLATE*' \) -not -path '*/node_modules/*' | sort | head -20

echo
echo "== TODO / FIXME / HACK hotspots =="
grep -rInE --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=build \
  'TODO|FIXME|HACK|XXX' . 2>/dev/null | head -25

echo
echo "== done =="
