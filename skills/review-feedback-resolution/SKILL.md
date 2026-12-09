---
name: review-feedback-resolution
description: "Understand and address pull request review comments: classify actionable requests, implement corrections, re-run relevant tests, push updates, and reply to each comment. Use in the autonomous PR review loop or when a reviewer requests changes."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: delivery
  tags:
    - "review-feedback"
    - "pull-request"
    - "iteration"
    - "comments"
    - "collaboration"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "review comments"
    - "PR diff and branch"
    - "test evidence"
    - "iteration budget"
  outputs:
    - "updated commits"
    - "replies per comment"
    - "re-run test evidence"
    - "resolution summary"
    - "escalations"
  prerequisites:
    - "Read access to review comments and CI status."
    - "A workspace on the PR branch."
    - "Permission to push updates."
    - "A bounded iteration budget (max rounds)."
  dependencies:
    - "code-review"
    - "test-execution"
    - "pr-management"
  allowedTools:
    - "read"
    - "search"
    - "write"
    - "shell"
    - "git"
    - "git-host-api"
---

# Review Feedback Resolution

Close the loop between reviewers and implementation. Feedback must be triaged, addressed with evidence, and answered per comment — not silently ignored or blindly applied.

## When to use this skill

- A PR/MR has review comments requesting changes or asking questions.
- CI or a reviewer reported issues after the first implementation.
- The autonomous review loop needs to iterate until the PR is ready for human approval.
- A reviewer disagrees with an implementation decision.

## Prerequisites

- Read access to review comments and CI status.
- A workspace on the PR branch.
- Permission to push updates.
- A bounded iteration budget (max rounds).

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `comments` | yes | Review comments with author, path, line, and thread state. |
| `branch` | yes | PR branch and base branch with the current diff. |
| `budget` | no | Maximum iterations and retry limits before escalation. |

## Workflow

1. Fetch all review comments, including outdated and resolved threads. Record author, file, line, and thread ID.
2. Classify each comment: actionable change request, question, nit/style, already addressed, or disagreement/design discussion.
3. Group related comments and identify conflicting requests. Ask one consolidated clarifying question only when genuinely blocked.
4. For each actionable request: read the surrounding code, decide the correct change, and implement it. Do not blind-apply suggestions that would break behaviour.
5. For questions: answer concisely with evidence (code reference, test, or documentation).
6. For nits: apply if trivial and consistent with repository conventions; otherwise reply with the reason and let the reviewer decide.
7. For disagreements: restate the trade-off, cite evidence, and propose a path; escalate to a human if unresolved after one exchange.
8. Run the relevant tests and checks after the changes. Add tests for behaviour changed in response to feedback.
9. Commit with a clear message referencing the review, push, and verify the new CI run starts.
10. Reply to each comment individually: what changed, where (commit SHA), and how it was verified. Mark threads resolved where supported.
11. Summarise the iteration: comments addressed, deferred, or escalated. Check the iteration budget; if exhausted, stop and escalate with the remaining items.
12. Re-fetch comments to confirm no new feedback was added during the iteration; repeat within budget.

## Output contract

Return:

```json
{
  "iteration": 1,
  "comments": [
    {"id": "...", "classification": "actionable|question|nit|addressed|disagree", "status": "fixed|answered|deferred|escalated", "commit": "abc123", "reply": "..."}
  ],
  "changes": ["src/cart.ts: added empty guard"],
  "validation": [{"command": "npm test", "result": "118 passed"}],
  "remaining": [],
  "escalations": [],
  "nextAction": "continue|ready_for_human|blocked"
}
```

## Failure handling

- Comments are ambiguous: ask one specific question and mark the item blocked; do not guess and churn the diff.
- Conflicting review comments: present the conflict to the reviewers and implement neither until resolved.
- Feedback requires a change outside the PR scope: reply with the rationale, propose a follow-up issue, and keep the PR focused.
- Tests fail after addressing feedback: fix the regression before replying; do not mark comments resolved.
- Iteration budget exhausted: stop, summarise open items with owners, and escalate. Never loop indefinitely.
- Reviewer requests something unsafe (disable validation, expose secrets): refuse, explain the risk, and escalate.

## Quality gates

- [ ] Every comment has a disposition (fixed, answered, deferred, escalated).
- [ ] Actionable changes are backed by tests and a green relevant suite.
- [ ] Replies reference the commit and evidence.
- [ ] No unrelated changes were introduced while addressing feedback.
- [ ] Deferred items have a follow-up issue or explicit reviewer agreement.
- [ ] Loop termination respects the configured budget.

## Guardrails

- Do not mark comments resolved without addressing or explicitly deferring them.
- Do not argue repeatedly; one evidence-based exchange then escalate.
- Do not force-push over reviewed history without approval.
- Do not apply unsafe suggestions even if a reviewer asks.

## Notes

- Shipyard runs this as a bounded loop after PR creation, default max 4 iterations, then escalates to the human reviewer.
- Each iteration is recorded in the task timeline with the comments and replies.


## Bundled resources

- `scripts/fetch-review-comments.sh` — Fetches PR/MR review comments and metadata via gh or glab.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
