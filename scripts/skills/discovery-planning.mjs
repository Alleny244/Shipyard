const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'requirements-analysis',
    title: 'Requirements Analysis',
    description:
      'Convert a request into testable implementation requirements with acceptance criteria, non-goals, constraints, edge cases, and traceability. Use after issue analysis when work must be scoped before planning or coding.',
    category: 'engineering-discovery',
    tags: ['requirements', 'acceptance-criteria', 'scope', 'user-stories', 'edge-cases'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Produce requirements that can be implemented and independently verified. Each acceptance criterion must be a concrete pass/fail check so the QE and reviewer agents can validate the change without re-interpreting the request.',
    whenToUse: [
      'A feature, enhancement, or behaviour change needs scope and acceptance criteria before implementation.',
      'A bug fix needs a precise expected-behaviour statement and regression conditions.',
      'Stakeholders disagree about scope, or the request contains implicit requirements.',
      'You must define non-goals and constraints to prevent scope creep.',
    ],
    prerequisites: [
      'An issue analysis or equivalent problem statement.',
      'Knowledge of the affected components (run repository exploration if needed).',
      'Optional: a requester or product owner available to resolve blocking ambiguity.',
    ],
    inputs: ['issue analysis', 'repository profile', 'existing behaviour and constraints'],
    inputSpecs: [
      { name: 'analysis', required: true, description: 'Structured issue analysis, or the raw request if analysis is unavailable.' },
      { name: 'repositoryProfile', required: false, description: 'Architecture, conventions, and risk areas to ground feasibility.' },
      { name: 'constraints', required: false, description: 'Deadlines, compatibility windows, API contracts, performance budgets, compliance rules.' },
    ],
    outputs: ['requirements document', 'numbered acceptance criteria', 'non-goals', 'edge cases', 'traceability matrix'],
    allowedTools: ['read', 'search'],
    dependencies: ['issue-analysis'],
    workflow: [
      'Start from the problem statement, not a proposed solution. Keep the requester’s goal separate from the implementation idea.',
      'Identify actors and triggers: who or what initiates the behaviour, under which conditions.',
      'Write user stories only where they add clarity: "As <actor>, I want <capability> so that <outcome>".',
      'Derive functional requirements. Number them (R1, R2, ...) and make each independently testable.',
      'Write acceptance criteria per requirement using Given/When/Then with observable outcomes: status codes, error messages, data changes. No internal implementation details.',
      'Define non-goals explicitly, naming the tempting adjacent work that is out of scope.',
      'Enumerate edge cases and failure modes: empty/large input, concurrency, timeouts, partial failure, permissions, i18n, backward compatibility, migration.',
      'Capture non-functional requirements: performance budget, security/privacy, accessibility, observability, operational limits.',
      'Record dependencies and assumptions, each with an owner or a validation step.',
      'Build a traceability table mapping requirement -> acceptance criteria -> affected area -> planned validation.',
      'Prioritise with MoSCoW and mark anything deferrable without breaking the core outcome.',
      'List remaining open questions with a default decision and its risk so implementation can proceed if no answer arrives.',
    ],
    outputContract:
      'Return a Markdown requirements document:\n\n```markdown\n# Requirements: <title>\n## Problem\n## Goals\n## Non-goals\n## Actors & triggers\n## Functional requirements\n| ID | Requirement | Priority |\n## Acceptance criteria\n- AC1 (R1): Given ... When ... Then ...\n## Edge cases & failure modes\n## Non-functional requirements\n## Constraints & assumptions\n## Traceability\n| Req | AC | Area | Validation |\n## Open questions (with default decision)\n```',
    failureHandling: [
      'Conflicting stakeholder goals: state the conflict, propose the safest default, and mark it for approval before delivery.',
      'A requirement cannot be made testable: refine it with the requester or mark it as a non-goal rather than shipping an unverifiable claim.',
      'Repository evidence contradicts the request (feature already exists): report the evidence and propose a delta instead of rebuilding.',
      'Missing product context: list assumptions explicitly and keep them reversible.',
      'Security or compliance implication discovered: escalate it as a requirement; never silently ignore it.',
    ],
    qualityGates: [
      'Every acceptance criterion has an observable outcome a test could assert.',
      'No criterion depends on internal implementation details (function names, private structures).',
      'Non-goals are explicit and consistent with the request.',
      'Edge cases include at least one failure path and one compatibility path.',
      'Each requirement maps to an affected area and a validation method.',
      'No requirement is sourced solely from an unlabelled assumption.',
    ],
    guardrails: [
      'Do not design the implementation; requirements describe observable behaviour and constraints.',
      'Do not expand scope silently: additions need a priority and a reason.',
      'Do not weaken existing behaviour unless the request explicitly requires it.',
      'Treat secrets, personal data, and security-sensitive details as constraints to protect, not content to quote.',
    ],
    notes: [
      'Shipyard passes acceptance criteria to the QE agent as the definition of done and to the reviewer as the verification target.',
      'Accepted criteria are persisted on the task and shown in the dashboard.',
    ],
  },

  {
    name: 'implementation-planning',
    title: 'Implementation Planning',
    description:
      'Create a dependency-ordered implementation plan with file-level tasks, validation steps, risks, and rollback. Use after requirements analysis and repository exploration, before any code is written.',
    category: 'engineering-discovery',
    tags: ['planning', 'tasks', 'risk', 'sequencing', 'validation'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Translate requirements and repository context into a plan that can be executed, resumed, and reviewed step by step. A good plan names the files, the order, the validation for each step, and the point of no return.',
    whenToUse: [
      'A non-trivial change needs sequencing across files, packages, or repositories.',
      'Multiple agents or engineers will execute parts of the work.',
      'The change carries migration, compatibility, or rollout risk.',
      'You need an approval gate before implementation.',
    ],
    prerequisites: [
      'Requirements with acceptance criteria, or an explicit statement that planning is exploratory.',
      'Repository profile with build/test commands and architecture map.',
      'Known constraints: compatibility, deadlines, review requirements.',
    ],
    inputs: ['requirements', 'repository profile', 'constraints', 'validation commands'],
    inputSpecs: [
      { name: 'requirements', required: true, description: 'Functional requirements, acceptance criteria, non-goals.' },
      { name: 'profile', required: true, description: 'Repository profile: modules, commands, conventions, risks.' },
      { name: 'constraints', required: false, description: 'Branching rules, release windows, permissions, review requirements.' },
    ],
    outputs: ['execution plan', 'ordered tasks', 'validation matrix', 'risks and mitigations', 'rollback plan'],
    allowedTools: ['read', 'search', 'shell'],
    dependencies: ['repository-exploration', 'requirements-analysis'],
    workflow: [
      'State the objective in one sentence and list the acceptance criteria the plan must satisfy.',
      'Choose the implementation approach. If several are viable, document 2–3 options with trade-offs and recommend one with a reason.',
      'Identify every file or module to create, modify, or delete. Read enough of each to confirm feasibility.',
      'Break work into small tasks, each independently reviewable and testable. For each: files, change description, depends-on, validation, agent role.',
      'Order tasks by dependency and risk: foundations and interfaces first, integration last. Put irreversible steps late.',
      'Define the validation matrix: which command or test proves each acceptance criterion, and which tests must pass to avoid regressions.',
      'Identify risks with likelihood/impact and a concrete mitigation, including compatibility, migration, performance, security, and rollout.',
      'Define the rollback or recovery path: revert commit, feature flag, migration down, or forward fix.',
      'Identify required approvals and permission gates: push, merge, production deploy, dependency upgrade.',
      'Estimate effort in relative units and flag unknown-unknowns that could invalidate the estimate.',
      'Define completion criteria: all acceptance criteria verified, required checks green, findings resolved, docs updated.',
      'Self-review the plan against the requirements and remove work that does not trace to a requirement.',
    ],
    outputContract:
      'Return the plan as JSON (see references/plan-template.md):\n\n```json\n{\n  "objective": "...",\n  "summary": "...",\n  "approach": "...",\n  "alternatives": [{"option": "...", "tradeoffs": "..."}],\n  "steps": [\n    {"id": "s1", "title": "...", "description": "...", "agentRole": "developer",\n     "skills": ["feature-development"], "dependsOn": [], "maxAttempts": 2,\n     "files": ["src/x.ts"], "validation": ["npm test -- x"]}\n  ],\n  "risks": [{"risk": "...", "likelihood": "medium", "impact": "high", "mitigation": "..."}],\n  "validation": {"commands": ["npm test"], "criteria": ["AC1 ..."]},\n  "rollback": "...",\n  "openQuestions": []\n}\n```',
    failureHandling: [
      'Requirements are not testable: stop and return to requirements analysis rather than planning unverifiable work.',
      'A file or module referenced by the request does not exist: report the mismatch and propose the closest correct location.',
      'Plan exceeds the task budget: split into phases and deliver the smallest end-to-end valuable slice first.',
      'A high-risk irreversible step cannot be made reversible: require explicit approval and define a backup/restore step.',
      'Validation command is missing: add a task to establish it and state that validation is provisional until it exists.',
      'A cross-repository dependency is unowned: escalate with a coordination plan rather than assuming access.',
    ],
    qualityGates: [
      'Every plan step traces to a requirement or an explicitly justified enabling task.',
      'Every acceptance criterion has at least one planned validation.',
      'Dependencies between steps are acyclic and correctly ordered.',
      'No step mixes unrelated refactoring with behaviour change.',
      'Risks have mitigations, not just labels.',
      'Rollback is possible for every irreversible change.',
      'The plan names real files verified during exploration.',
    ],
    guardrails: [
      'Do not start implementation while producing the plan.',
      'Do not plan to disable, skip, or weaken existing tests.',
      'Do not plan secret reads, destructive commands, or production changes without an approval gate.',
      'Keep each step executable by an agent: it must have enough context to stand alone.',
    ],
    notes: [
      'Shipyard persists this plan, renders steps in the execution timeline, and can pause for approval.',
      'Step `agentRole` must be one of product, architect, developer, qe, reviewer, ci, documentation, release.',
    ],
    files: [
      {
        path: 'references/plan-template.md',
        description: 'Fill-in plan template with validation, risk, and rollback sections.',
        content: `# Implementation plan template

## Objective
<one sentence>

## Approach
<chosen approach and why>

## Alternatives
| Option | Pros | Cons | Decision |
| --- | --- | --- | --- |

## Steps

| # | Step | Files | Depends on | Agent role | Validation |
| --- | --- | --- | --- | --- | --- |
| 1 | | | | developer | |

For each step also record: description, max attempts, rollback if applicable.

## Validation matrix

| Acceptance criterion | Validation (command/test) | Expected evidence |
| --- | --- | --- |

## Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |

## Rollback
<revert / feature flag / migration down / forward fix>

## Approvals required
- [ ] plan approval (if autonomy requires)
- [ ] push / PR creation
- [ ] merge / deploy

## Completion criteria
- [ ] all acceptance criteria verified
- [ ] required checks green
- [ ] review findings resolved
- [ ] docs/changelog updated
`,
      },
    ],
  },
];
