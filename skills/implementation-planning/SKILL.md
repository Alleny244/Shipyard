---
name: implementation-planning
description: "Create a dependency-ordered implementation plan with file-level tasks, validation steps, risks, and rollback. Use after requirements analysis and repository exploration, before any code is written."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: engineering-discovery
  tags:
    - "planning"
    - "tasks"
    - "risk"
    - "sequencing"
    - "validation"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "requirements"
    - "repository profile"
    - "constraints"
    - "validation commands"
  outputs:
    - "execution plan"
    - "ordered tasks"
    - "validation matrix"
    - "risks and mitigations"
    - "rollback plan"
  prerequisites:
    - "Requirements with acceptance criteria, or an explicit statement that planning is exploratory."
    - "Repository profile with build/test commands and architecture map."
    - "Known constraints: compatibility, deadlines, review requirements."
  dependencies:
    - "repository-exploration"
    - "requirements-analysis"
  allowedTools:
    - "read"
    - "search"
    - "shell"
---

# Implementation Planning

Translate requirements and repository context into a plan that can be executed, resumed, and reviewed step by step. A good plan names the files, the order, the validation for each step, and the point of no return.

## When to use this skill

- A non-trivial change needs sequencing across files, packages, or repositories.
- Multiple agents or engineers will execute parts of the work.
- The change carries migration, compatibility, or rollout risk.
- You need an approval gate before implementation.

## Prerequisites

- Requirements with acceptance criteria, or an explicit statement that planning is exploratory.
- Repository profile with build/test commands and architecture map.
- Known constraints: compatibility, deadlines, review requirements.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `requirements` | yes | Functional requirements, acceptance criteria, non-goals. |
| `profile` | yes | Repository profile: modules, commands, conventions, risks. |
| `constraints` | no | Branching rules, release windows, permissions, review requirements. |

## Workflow

1. State the objective in one sentence and list the acceptance criteria the plan must satisfy.
2. Choose the implementation approach. If several are viable, document 2–3 options with trade-offs and recommend one with a reason.
3. Identify every file or module to create, modify, or delete. Read enough of each to confirm feasibility.
4. Break work into small tasks, each independently reviewable and testable. For each: files, change description, depends-on, validation, agent role.
5. Order tasks by dependency and risk: foundations and interfaces first, integration last. Put irreversible steps late.
6. Define the validation matrix: which command or test proves each acceptance criterion, and which tests must pass to avoid regressions.
7. Identify risks with likelihood/impact and a concrete mitigation, including compatibility, migration, performance, security, and rollout.
8. Define the rollback or recovery path: revert commit, feature flag, migration down, or forward fix.
9. Identify required approvals and permission gates: push, merge, production deploy, dependency upgrade.
10. Estimate effort in relative units and flag unknown-unknowns that could invalidate the estimate.
11. Define completion criteria: all acceptance criteria verified, required checks green, findings resolved, docs updated.
12. Self-review the plan against the requirements and remove work that does not trace to a requirement.

## Output contract

Return the plan as JSON (see references/plan-template.md):

```json
{
  "objective": "...",
  "summary": "...",
  "approach": "...",
  "alternatives": [{"option": "...", "tradeoffs": "..."}],
  "steps": [
    {"id": "s1", "title": "...", "description": "...", "agentRole": "developer",
     "skills": ["feature-development"], "dependsOn": [], "maxAttempts": 2,
     "files": ["src/x.ts"], "validation": ["npm test -- x"]}
  ],
  "risks": [{"risk": "...", "likelihood": "medium", "impact": "high", "mitigation": "..."}],
  "validation": {"commands": ["npm test"], "criteria": ["AC1 ..."]},
  "rollback": "...",
  "openQuestions": []
}
```

## Failure handling

- Requirements are not testable: stop and return to requirements analysis rather than planning unverifiable work.
- A file or module referenced by the request does not exist: report the mismatch and propose the closest correct location.
- Plan exceeds the task budget: split into phases and deliver the smallest end-to-end valuable slice first.
- A high-risk irreversible step cannot be made reversible: require explicit approval and define a backup/restore step.
- Validation command is missing: add a task to establish it and state that validation is provisional until it exists.
- A cross-repository dependency is unowned: escalate with a coordination plan rather than assuming access.

## Quality gates

- [ ] Every plan step traces to a requirement or an explicitly justified enabling task.
- [ ] Every acceptance criterion has at least one planned validation.
- [ ] Dependencies between steps are acyclic and correctly ordered.
- [ ] No step mixes unrelated refactoring with behaviour change.
- [ ] Risks have mitigations, not just labels.
- [ ] Rollback is possible for every irreversible change.
- [ ] The plan names real files verified during exploration.

## Guardrails

- Do not start implementation while producing the plan.
- Do not plan to disable, skip, or weaken existing tests.
- Do not plan secret reads, destructive commands, or production changes without an approval gate.
- Keep each step executable by an agent: it must have enough context to stand alone.

## Notes

- Shipyard persists this plan, renders steps in the execution timeline, and can pause for approval.
- Step `agentRole` must be one of product, architect, developer, qe, reviewer, ci, documentation, release.


## Bundled resources

- `references/plan-template.md` — Fill-in plan template with validation, risk, and rollback sections.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
