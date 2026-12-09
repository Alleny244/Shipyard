---
name: feature-development
description: "Implement new features and enhancements that follow existing repository conventions, include tests, and preserve backward compatibility. Use when adding capability or extending behaviour in an understood codebase."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: development
  tags:
    - "feature"
    - "implementation"
    - "coding"
    - "backward-compatibility"
    - "definition-of-done"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "requirements and acceptance criteria"
    - "repository profile"
    - "implementation plan"
    - "workspace path"
  outputs:
    - "implementation diff"
    - "tests"
    - "documentation updates"
    - "self-review notes"
    - "validation evidence"
  prerequisites:
    - "Repository profile with build/test commands and conventions."
    - "Requirements and acceptance criteria."
    - "An implementation plan for anything beyond a local change."
    - "A writable workspace on a task branch, never the default branch."
  dependencies:
    - "repository-exploration"
    - "requirements-analysis"
    - "implementation-planning"
  allowedTools:
    - "read"
    - "search"
    - "write"
    - "shell"
    - "git"
---

# Feature Development

Ship a small, coherent, production-quality feature change: idiomatic code, tests, docs, and no unrelated churn. The change should look like it was written by the team that owns the repository.

## When to use this skill

- Adding a new capability, endpoint, command, option, or integration point.
- Extending existing behaviour with new inputs, outputs, or configuration.
- Implementing an enhancement with defined acceptance criteria.

## Prerequisites

- Repository profile with build/test commands and conventions.
- Requirements and acceptance criteria.
- An implementation plan for anything beyond a local change.
- A writable workspace on a task branch, never the default branch.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `requirements` | yes | Acceptance criteria and non-goals for the feature. |
| `plan` | no | Ordered implementation steps with file targets. |
| `workspace` | yes | Isolated checkout where changes are applied. |

## Workflow

1. Read the affected files end-to-end before editing. Find existing patterns for similar features and copy their structure.
2. Confirm the feature does not already exist partially. Reuse existing utilities instead of duplicating logic.
3. Design the smallest coherent change: public surface, data flow, error handling, configuration, migration if needed.
4. Implement in small increments. Keep unrelated refactoring out of the feature diff.
5. Handle failure modes explicitly: validation, empty states, timeouts, permissions, backward compatibility.
6. Add or update tests alongside the code: at least one happy path, one boundary case, and one failure mode per acceptance criterion.
7. Update documentation, examples, types, help text, and changelog when the public surface changes.
8. Run the repository formatter, linter, typecheck, and relevant tests. Fix failures caused by the change; never disable checks.
9. Self-review the diff: remove debug output, stale TODOs, dead code, and accidental file changes.
10. Confirm every acceptance criterion is satisfied and record evidence (command + result) for each.
11. Hand off a concise summary: what changed, why, how it was validated, and what the reviewer should scrutinise.

## Output contract

Return a change report:

```markdown
## Summary
## Files changed (with purpose)
## Behaviour and compatibility notes
## Tests added/updated
## Validation evidence
- command -> exit code / pass-fail counts
## Acceptance criteria coverage
| AC | Status | Evidence |
## Follow-ups (explicitly out of scope)
```

## Failure handling

- A required dependency or service is missing: implement behind the existing abstraction with a clear error and record the unverified path.
- Tests fail for pre-existing reasons: capture the baseline failure, isolate the new failure, and do not claim green.
- The feature requires a schema/API change that breaks compatibility: stop and propose a migration or versioning approach first.
- The plan conflicts with repository conventions: follow the conventions and record the deviation from the plan.
- Scope grows beyond the acceptance criteria: finish the smallest valuable slice and list the rest as follow-ups.
- A step cannot be completed within budget: leave the workspace buildable, report the exact blocker, and hand off state.

## Quality gates

- [ ] All acceptance criteria have corresponding tests or explicit validation evidence.
- [ ] No existing tests were skipped, weakened, or deleted to make the change pass.
- [ ] No secrets, debug logs, or commented-out code remain.
- [ ] Public API changes are documented and compatible or explicitly versioned.
- [ ] Lint, typecheck, and relevant test suites pass, or failures are proven pre-existing.
- [ ] The diff is limited to the feature and its tests/docs.

## Guardrails

- Do not commit to the default branch or push without permission.
- Do not add new dependencies without justification and a licence/security check.
- Do not disable CI checks, bypass hooks, or use destructive git commands.
- Do not read or print credentials; use documented environment variables.
- Do not rewrite unrelated files for formatting.

## Notes

- Prefer the repository’s existing error and logging conventions over generic ones.
- If the change is cross-repository, also load `cross-repository-development`.


## Bundled resources

- `references/definition-of-done.md` — Checklist the developer and reviewer agents share for a feature to be considered done.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
