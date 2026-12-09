---
name: requirements-analysis
description: "Convert a request into testable implementation requirements with acceptance criteria, non-goals, constraints, edge cases, and traceability. Use after issue analysis when work must be scoped before planning or coding."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: engineering-discovery
  tags:
    - "requirements"
    - "acceptance-criteria"
    - "scope"
    - "user-stories"
    - "edge-cases"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "issue analysis"
    - "repository profile"
    - "existing behaviour and constraints"
  outputs:
    - "requirements document"
    - "numbered acceptance criteria"
    - "non-goals"
    - "edge cases"
    - "traceability matrix"
  prerequisites:
    - "An issue analysis or equivalent problem statement."
    - "Knowledge of the affected components (run repository exploration if needed)."
    - "Optional: a requester or product owner available to resolve blocking ambiguity."
  dependencies:
    - "issue-analysis"
  allowedTools:
    - "read"
    - "search"
---

# Requirements Analysis

Produce requirements that can be implemented and independently verified. Each acceptance criterion must be a concrete pass/fail check so the QE and reviewer agents can validate the change without re-interpreting the request.

## When to use this skill

- A feature, enhancement, or behaviour change needs scope and acceptance criteria before implementation.
- A bug fix needs a precise expected-behaviour statement and regression conditions.
- Stakeholders disagree about scope, or the request contains implicit requirements.
- You must define non-goals and constraints to prevent scope creep.

## Prerequisites

- An issue analysis or equivalent problem statement.
- Knowledge of the affected components (run repository exploration if needed).
- Optional: a requester or product owner available to resolve blocking ambiguity.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `analysis` | yes | Structured issue analysis, or the raw request if analysis is unavailable. |
| `repositoryProfile` | no | Architecture, conventions, and risk areas to ground feasibility. |
| `constraints` | no | Deadlines, compatibility windows, API contracts, performance budgets, compliance rules. |

## Workflow

1. Start from the problem statement, not a proposed solution. Keep the requester’s goal separate from the implementation idea.
2. Identify actors and triggers: who or what initiates the behaviour, under which conditions.
3. Write user stories only where they add clarity: "As <actor>, I want <capability> so that <outcome>".
4. Derive functional requirements. Number them (R1, R2, ...) and make each independently testable.
5. Write acceptance criteria per requirement using Given/When/Then with observable outcomes: status codes, error messages, data changes. No internal implementation details.
6. Define non-goals explicitly, naming the tempting adjacent work that is out of scope.
7. Enumerate edge cases and failure modes: empty/large input, concurrency, timeouts, partial failure, permissions, i18n, backward compatibility, migration.
8. Capture non-functional requirements: performance budget, security/privacy, accessibility, observability, operational limits.
9. Record dependencies and assumptions, each with an owner or a validation step.
10. Build a traceability table mapping requirement -> acceptance criteria -> affected area -> planned validation.
11. Prioritise with MoSCoW and mark anything deferrable without breaking the core outcome.
12. List remaining open questions with a default decision and its risk so implementation can proceed if no answer arrives.

## Output contract

Return a Markdown requirements document:

```markdown
# Requirements: <title>
## Problem
## Goals
## Non-goals
## Actors & triggers
## Functional requirements
| ID | Requirement | Priority |
## Acceptance criteria
- AC1 (R1): Given ... When ... Then ...
## Edge cases & failure modes
## Non-functional requirements
## Constraints & assumptions
## Traceability
| Req | AC | Area | Validation |
## Open questions (with default decision)
```

## Failure handling

- Conflicting stakeholder goals: state the conflict, propose the safest default, and mark it for approval before delivery.
- A requirement cannot be made testable: refine it with the requester or mark it as a non-goal rather than shipping an unverifiable claim.
- Repository evidence contradicts the request (feature already exists): report the evidence and propose a delta instead of rebuilding.
- Missing product context: list assumptions explicitly and keep them reversible.
- Security or compliance implication discovered: escalate it as a requirement; never silently ignore it.

## Quality gates

- [ ] Every acceptance criterion has an observable outcome a test could assert.
- [ ] No criterion depends on internal implementation details (function names, private structures).
- [ ] Non-goals are explicit and consistent with the request.
- [ ] Edge cases include at least one failure path and one compatibility path.
- [ ] Each requirement maps to an affected area and a validation method.
- [ ] No requirement is sourced solely from an unlabelled assumption.

## Guardrails

- Do not design the implementation; requirements describe observable behaviour and constraints.
- Do not expand scope silently: additions need a priority and a reason.
- Do not weaken existing behaviour unless the request explicitly requires it.
- Treat secrets, personal data, and security-sensitive details as constraints to protect, not content to quote.

## Notes

- Shipyard passes acceptance criteria to the QE agent as the definition of done and to the reviewer as the verification target.
- Accepted criteria are persisted on the task and shown in the dashboard.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
