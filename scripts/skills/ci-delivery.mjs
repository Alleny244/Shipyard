const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'ci-investigation',
    title: 'CI Investigation',
    description:
      'Investigate CI pipeline failures: locate the first failing job, retrieve logs, classify infrastructure versus code causes, reproduce locally, and recommend or implement a fix. Use when a build, test, or deployment pipeline fails.',
    category: 'delivery',
    tags: ['ci', 'pipeline', 'github-actions', 'gitlab-ci', 'build-failure'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Resolve pipeline failures without guesswork. CI failures are frequently environmental, cache-related, or ordering-related; this skill separates those from real regressions and produces a verified fix or a precise escalation.',
    whenToUse: [
      'A CI/CD pipeline fails and the cause is not obvious from the summary.',
      'A job fails only in CI and not locally (or vice versa).',
      'A flaky job blocks merges.',
      'A deployment step fails and must be distinguished from a test failure.',
    ],
    prerequisites: [
      'Access to CI logs and run metadata (read-only credentials).',
      'The failing commit/ref and the base branch.',
      'A local workspace capable of running the failing command.',
    ],
    inputs: ['pipeline run URL or ID', 'failing job logs', 'commit/ref', 'CI configuration'],
    inputSpecs: [
      { name: 'run', required: true, description: 'CI run/job identifier or URL, including the failing job name.' },
      { name: 'ref', required: true, description: 'Commit SHA and branch/merge request under test.' },
      { name: 'config', required: false, description: 'CI workflow file and environment variables (names only).' },
    ],
    outputs: ['failure classification', 'first failing step', 'root cause', 'fix or rerun recommendation', 'verification evidence'],
    allowedTools: ['read', 'search', 'shell', 'ci-api'],
    dependencies: ['test-execution', 'failure-investigation'],
    workflow: [
      'Fetch the pipeline/run metadata: status per job, duration, runner image, and the first job that failed (not every downstream cancellation).',
      'Read the failing job log from the beginning of the failing step, not just the tail. Capture the first meaningful error.',
      'Compare CI configuration with the local environment: runtime version, OS, env vars (names), services, cache, parallelism, and working directory.',
      'Classify the cause: code regression, test instability, dependency/registry, cache contamination, configuration, resource exhaustion, infrastructure/runner, or permissions.',
      'Reproduce the failing command locally with the same runtime and environment. If it does not reproduce, reproduce the CI environment (container image, env, flags).',
      'Check whether the failure is pre-existing on the base branch or introduced by this commit; use CI history or run the base revision.',
      'Identify the smallest fix: code change, dependency pin, cache key change, CI config correction, flake stabilisation, or rerun if infrastructure.',
      'Apply the fix in the repository (or request a rerun with evidence for infrastructure causes). Never mask a failure by weakening checks.',
      'Push/re-run and verify the pipeline reaches the expected state. Capture the new run evidence.',
      'Document the root cause, fix, and how to prevent recurrence (e.g., cache key, version pin, health check).',
    ],
    outputContract:
      'Return:\n\n```json\n{\n  "run": "...",\n  "firstFailingJob": "...",\n  "firstFailingStep": "...",\n  "classification": "code|test-flake|dependency|configuration|cache|resource|infrastructure|permissions",\n  "rootCause": "...",\n  "evidence": [{"source": "log|file|command", "detail": "..."}],\n  "fix": {"type": "code|ci-config|dependency|rerun|infra", "description": "..."},\n  "verification": {"command": "...", "result": "..."},\n  "prevention": "..."\n}\n```',
    failureHandling: [
      'CI logs are inaccessible: request the specific log artifact or permission; do not guess from the job name.',
      'Infrastructure failure (runner offline, registry outage): report with evidence and retry according to policy; do not change code.',
      'Flaky job: measure the failure rate, stabilise or quarantine with approval, and open a tracking task.',
      'Local reproduction impossible: run the CI image locally with the same env; if still impossible, report the environment gap.',
      'Fix requires secrets or elevated permissions: stop and escalate; never exfiltrate credentials or disable security checks.',
      'Multiple simultaneous failures: fix the earliest root cause first; downstream jobs often recover automatically.',
    ],
    qualityGates: [
      'The first failing job and step are identified, not downstream cancellations.',
      'The failure is classified with evidence from logs/environment.',
      'A local or CI-image reproduction exists, or the inability is documented.',
      'The fix addresses the cause and does not weaken checks.',
      'A new pipeline run verifies the fix.',
      'Prevention measures are recorded.',
    ],
    guardrails: [
      'Do not retry blindly more than the configured limit.',
      'Do not disable tests, linting, security scans, or required checks to make CI green.',
      'Do not print secrets from logs; redact them.',
      'Do not modify production or deployment credentials.',
    ],
    notes: [
      'Shipyard’s CI agent uses the host adapter (GitHub Actions / GitLab pipelines) to fetch runs and logs; `scripts/fetch-ci-failure.sh` does the same with `gh` or `glab`.',
      'Infrastructure failures are reported as environment failures and never counted as code validation.',
    ],
    files: [
      {
        path: 'scripts/fetch-ci-failure.sh',
        description: 'Fetches recent failing runs and logs via the GitHub or GitLab CLI (read-only).',
        content: `#!/usr/bin/env bash
# fetch-ci-failure.sh - inspect recent CI failures with gh or glab.
# Usage: ./fetch-ci-failure.sh [github|gitlab] [--limit N]
set -u
HOST="\${1:-github}"; shift || true
LIMIT=5
[ "\${1:-}" = "--limit" ] && LIMIT="\${2:-5}"
ART="\${SHIPYARD_ARTIFACTS:-$PWD/.ci-artifacts}"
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
`,
      },
    ],
  },

  {
    name: 'pr-management',
    title: 'Pull Request Management',
    description:
      'Create, update, and manage pull requests and merge requests with clean commits, accurate descriptions, linked issues, test evidence, and permission-aware delivery. Use when changes are ready to deliver or an existing PR needs updating.',
    category: 'delivery',
    tags: ['pull-request', 'merge-request', 'github', 'gitlab', 'delivery'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Deliver a change through a host provider with a reviewable, honest PR: correct branch, focused commits, reproducible test evidence, risk notes, and no accidental merges.',
    whenToUse: [
      'A validated change is ready to become a pull/merge request.',
      'An existing PR needs updates, rebase, or description corrections.',
      'You must decide between draft and ready-for-review states.',
      'A PR must be linked to an issue and to its validation evidence.',
    ],
    prerequisites: [
      'A clean workspace with the validated change committed on a feature branch.',
      'Host credentials with least privilege for branch push and PR creation.',
      'Explicit permission to push and open a PR (Shipyard gates this by settings and autonomy).',
      'Commit authorship and DCO/sign-off requirements, if any.',
    ],
    inputs: ['branch and commits', 'base branch', 'PR description content', 'test evidence', 'permission settings'],
    inputSpecs: [
      { name: 'branch', required: true, description: 'Feature branch containing the validated commits.' },
      { name: 'base', required: true, description: 'Target base branch.' },
      { name: 'description', required: false, description: 'Summary, motivation, tests, risks, and linked issue.' },
      { name: 'permissions', required: true, description: 'Whether push and PR creation are authorized.' },
    ],
    outputs: ['pushed branch', 'pull/merge request', 'PR number and URL', 'checks status', 'reviewer request'],
    allowedTools: ['read', 'shell', 'git', 'git-host-api'],
    dependencies: ['code-review', 'quality-assessment'],
    workflow: [
      'Confirm the working tree is clean, the branch is based on the intended base, and all validation evidence is from the current commit.',
      'Review the commit series: meaningful messages, no fixup/WIP commits, no unrelated files, no secrets, correct authorship/sign-off.',
      'Choose a branch name that follows repository conventions and encodes the issue/task.',
      'Push the branch to the remote with least-privilege credentials. Never force-push a shared branch without explicit approval.',
      'Compose the PR description: what changed, why, how it was validated (real commands/results), risks, rollout/rollback, screenshots for UI, and the linked issue.',
      'Create the PR as a draft if the change is not ready for review or if checks are still running; otherwise open it ready.',
      'Apply labels, reviewers, and milestone according to repository conventions. Do not request reviews from code owners on a draft unless intended.',
      'Verify the PR was created against the correct base and that the diff contains exactly the intended commits.',
      'Retrieve CI/check status. Report pending/failing checks honestly; do not mark ready while required checks fail.',
      'For updates: push additional commits, update the description, and reply to review comments. Keep history reviewable (no forced rewrites of reviewed commits without approval).',
      'Record the PR URL/number in the task report and dashboard.',
      'Never merge or deploy from this skill unless explicitly authorized; merging is a separate, human-gated action.',
    ],
    outputContract:
      'Return:\n\n```json\n{\n  "branch": "fix/123-empty-cart",\n  "base": "main",\n  "commits": [{"sha": "...", "subject": "..."}],\n  "pushed": true,\n  "pullRequest": {"number": 42, "url": "https://...", "state": "open", "draft": false, "title": "..."},\n  "checks": {"state": "pending", "summary": "unit tests pending, lint pass"},\n  "linkedIssue": 123,\n  "notes": "merge requires human approval"\n}\n```',
    failureHandling: [
      'Push denied: report the exact permission error and the required scope; do not attempt credential escalation.',
      'PR creation denied or host unavailable: preserve the branch and produce a patch/instructions for manual delivery.',
      'Branch is behind base: rebase or merge base with approval, re-run validation, and update the PR.',
      'Checks fail after PR creation: mark the PR as draft or comment with the failure, and route to ci-investigation.',
      'Secret detected in commits: stop immediately, remove the secret from history with approval, rotate the credential, and report.',
      'Duplicate PR exists: update the existing PR instead of opening another and link the relationship.',
    ],
    qualityGates: [
      'A clean, reviewed commit series is pushed.',
      'The PR description contains honest validation evidence from the current commit.',
      'The base branch and diff are correct.',
      'Required checks are reported accurately; no false "ready" state.',
      'The issue and task are linked.',
      'No secrets, unrelated changes, or generated junk are included.',
      'Merge/deploy permissions were not bypassed.',
    ],
    guardrails: [
      'Never force-push a shared/reviewed branch without explicit approval.',
      'Never merge or deploy without authorization; merging is disabled by default.',
      'Do not fabricate CI status or test results.',
      'Do not include secrets, customer data, or internal URLs in the PR body.',
      'Respect repository branch protection and review requirements.',
    ],
    notes: [
      'Shipyard’s git host adapters support GitHub and GitLab; permissions are configured per repository and autonomy level.',
      '`scripts/create-pr.sh` is a minimal CLI fallback for manual use.',
    ],
    files: [
      {
        path: 'scripts/create-pr.sh',
        description: 'Creates a GitHub PR or GitLab MR via gh/glab after checking the working tree and branch state.',
        content: `#!/usr/bin/env bash
# create-pr.sh - guarded PR/MR creation via gh or glab.
# Usage: ./create-pr.sh <base-branch> <title> <body-file>
set -u
BASE="\${1:-main}"; TITLE="\${2:-}"; BODY_FILE="\${3:-}"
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
`,
      },
      {
        path: 'references/pr-template.md',
        description: 'PR description template with evidence and risk sections.',
        content: `# Pull request template

## What changed
<concise summary>

## Why
<link to issue / user impact>

## How it was validated
| Check | Command | Result |
| --- | --- | --- |
| Unit tests | npm test | 118 passed |
| Integration | ... | ... |

## Risks and compatibility
- Backward compatibility:
- Migration:
- Performance:
- Security:

## Rollout / rollback
<feature flag, revert commit, migration down>

## Checklist
- [ ] Tests added/updated and passing
- [ ] Docs/changelog updated
- [ ] No secrets or unrelated changes
- [ ] Required checks green
- [ ] Linked issue

> Merge requires human approval unless explicitly configured otherwise.
`,
      },
    ],
  },
];
