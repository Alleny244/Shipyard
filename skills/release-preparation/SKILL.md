---
name: release-preparation
description: "Prepare a change or release for delivery: determine semantic version impact, update changelog and release notes, verify release requirements, and define rollout and rollback. Use before tagging, publishing, or deploying a release."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: delivery
  tags:
    - "release"
    - "changelog"
    - "semver"
    - "versioning"
    - "rollout"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "release range/commits"
    - "versioning policy"
    - "changelog"
    - "release criteria"
  outputs:
    - "release version"
    - "changelog and release notes"
    - "migration notes"
    - "rollout/rollback plan"
    - "readiness verdict"
  prerequisites:
    - "All changes merged and validated on the release branch."
    - "Versioning scheme and changelog conventions."
    - "Release permissions and approval policy (tagging/publishing/deploying)."
  dependencies:
    - "quality-assessment"
    - "documentation-development"
  allowedTools:
    - "read"
    - "search"
    - "write"
    - "shell"
    - "git"
    - "git-host-api"
---

# Release Preparation

Make a release predictable: versioned correctly, documented for users, validated against release criteria, and reversible. Release preparation is evidence-driven and never bypasses approval gates.

## When to use this skill

- A set of changes is ready to become a release.
- A version bump, changelog, or migration guide is required.
- You must verify release readiness (checks, docs, compatibility).
- A hotfix needs a minimal, well-documented release.

## Prerequisites

- All changes merged and validated on the release branch.
- Versioning scheme and changelog conventions.
- Release permissions and approval policy (tagging/publishing/deploying).

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `range` | yes | Commit/tag range included in the release. |
| `version` | no | Proposed version; derive it from the changes when absent. |
| `criteria` | no | Release checklist: required checks, docs, approvals, compatibility. |

## Workflow

1. Collect the full change set since the last release: merged PRs, commit messages, linked issues, and dependency updates.
2. Classify each change as breaking, feature, fix, security, or internal. Determine the semver bump from the highest-impact category.
3. Check for breaking changes that were not declared: removed exports, changed defaults, schema changes, dropped runtime support.
4. Write the changelog in the repository’s format, grouped by category, written for users. Include migration steps for breaking changes.
5. Update version files consistently (package manifests, lockfiles, version constants, docs badges) using the project’s release tooling.
6. Verify release criteria: required checks green, test evidence from the release commit, security scan clean or accepted, docs updated.
7. Draft release notes with highlights, upgrade instructions, known issues, and rollback guidance.
8. Define the rollout plan: staged percentage, feature flags, canary, monitoring signals, and success thresholds.
9. Define rollback: previous version/tag, database migration down path, feature flag disable, and the trigger conditions.
10. Prepare the tag/publish/deploy commands but do not execute irreversible steps without explicit authorization.
11. Self-review the release artifacts for accuracy, version consistency, and missing links.
12. Report readiness with a clear verdict and the exact approvals required.

## Output contract

Return:

```markdown
## Release
- version: 2.4.0 (minor)
- range: v2.3.0..HEAD
- commits/PRs:
## Changelog
### Added
### Changed
### Fixed
### Security
### Breaking changes & migration
## Release criteria
| Check | Status | Evidence |
## Rollout plan
## Rollback plan
## Approvals required
## Readiness verdict
```

## Failure handling

- Required checks are failing: block the release and route to failure investigation.
- Breaking change is undeclared: treat as major (or add a compatibility layer) and update migration notes.
- Version files disagree: stop and reconcile with the release tool; do not tag an inconsistent tree.
- Missing changelog entries: derive them from commits/PRs and mark inferred items for review.
- Release credentials or permissions unavailable: prepare everything and escalate for a human to execute.
- Rollback path is unknown: block irreversible release steps until it is defined.

## Quality gates

- [ ] Semver bump matches the change set.
- [ ] Every user-visible change appears in the changelog.
- [ ] Breaking changes have migration instructions.
- [ ] Version files are consistent.
- [ ] Release criteria are verified with evidence from the release commit.
- [ ] Rollout and rollback plans exist and are actionable.
- [ ] Irreversible steps require explicit approval.

## Guardrails

- Never tag, publish, or deploy without authorization.
- Do not include unreleased or unverified changes in the release notes.
- Do not remove changelog entries for security fixes before coordinated disclosure.
- Do not rewrite published tags or release history.

## Notes

- Shipyard’s release agent prepares artifacts; tagging, publishing, merging, and deploying remain approval-gated by default.
- Use `references/release-checklist.md` as the shared gate.


## Bundled resources

- `references/release-checklist.md` — Release readiness checklist covering versioning, evidence, rollout, and rollback.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
