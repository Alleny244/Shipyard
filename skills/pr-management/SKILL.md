---
name: pr-management
description: "Create, update, and manage pull requests and merge requests with clean commits, accurate descriptions, linked issues, test evidence, and permission-aware delivery. Use when changes are ready to deliver or an existing PR needs updating."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: delivery
  tags:
    - "pull-request"
    - "merge-request"
    - "github"
    - "gitlab"
    - "delivery"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "branch and commits"
    - "base branch"
    - "PR description content"
    - "test evidence"
    - "permission settings"
  outputs:
    - "pushed branch"
    - "pull/merge request"
    - "PR number and URL"
    - "checks status"
    - "reviewer request"
  prerequisites:
    - "A clean workspace with the validated change committed on a feature branch."
    - "Host credentials with least privilege for branch push and PR creation."
    - "Explicit permission to push and open a PR (Shipyard gates this by settings and autonomy)."
    - "Commit authorship and DCO/sign-off requirements, if any."
  dependencies:
    - "code-review"
    - "quality-assessment"
  allowedTools:
    - "read"
    - "shell"
    - "git"
    - "git-host-api"
---

# Pull Request Management

Deliver a change through a host provider with a reviewable, honest PR: correct branch, focused commits, reproducible test evidence, risk notes, and no accidental merges.

## When to use this skill

- A validated change is ready to become a pull/merge request.
- An existing PR needs updates, rebase, or description corrections.
- You must decide between draft and ready-for-review states.
- A PR must be linked to an issue and to its validation evidence.

## Prerequisites

- A clean workspace with the validated change committed on a feature branch.
- Host credentials with least privilege for branch push and PR creation.
- Explicit permission to push and open a PR (Shipyard gates this by settings and autonomy).
- Commit authorship and DCO/sign-off requirements, if any.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `branch` | yes | Feature branch containing the validated commits. |
| `base` | yes | Target base branch. |
| `description` | no | Summary, motivation, tests, risks, and linked issue. |
| `permissions` | yes | Whether push and PR creation are authorized. |

## Workflow

1. Confirm the working tree is clean, the branch is based on the intended base, and all validation evidence is from the current commit.
2. Review the commit series: meaningful messages, no fixup/WIP commits, no unrelated files, no secrets, correct authorship/sign-off.
3. Choose a branch name that follows repository conventions and encodes the issue/task.
4. Push the branch to the remote with least-privilege credentials. Never force-push a shared branch without explicit approval.
5. Compose the PR description: what changed, why, how it was validated (real commands/results), risks, rollout/rollback, screenshots for UI, and the linked issue.
6. Create the PR as a draft if the change is not ready for review or if checks are still running; otherwise open it ready.
7. Apply labels, reviewers, and milestone according to repository conventions. Do not request reviews from code owners on a draft unless intended.
8. Verify the PR was created against the correct base and that the diff contains exactly the intended commits.
9. Retrieve CI/check status. Report pending/failing checks honestly; do not mark ready while required checks fail.
10. For updates: push additional commits, update the description, and reply to review comments. Keep history reviewable (no forced rewrites of reviewed commits without approval).
11. Record the PR URL/number in the task report and dashboard.
12. Never merge or deploy from this skill unless explicitly authorized; merging is a separate, human-gated action.

## Output contract

Return:

```json
{
  "branch": "fix/123-empty-cart",
  "base": "main",
  "commits": [{"sha": "...", "subject": "..."}],
  "pushed": true,
  "pullRequest": {"number": 42, "url": "https://...", "state": "open", "draft": false, "title": "..."},
  "checks": {"state": "pending", "summary": "unit tests pending, lint pass"},
  "linkedIssue": 123,
  "notes": "merge requires human approval"
}
```

## Failure handling

- Push denied: report the exact permission error and the required scope; do not attempt credential escalation.
- PR creation denied or host unavailable: preserve the branch and produce a patch/instructions for manual delivery.
- Branch is behind base: rebase or merge base with approval, re-run validation, and update the PR.
- Checks fail after PR creation: mark the PR as draft or comment with the failure, and route to ci-investigation.
- Secret detected in commits: stop immediately, remove the secret from history with approval, rotate the credential, and report.
- Duplicate PR exists: update the existing PR instead of opening another and link the relationship.

## Quality gates

- [ ] A clean, reviewed commit series is pushed.
- [ ] The PR description contains honest validation evidence from the current commit.
- [ ] The base branch and diff are correct.
- [ ] Required checks are reported accurately; no false "ready" state.
- [ ] The issue and task are linked.
- [ ] No secrets, unrelated changes, or generated junk are included.
- [ ] Merge/deploy permissions were not bypassed.

## Guardrails

- Never force-push a shared/reviewed branch without explicit approval.
- Never merge or deploy without authorization; merging is disabled by default.
- Do not fabricate CI status or test results.
- Do not include secrets, customer data, or internal URLs in the PR body.
- Respect repository branch protection and review requirements.

## Notes

- Shipyard’s git host adapters support GitHub and GitLab; permissions are configured per repository and autonomy level.
- `scripts/create-pr.sh` is a minimal CLI fallback for manual use.


## Bundled resources

- `scripts/create-pr.sh` — Creates a GitHub PR or GitLab MR via gh/glab after checking the working tree and branch state.
- `references/pr-template.md` — PR description template with evidence and risk sections.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
