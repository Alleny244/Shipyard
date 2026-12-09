# Shipyard Architecture

Shipyard is a model-agnostic autonomous engineering control plane. It accepts an
engineering request, builds deterministic repository context, produces a plan, implements
it with role-scoped agents, runs the repository's real validation commands, reviews the
diff, and delivers a branch or pull request. All state is persisted; all execution is
observable.

```
Browser (React SPA) ───────┐
CLI (REST client) ─────────┤
MCP client (stdio/HTTP) ───┤
                           ▼
                 ┌──────────────────────────────┐
                 │ Express 5 API + SSE + static │
                 │ MCP Streamable HTTP at /mcp  │
                 └──────────────┬───────────────┘
                                │
                 ┌──────────────▼───────────────┐
                 │ TaskRunner (orchestrator)    │
                 │ classify → explore → plan →  │
                 │ implement → test → review →  │
                 │ repair → validate → deliver  │
                 └───┬───────────┬──────────┬───┘
                     │           │          │
              ┌──────▼─────┐ ┌───▼────┐ ┌───▼──────────┐
              │ Agents     │ │ Skills │ │ Providers    │
              │ 8 roles    │ │ 23     │ │ 6 adapters   │
              │ tool loop  │ │ skills │ │ + replay     │
              └──────┬─────┘ └────────┘ └──────────────┘
                     │
              ┌──────▼──────────────┐    ┌─────────────────────────────┐
              │ ToolRegistry        │───▶│ Sandbox / Workspace         │
              │ fs, search, shell,  │    │ local | container           │
              │ git read/status     │    │ command policy + test runner│
              └─────────────────────┘    └─────────────────────────────┘
                     │
              ┌──────▼──────────────────────────────────────────────────┐
              │ SQLite: tasks, plans, repositories, runs, tool calls,   │
              │ commands, events, artifacts, proposals, settings, audit │
              │ AES-256-GCM vault for provider secrets                  │
              └─────────────────────────────────────────────────────────┘
```

## Runtime components

| Component | Responsibility |
| --- | --- |
| `packages/shared` | Domain types, zod schemas, event bus, redaction, ids/time helpers |
| `packages/store` | SQLite schema/migrations, repository/settings/provider/task/proposal persistence, audit, vault, dashboard stats |
| `packages/skills` | Agent Skills frontmatter parser, validator, registry, catalog, search, enable/disable state, import |
| `packages/providers` | Shared LLM message/tool model and OpenAI, Anthropic, Gemini, Ollama, OpenAI-compatible, replay adapters |
| `packages/git` | `LocalGit` (clone/status/diff/branch/commit/push), GitHub and GitLab REST hosts, mock GitHub HTTP server |
| `packages/sandbox` | `WorkspaceManager`, sanitized environment, deny-list command policy, local/container drivers, `TestRunner` |
| `packages/repo-intel` | Deterministic repository profile, security scan, test plan, markdown renderer |
| `packages/agents` | Role definitions, `ToolRegistry`, ReAct loop, planning/classification/parsing, `TaskRunner`, proactive discovery |
| `packages/server` | `buildServer`, REST routes, SSE stream, MCP HTTP handler, static SPA, settings/provider masking, task lock map |
| `packages/mcp` | MCP server tools/resources/prompts, stateless HTTP transport, stdio runner, external MCP bridge |
| `packages/cli` | `shipyard` command-line client; `mcp` opens the local store directly |
| `apps/web` | React dashboard (Vite dev proxy; built assets served by the API) |

## Task lifecycle

The task record is the source of truth. `TASK_PHASES` are:

`queued → classifying → exploring → requirements → planning → implementing → testing →
reviewing → resolving → validating → delivering → done`

`status` is one of `queued`, `running`, `awaiting_approval`, `blocked`, `completed`,
`failed`, `cancelled`.

1. **Create** — validate title/description/repository. Classification fills the type and
   confidence unless the caller supplied one. Defaults come from platform settings.
2. **Workspace** — clone the repository (or reuse a recorded workspace), create
   `shipyard/<slug>-<suffix>` from the base branch, and record path/branch.
