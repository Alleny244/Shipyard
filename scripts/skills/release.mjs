const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'review-feedback-resolution',
    title: 'Review Feedback Resolution',
    description:
      'Understand and address pull request review comments: classify actionable requests, implement corrections, re-run relevant tests, push updates, and reply to each comment. Use in the autonomous PR review loop or when a reviewer requests changes.',
    category: 'delivery',
    tags: ['review-feedback', 'pull-request', 'iteration', 'comments', 'collaboration'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Close the loop between reviewers and implementation. Feedback must be triaged, addressed with evidence, and answered per comment — not silently ignored or blindly applied.',
    whenToUse: [
      'A PR/MR has review comments requesting changes or asking questions.',
      'CI or a reviewer reported issues after the first implementation.',
      'The autonomous review loop needs to iterate until the PR is ready for human approval.',
      'A reviewer disagrees with an implementation decision.',
    ],
    prerequisites: [
      'Read access to review comments and CI status.',
      'A workspace on the PR branch.',
      'Permission to push updates.',
      'A bounded iteration budget (max rounds).',
    ],
    inputs: ['review comments', 'PR diff and branch', 'test evidence', 'iteration budget'],
    inputSpecs: [
      { name: 'comments', required: true, description: 'Review comments with author, path, line, and thread state.' },
      { name: 'branch', required: true, description: 'PR branch and base branch with the current diff.' },
      { name: 'budget', required: false, description: 'Maximum iterations and retry limits before escalation.' },
    ],
    outputs: ['updated commits', 'replies per comment', 're-run test evidence', 'resolution summary', 'escalations'],
    allowedTools: ['read', 'search', 'write', 'shell', 'git', 'git-host-api'],
    dependencies: ['code-review', 'test-execution', 'pr-management'],
    workflow: [
      'Fetch all review comments, including outdated and resolved threads. Record author, file, line, and thread ID.',
      'Classify each comment: actionable change request, question, nit/style, already addressed, or disagreement/design discussion.',
      'Group related comments and identify conflicting requests. Ask one consolidated clarifying question only when genuinely blocked.',
      'For each actionable request: read the surrounding code, decide the correct change, and implement it. Do not blind-apply suggestions that would break behaviour.',
      'For questions: answer concisely with evidence (code reference, test, or documentation).',
      'For nits: apply if trivial and consistent with repository conventions; otherwise reply with the reason and let the reviewer decide.',
      'For disagreements: restate the trade-off, cite evidence, and propose a path; escalate to a human if unresolved after one exchange.',
      'Run the relevant tests and checks after the changes. Add tests for behaviour changed in response to feedback.',
      'Commit with a clear message referencing the review, push, and verify the new CI run starts.',
      'Reply to each comment individually: what changed, where (commit SHA), and how it was verified. Mark threads resolved where supported.',
      'Summarise the iteration: comments addressed, deferred, or escalated. Check the iteration budget; if exhausted, stop and escalate with the remaining items.',
      'Re-fetch comments to confirm no new feedback was added during the iteration; repeat within budget.',
    ],
    outputContract:
      'Return:\n\n```json\n{\n  "iteration": 1,\n  "comments": [\n    {"id": "...", "classification": "actionable|question|nit|addressed|disagree", "status": "fixed|answered|deferred|escalated", "commit": "abc123", "reply": "..."}\n  ],\n  "changes": ["src/cart.ts: added empty guard"],\n  "validation": [{"command": "npm test", "result": "118 passed"}],\n  "remaining": [],\n  "escalations": [],\n  "nextAction": "continue|ready_for_human|blocked"\n}\n```',
    failureHandling: [
      'Comments are ambiguous: ask one specific question and mark the item blocked; do not guess and churn the diff.',
      'Conflicting review comments: present the conflict to the reviewers and implement neither until resolved.',
      'Feedback requires a change outside the PR scope: reply with the rationale, propose a follow-up issue, and keep the PR focused.',
      'Tests fail after addressing feedback: fix the regression before replying; do not mark comments resolved.',
      'Iteration budget exhausted: stop, summarise open items with owners, and escalate. Never loop indefinitely.',
      'Reviewer requests something unsafe (disable validation, expose secrets): refuse, explain the risk, and escalate.',
    ],
    qualityGates: [
      'Every comment has a disposition (fixed, answered, deferred, escalated).',
      'Actionable changes are backed by tests and a green relevant suite.',
      'Replies reference the commit and evidence.',
      'No unrelated changes were introduced while addressing feedback.',
      'Deferred items have a follow-up issue or explicit reviewer agreement.',
      'Loop termination respects the configured budget.',
    ],
    guardrails: [
      'Do not mark comments resolved without addressing or explicitly deferring them.',
      'Do not argue repeatedly; one evidence-based exchange then escalate.',
      'Do not force-push over reviewed history without approval.',
      'Do not apply unsafe suggestions even if a reviewer asks.',
    ],
    notes: [
      'Shipyard runs this as a bounded loop after PR creation, default max 4 iterations, then escalates to the human reviewer.',
      'Each iteration is recorded in the task timeline with the comments and replies.',
    ],
    files: [
      {
        path: 'scripts/fetch-review-comments.sh',
        description: 'Fetches PR/MR review comments and metadata via gh or glab.',
        content: `#!/usr/bin/env bash
# fetch-review-comments.sh - read review threads for the current PR/MR.
# Usage: ./fetch-review-comments.sh [pr-number]
set -u
PR="\${1:-}"
ART="\${SHIPYARD_ARTIFACTS:-$PWD/.review-artifacts}"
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
  glab mr view \${PR:+"$PR"} --comments 2>&1 | tee "$ART/mr-comments.txt"
  glab mr note list \${PR:+"$PR"} 2>&1 | tee "$ART/mr-notes.txt" || true
else
  echo "No supported host CLI detected (gh/glab)" >&2
  exit 4
fi
echo "artifacts: $ART"
`,
      },
    ],
  },

  {
    name: 'release-preparation',
    title: 'Release Preparation',
    description:
      'Prepare a change or release for delivery: determine semantic version impact, update changelog and release notes, verify release requirements, and define rollout and rollback. Use before tagging, publishing, or deploying a release.',
    category: 'delivery',
    tags: ['release', 'changelog', 'semver', 'versioning', 'rollout'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Make a release predictable: versioned correctly, documented for users, validated against release criteria, and reversible. Release preparation is evidence-driven and never bypasses approval gates.',
    whenToUse: [
      'A set of changes is ready to become a release.',
      'A version bump, changelog, or migration guide is required.',
      'You must verify release readiness (checks, docs, compatibility).',
      'A hotfix needs a minimal, well-documented release.',
    ],
    prerequisites: [
      'All changes merged and validated on the release branch.',
      'Versioning scheme and changelog conventions.',
      'Release permissions and approval policy (tagging/publishing/deploying).',
    ],
    inputs: ['release range/commits', 'versioning policy', 'changelog', 'release criteria'],
    inputSpecs: [
      { name: 'range', required: true, description: 'Commit/tag range included in the release.' },
      { name: 'version', required: false, description: 'Proposed version; derive it from the changes when absent.' },
      { name: 'criteria', required: false, description: 'Release checklist: required checks, docs, approvals, compatibility.' },
    ],
    outputs: ['release version', 'changelog and release notes', 'migration notes', 'rollout/rollback plan', 'readiness verdict'],
    allowedTools: ['read', 'search', 'write', 'shell', 'git', 'git-host-api'],
    dependencies: ['quality-assessment', 'documentation-development'],
    workflow: [
      'Collect the full change set since the last release: merged PRs, commit messages, linked issues, and dependency updates.',
      'Classify each change as breaking, feature, fix, security, or internal. Determine the semver bump from the highest-impact category.',
      'Check for breaking changes that were not declared: removed exports, changed defaults, schema changes, dropped runtime support.',
      'Write the changelog in the repository’s format, grouped by category, written for users. Include migration steps for breaking changes.',
      'Update version files consistently (package manifests, lockfiles, version constants, docs badges) using the project’s release tooling.',
      'Verify release criteria: required checks green, test evidence from the release commit, security scan clean or accepted, docs updated.',
      'Draft release notes with highlights, upgrade instructions, known issues, and rollback guidance.',
      'Define the rollout plan: staged percentage, feature flags, canary, monitoring signals, and success thresholds.',
      'Define rollback: previous version/tag, database migration down path, feature flag disable, and the trigger conditions.',
      'Prepare the tag/publish/deploy commands but do not execute irreversible steps without explicit authorization.',
      'Self-review the release artifacts for accuracy, version consistency, and missing links.',
      'Report readiness with a clear verdict and the exact approvals required.',
    ],
    outputContract:
      'Return:\n\n```markdown\n## Release\n- version: 2.4.0 (minor)\n- range: v2.3.0..HEAD\n- commits/PRs:\n## Changelog\n### Added\n### Changed\n### Fixed\n### Security\n### Breaking changes & migration\n## Release criteria\n| Check | Status | Evidence |\n## Rollout plan\n## Rollback plan\n## Approvals required\n## Readiness verdict\n```',
    failureHandling: [
      'Required checks are failing: block the release and route to failure investigation.',
      'Breaking change is undeclared: treat as major (or add a compatibility layer) and update migration notes.',
      'Version files disagree: stop and reconcile with the release tool; do not tag an inconsistent tree.',
      'Missing changelog entries: derive them from commits/PRs and mark inferred items for review.',
      'Release credentials or permissions unavailable: prepare everything and escalate for a human to execute.',
      'Rollback path is unknown: block irreversible release steps until it is defined.',
    ],
    qualityGates: [
      'Semver bump matches the change set.',
      'Every user-visible change appears in the changelog.',
      'Breaking changes have migration instructions.',
      'Version files are consistent.',
      'Release criteria are verified with evidence from the release commit.',
      'Rollout and rollback plans exist and are actionable.',
      'Irreversible steps require explicit approval.',
    ],
    guardrails: [
      'Never tag, publish, or deploy without authorization.',
      'Do not include unreleased or unverified changes in the release notes.',
      'Do not remove changelog entries for security fixes before coordinated disclosure.',
      'Do not rewrite published tags or release history.',
    ],
    notes: [
      'Shipyard’s release agent prepares artifacts; tagging, publishing, merging, and deploying remain approval-gated by default.',
      'Use `references/release-checklist.md` as the shared gate.',
    ],
    files: [
      {
        path: 'references/release-checklist.md',
        description: 'Release readiness checklist covering versioning, evidence, rollout, and rollback.',
        content: `# Release checklist

## Versioning
- [ ] Semver bump justified by the change set
- [ ] Breaking changes identified and documented
- [ ] Version files consistent (manifest, lockfile, constants, docs)

## Evidence
- [ ] Required CI checks green on the release commit
- [ ] Tests executed (unit/integration/E2E as applicable)
- [ ] Security scan reviewed; advisories triaged
- [ ] Performance impact assessed for user-facing changes
- [ ] Docs, examples, and changelog updated

## Release artifacts
- [ ] Changelog grouped for users
- [ ] Migration guide for breaking changes
- [ ] Release notes with highlights and known issues
- [ ] Upgrade instructions and supported versions

## Operations
- [ ] Rollout plan (canary/staged/flags) and success metrics
- [ ] Monitoring/alerting in place for new behaviour
- [ ] Rollback plan and trigger conditions
- [ ] On-call/owner identified

## Approvals
- [ ] Merge/deploy authorization recorded
- [ ] Security sign-off for security-relevant changes
- [ ] Release notes reviewed by a human
`,
      },
    ],
  },
];
