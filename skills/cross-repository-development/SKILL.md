---
name: cross-repository-development
description: "Coordinate changes across multiple repositories: map dependencies, define contracts, sequence rollouts, and keep every repository independently valid. Use for shared-library upgrades, API changes, and coordinated feature delivery."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: development
  tags:
    - "cross-repo"
    - "monorepo"
    - "coordination"
    - "contracts"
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
    - "repositories and ownership"
    - "dependency graph/contracts"
    - "requirements"
    - "rollout constraints"
  outputs:
    - "dependency/impact map"
    - "contract change plan"
    - "ordered PR plan"
    - "compatibility and rollout plan"
  prerequisites:
    - "Access to every affected repository."
    - "Dependency graph: who consumes whom, and which versions."
    - "Requirements and acceptance criteria for the end-to-end outcome."
  dependencies:
    - "repository-exploration"
    - "implementation-planning"
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "git"
    - "cross-repo"
---

# Cross-Repository Development

Deliver a multi-repository change without breaking consumers: contract-first design, compatibility windows, ordered delivery, and verification in every affected repository.

## When to use this skill

- A change to a shared library, schema, API, or configuration affects multiple repositories.
- A feature spans a service and its clients.
- An upgrade requires coordinated version bumps downstream.
- A monorepo package boundary requires multiple publishes.

## Prerequisites

- Access to every affected repository.
- Dependency graph: who consumes whom, and which versions.
- Requirements and acceptance criteria for the end-to-end outcome.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `repositories` | yes | Repositories or packages with owners and branches. |
| `contract` | yes | The shared interface, schema, or version that changes. |
| `constraints` | no | Release windows, compatibility requirements, deployment order. |

## Workflow

1. Build the dependency map: which repositories consume the changing contract, at which versions, and who owns them.
2. Identify the contract: API schema, wire format, database shape, package exports, or configuration keys. Make it explicit and versioned.
3. Prefer backward-compatible expansion: add new fields/endpoints/flags before removing or changing existing ones.
4. Design the rollout order: producer publishes an additive change -> consumers adopt -> old path deprecated -> cleanup after the window.
5. Create one plan per repository with its own validation commands, plus a coordination plan for ordering.
6. Implement the producer change first and validate it independently. Do not rely on unreleased downstream code.
7. Update consumers against the published or locally linked version; run each repository’s own tests.
8. Add contract tests or fixtures that fail if producer and consumer diverge.
9. Prepare PRs per repository with cross-links, release notes, and an explicit merge order. Use draft PRs to signal not-ready.
10. Define verification for the integrated outcome: end-to-end test, staging smoke, or contract verification.
11. Document rollback per repository and for the coordinated set.
12. Track completion: all PRs merged in order, versions published, consumers upgraded, deprecations removed only after the window.

## Output contract

Return:

```markdown
## Contract
## Dependency map
| Repo | Role | Current version | Owner |
## Compatibility strategy
## Ordered delivery plan
| Order | Repo | Change | PR | Validation |
## Integrated verification
## Rollback
## Risks and open questions
```

## Failure handling

- A repository is inaccessible: proceed with the known set, mark the gap as blocking for integrated validation, and escalate ownership.
- A consumer cannot upgrade in the window: keep the compatible path, extend deprecation, and record the follow-up.
- Ordering cannot be satisfied (shared release train): use feature flags or versioned endpoints to decouple deploys.
- Contract mismatch discovered late: stop, add a contract test that captures it, and fix the producer first.
- Partial delivery is unavoidable: leave every repository valid and never merge a consumer depending on an unpublished producer.

## Quality gates

- [ ] Every affected repository is identified with evidence from dependency metadata.
- [ ] The contract change is versioned and backward compatible, or explicitly breaking with an approved migration.
- [ ] Each repository is independently green after its change.
- [ ] Integrated validation exists and is recorded, not assumed.
- [ ] Merge order is explicit and enforced by PR dependencies/notes.
- [ ] Rollback exists per repository and for the coordinated set.

## Guardrails

- Do not merge a consumer against an unreleased producer version.
- Do not change a wire contract without a compatibility plan.
- Do not claim cross-repository success without integrated evidence.
- Respect each repository’s contribution and review rules.

## Bundled resources

- `references/coordination-playbook.md` — Coordination patterns: expand/contract, versioned endpoints, flags, and merge trains.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