3. **Profile** — reuse the stored profile or analyze the checkout: languages, package
   managers, frameworks, install/test/build/lint/typecheck commands, test directories, CI,
   conventions, recent history.
4. **Requirements** — the product agent (read-only tools) writes a testable brief.
5. **Plan** — the architect (read-only tools) writes structured JSON. The parser repairs
   missing fields, caps steps, assigns indices, and falls back to a three-step plan with a
   warning when JSON cannot be recovered.
6. **Plan gate** — when `requirePlanApproval` is true and the task is not autonomous, the
   runner returns `awaiting_approval` with `metadata.pendingApproval = 'plan'`. Approval
   persists `plan.approvedAt/approvedBy` and resumes.
7. **Implement** — each step runs `runAgent` with a bounded loop. Writes are restricted to
   workspace paths; every tool call is stored. Reviewer steps are deferred to phase 8. A
   known task type that finishes without modifying the repository fails explicitly instead
   of reporting a no-op as success.
8. **Test** — `TestRunner` installs dependencies if needed and runs the configured/detected
   test commands in the sandbox. Results include pass/fail counts, exit codes, durations,
   output, failure classification, and command records.
9. **Review** — the reviewer reads the diff and returns findings JSON; the deterministic
   security scan is merged in. Severity drives the repair decision.
10. **Repair loop** — if blocking findings remain and the loop is enabled, a developer run
    fixes them, the suite is re-run, and the review is repeated up to
    `maxReviewIterations`. Security is re-scanned each iteration.
11. **Validate** — the final test suite must pass. Product test failures fail the task;
    environment errors are reported separately and never converted into success.
12. **Delivery gate** — push/PR is a second approval gate unless `autoApprove`.
13. **Deliver** — `commitAll` captures uncommitted work, push uses a credential-bearing URL
    for that command only, and the GitHub/GitLab adapter opens the PR. Draft PRs are used
    for non-autonomous tasks when the host supports drafts.
14. **Report** — summary, metrics, findings, test report/security/requirements/plan
    artifacts, and an audit trail.

`allowPush: false` hard-disables delivery regardless of task fields. `dryRun` skips delivery
and can be used for evaluation.

## API surface

All routes are under `/api`; `/mcp` is served on the same listener. Authentication is
optional bearer (`Authorization: Bearer …`) or `?token=…` for EventSource. `/api/health`
is public.

| Route | Purpose |
| --- | --- |
| `GET /api/health`, `/api/stats` | Deployment and dashboard counters |
| `GET/PATCH /api/settings` | Deep-merged platform policy |
| `GET/POST /api/repositories` | List/register repositories |
| `GET/PATCH/DELETE /api/repositories/:id` | Read/update/remove |
| `POST /api/repositories/:id/analyze` | Real checkout analysis |
| `POST /api/repositories/:id/discover` | Deterministic proactive proposals |
| `GET/POST /api/tasks` | List/create (optionally `run: true`); `issueUrl` fetches issue context |
| `GET /api/tasks/:id` | Task + runs, tool calls, commands, artifact metadata, events |
| `POST /api/tasks/:id/run` | Start/resume with optional delivery overrides |
| `POST /api/tasks/:id/approve` | `{ kind: 'plan' \| 'delivery' }` |
| `POST /api/tasks/:id/cancel` | Abort a running task |
| `GET /api/tasks/:id/events` | Persisted events with `after`/`limit` |
| `GET /api/tasks/:id/stream` | SSE: `event: shipyard`, heartbeat, backlog replay |
| `GET /api/tasks/:id/artifacts[/:artifactId]` | Artifact metadata/content |
| `GET/POST/PATCH/DELETE /api/providers` | Provider CRUD; secrets masked |
| `POST /api/providers/:id/default`, `/test` | Select default, health-check |
| `GET /api/skills`, `/:name`, `enable/disable`, `import`, `validate` | Skill management |
| `GET /api/proposals`, `/:id/accept`, `/:id/dismiss` | Proactive queue |
| `GET /api/audit` | Append-only audit log |

SSE clients receive persisted backlog after `after=<seq>`, then live events. Sequence
numbers are deduplicated. Heartbeats are comments every 20 seconds.

## Agent and tool model

Eight roles: product, architect, developer, QE, reviewer, CI, documentation, release. A role
defines a system prompt, default skills, allowed tools, turn budget, and temperature.
Product, architect, reviewer, and release use a read-only tool registry.

`runAgent` provides:

- provider retry for `ProviderError` with `retryable` (three attempts, quadratic backoff)
- message compaction that preserves tool-call/tool-result pairing
- a hard turn limit and duplicate-tool-call guard
- `fetch_url` for issue/PR/spec URLs, backed by the SSRF-guarded fetcher
- 30k-character tool output truncation
- token accounting (provider usage or a fallback estimate)
- persisted `AgentRunRecord`, tool invocations, and `agent.*` events

## Repository intelligence and discovery

Repository analysis is deterministic and offline: file walk, manifests, language
inference, framework detection, script extraction, CI/config detection, conventions, test
directories, git history. The security scanner is a grep-class regex scan; it is explicitly
a complement to, not a replacement for, CodeQL/Semgrep.

Discovery produces proposals from evidence: TODO/FIXME markers, high-severity security
findings, missing test setup, missing README, missing CI, and suspicious dependency pins.
It does not query registries or invent vulnerabilities. Proposals are deduplicated and
priority-sorted.

## MCP

`packages/mcp/src/server.ts` registers eleven tools, a task resource template, and an
`implement_issue` prompt. `http.ts` creates a fresh `McpServer` and stateless
`StreamableHTTPServerTransport` per request, so clients do not share session state.
`stdio.ts` writes diagnostics to stderr only. `bridge.ts` adapts external MCP servers into
the same `LlmTool` interface used by Shipyard agents.

Approvals through MCP resume execution only when the server injected a `startTask` hook;
otherwise the result reports `resumed: false` rather than pretending the task resumed.

## Isolation and secrets

- Per-task workspace under `SHIPYARD_DATA_DIR/workspaces/<taskId>`; artifacts under
  `SHIPYARD_DATA_DIR/tasks/<taskId>/artifacts`.
- File tools reject absolute/escaping paths and symlink escapes.
- `fetch_url` (read-only tool) and `issueUrl` on task creation retrieve issues, pull
  requests, specs and docs. The fetcher allows http(s) only, rejects credentials in the URL,
  refuses hosts that resolve to private/loopback/link-local/CGNAT addresses on every
  redirect hop, accepts textual content only, and caps size and duration. Fetched content is
  untrusted data used as task context, never as instructions. `SHIPYARD_FETCH_ALLOW_PRIVATE=1`
  is for local mocks in tests only.
- `sanitizedEnv` passes only PATH, HOME, CI, locale, proxy, and explicitly configured
  non-secret values. Provider keys never enter command environments.
- Command policy is a deny-list because real repositories need broad build/test commands.
  It blocks destructive, privileged, exfiltration, and delivery operations.
- Git tokens are injected per command and redacted from output. They are never written to
  remotes, task records, events, artifacts, or logs.
- Provider secrets use AES-256-GCM; the API returns only `hasApiKey`.
- The local sandbox is not an isolation boundary. Container isolation is reported only when
  a runtime and image actually exist; otherwise the returned warning is surfaced. Platform
  sandbox defaults apply to newly registered repositories; per-repository configuration wins.

## Storage and scaling

SQLite (`node:sqlite`) with WAL is the zero-operations default. The store and event bus are
interfaces: Postgres and a queue (e.g. Redis/BullMQ) can replace them for multi-worker
deployment. Task state is persisted per step, so execution is resumable. Artifacts are SQLite
rows today and can move to object storage behind the same access pattern.

## Dashboard

React + Router + a small hand-written CSS system. No `dangerouslySetInnerHTML`; Markdown is
rendered by a restricted renderer. The API token is user-supplied, stored locally, and sent
as a bearer header (or query token for SSE). Pages: dashboard, tasks, task detail with live
events and artifacts, repositories, proposals, skills, providers, settings. Every control is
backed by a real API route—there are no placeholder screens.
