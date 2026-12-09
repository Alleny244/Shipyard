# Shipyard

**An open, model-agnostic control plane for autonomous software engineering.**

Shipyard takes an engineering request, builds real repository context, plans the change,
implements it with role-scoped agents, runs the project's actual test commands, reviews the
diff, and delivers a validated branch or pull request. Every action is persisted, streamed
to the dashboard, and audited. Nothing is reported as passing unless it ran and passed.

- **Real execution** — per-task git workspaces, sanitized command execution, actual test
  results, real commits, pushes, and GitHub/GitLab pull requests.
- **Model-agnostic** — OpenAI, Anthropic, Gemini, Ollama, any OpenAI-compatible gateway, and
  a deterministic offline replay provider for demos and tests.
- **Agent Skills + MCP** — 23 portable `SKILL.md` skills, an MCP server over stdio and
  Streamable HTTP, and a CLI.
- **Live context** — hand a task an issue or pull-request URL; Shipyard fetches the body and
  comments itself (GitHub/GitLab APIs or readable HTML) and uses them as the task context.
- **Deterministic first** — repository analysis, classification, security scan, and
  proactive discovery work without any model configured.
- **Policy-gated** — plan and delivery approvals, push allow-listing, secret isolation, and
  an honest failure/environment-error split.

## Quick start

Requirements: **Node.js ≥ 22.5** (Node 22 LTS recommended), git, and npm.

```bash
npm install

# Offline end-to-end demo: real git, real tests, mock GitHub HTTP API, no model/network.
npm run demo:exit

# Same demo, but leaves the API + dashboard running at http://127.0.0.1:4317
npm run demo
```

`npm run demo` creates a throwaway fixture in `.shipyard-demo/`, fixes an empty-cart bug,
runs `node --test`, commits, pushes to a bare remote, and opens a pull request through the
real GitHub adapter against a local mock API. It then serves the dashboard so you can
inspect the task, event log, artifacts, metrics and delivery.

### Development

```bash
npm run dev        # API on :4317 + Vite dev server on :5173 (proxy to the API)
npm run typecheck
npm test           # 83 tests, including full pipeline and GitHub delivery E2E
```

### Production build

```bash
npm run build      # bundles server + CLI, builds the React dashboard
npm start          # http://127.0.0.1:4317 (API and UI on one port)
```

Set `SHIPYARD_API_TOKEN` before exposing the service beyond localhost. The dashboard asks
for the token and keeps it in browser storage; the CLI reads `SHIPYARD_API_TOKEN`.

## CLI

The CLI is API-first and works against a running Shipyard server.

```bash
npm run shipyard -- status
npm run shipyard -- repos add acme/widgets --path /path/to/checkout
npm run shipyard -- repos analyze <repository-id>
npm run shipyard -- repos discover <repository-id>
npm run shipyard -- task create --title "Fix empty cart total" --description "..." --repo <id> --run
npm run shipyard -- task create --issue-url https://github.com/org/repo/issues/123 --repo <id> --run
npm run shipyard -- task status <task-id> --watch
npm run shipyard -- task logs <task-id> --follow
npm run shipyard -- task approve <task-id> --kind plan
npm run shipyard -- task approve <task-id> --kind delivery
npm run shipyard -- skills list
npm run shipyard -- providers test <provider-id>
npm run shipyard -- mcp
```

Global flags: `--json`, `--url <base>`. Environment: `SHIPYARD_URL`
(default `http://127.0.0.1:4317`), `SHIPYARD_API_TOKEN`, `SHIPYARD_DATA_DIR`.

After `npm run build`, `packages/cli/dist/cli.mjs` can be linked/installed as `shipyard`.

## How a task runs

```
queued → classifying → exploring → requirements → planning
      → [plan approval gate]
      → implementing (steps) → testing → [QE repair] → reviewing
      → [developer repair loop] → validating → [delivery approval gate]
      → delivering → completed | failed | blocked
```

1. **Classify** the request deterministically from title/description (type + confidence).
   When `issueUrl` is supplied the issue, pull request or page is fetched first — title and
   description may then be omitted.
2. **Explore** the repository: clone into an isolated workspace, profile languages,
   frameworks, commands, conventions, CI, tests, and git history.
3. **Requirements** — product agent produces a testable brief; skills are selected by role
   and task type.
4. **Plan** — architect returns structured JSON, repaired defensively if incomplete.
5. **Approve** — if `requirePlanApproval` is set, the task pauses until explicitly approved.
6. **Implement** — developer executes plan steps with a bounded ReAct tool loop.
7. **Test** — the detected/configured test command runs for real; results are classified as
   pass, product failure, environment error, or policy block.
8. **Review** — reviewer reads the actual diff, returns JSON findings; the deterministic
   security scan is included. Blocking findings can trigger a bounded developer repair loop
   followed by re-tests.
9. **Validate** — the final suite must pass; unresolved failures fail the task.
10. **Deliver** — commit, push (only with permission), open a PR/MR through the host adapter;
    delivery approval is a separate gate.

Metrics, tool invocations, commands, agent runs, events, and artifacts are persisted for
every task. The dashboard shows a **File changes** panel with the per-file diff against
the task's base branch (`GET /api/tasks/:id/diff`, `GET /api/tasks/:id/diff?file=…`).

### Agent loop guarantees

Every role runs a bounded tool loop with a per-role turn budget (see
`packages/agents/src/roles.ts`). Two protections keep runs honest:

- **Forced final answer** — if a model exhausts its turn budget without producing a final
  answer, the loop makes a last request with tools removed so the model can only summarize.
  The accumulated evidence is preserved instead of failing the run.
- **Duplicate-call guard** — identical repeated tool calls are refused after three
  attempts, nudging the model to change approach.

## Model providers

Configure providers in the dashboard (**Providers**) or via `POST /api/providers`. API keys
are encrypted at rest with AES-256-GCM and are never returned to clients.

| Kind | Notes |
| --- | --- |
| `openai` | Chat Completions + tool calls |
| `anthropic` | Messages API + tool use |
| `gemini` | Generative Language API |
| `ollama` | Local models, configurable base URL |
| `openai-compatible` | vLLM, LiteLLM, LM Studio, OpenRouter, gateways |
| `replay` | Deterministic test double; not a model. Used by tests/demo |

The default is `replay` / `replay-demo`, so the full product works before credentials are
configured. Switch the default in **Settings** once a real provider is healthy.

## Agent Skills

Skills live in [`skills/`](skills) and conform to the
[Agent Skills](https://agentskills.io/) layout: `SKILL.md` with YAML frontmatter, optional
references and scripts. They are generated from the source definitions in
`scripts/skills/*.mjs`:

```bash
npm run build               # regenerates skills and skills/catalog.json
npm run skills:validate
```

Shipyard validates, lists, enables/disables, imports and searches skills. An imported skill
must have valid frontmatter and lies inside the configured compatibility range.

## MCP

Shipyard exposes its own capabilities as MCP tools over:

- **stdio** — `npm run mcp` (diagnostics go to stderr, stdout is protocol-only)
- **Streamable HTTP** — `POST/GET/DELETE /mcp` on the API server

Tools: `shipyard_list_tasks`, `shipyard_get_task`, `shipyard_create_task`,
`shipyard_approve_task`, `shipyard_list_repositories`, `shipyard_repository_profile`,
`shipyard_list_skills`, `shipyard_get_skill`, `shipyard_list_proposals`,
`shipyard_task_events`, `shipyard_stats`. A `shipyard://tasks/{taskId}` resource and an
`implement_issue` prompt are also registered.

### Calling Shipyard from another AI agent

Three integration levels, with different powers:

| Mode | Start it | The calling agent can | It cannot |
| --- | --- | --- | --- |
| **Skills only** | nothing — point the agent at `skills/` | follow the procedures with its own tools | record tasks, gate approvals, reuse the sandbox |
| **MCP over stdio** | `npm run mcp` | list/create tasks, read repositories, skills, events | start tasks or resume approvals (no runner attached) |
| **MCP over HTTP** | `npm start` or `shipyard serve` → `/mcp` | the above **plus** start tasks and resume approvals | — |

The stdio server opens the SQLite store directly, so it is a read/write view of the
control plane, not the orchestrator. The HTTP endpoint is created by the server, which
injects the task runner; that is the mode to use when an external agent should actually
launch work. In every mode Shipyard's configured provider does the implementation — the
calling agent is the driver, not the coder.

```json
{
  "mcpServers": {
    "shipyard": {
      "type": "http",
      "url": "http://127.0.0.1:4317/mcp",
      "headers": { "Authorization": "Bearer ${SHIPYARD_API_TOKEN}" }
    }
  }
}
```

`npm run dev` (API + Vite with hot reload) is only needed when editing the UI; for agent
use, `npm start` on one port is enough.

`McpToolBridge` can connect external MCP servers and expose their tools to Shipyard agents
(stdio and HTTP transports, per-server error isolation).

## Repository layout

| Path | Purpose |
| --- | --- |
| `packages/shared` | Types, zod schemas, events, redaction, utilities |
| `packages/store` | SQLite persistence, migrations, audit, AES-GCM vault |
| `packages/skills` | Skill parser/validator/registry/catalog |
| `packages/providers` | LLM adapters and replay double |
| `packages/git` | Local git, GitHub, GitLab, mock GitHub HTTP server |
| `packages/sandbox` | Workspace manager, command policy, local/container drivers, test runner |
| `packages/repo-intel` | Deterministic profiling, security scan, test planning |
| `packages/agents` | Agent roles, tool registry, loop, planning, runner, discovery |
| `packages/server` | Express REST API, SSE, MCP HTTP, static dashboard |
| `packages/mcp` | MCP server, HTTP handler, stdio runner, external bridge |
| `packages/cli` | `shipyard` CLI |
| `apps/web` | React + Vite dashboard |
| `tests` | Unit, integration, pipeline, server, MCP, and GitHub delivery E2E |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
[docs/DECISIONS.md](docs/DECISIONS.md).

## Security model

- **Workspace-scoped file tools**; path traversal and symlink escapes are rejected.
- **Outbound URL fetches** are guarded against SSRF: http(s) only, no credentials in the
  URL, private/loopback/link-local/CGNAT hosts refused on every redirect hop, textual
  content types only, size cap and timeout. Fetched content is treated as untrusted data.
- Commands run with a **sanitized environment allow-list**; provider keys and tokens are
  not passed to sandboxed processes.
- A **deny-list** blocks destructive, privileged, delivery, and credential commands. Push,
  PR, merge and deploy are platform operations, never agent shell commands.
- Git tokens are injected into the URL for a single clone/push command and are never written
  to `.git/config`, logs, events, artifacts, or API responses.
- Provider secrets are encrypted at rest and masked in every response.
- The data directory (`.shipyard/`) holds the SQLite store, encrypted keys, `master.key`,
  and per-task workspaces; it is git-ignored and must never be committed or pushed.
- Plan and delivery approval gates are enforced by the runner, not by the UI.
- Container isolation is opt-in and only reported when a runtime actually exists; otherwise
  the warning is surfaced rather than silently claiming isolation.
- Failure reporting distinguishes product failures, environment errors, policy blocks, and
  provider errors. A skipped or blocked command is never counted as a pass.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4317` | API/UI port |
| `HOST` | `127.0.0.1` | Bind address |
| `SHIPYARD_DATA_DIR` | `.shipyard` | SQLite, workspaces, artifacts, external skills |
| `SHIPYARD_API_TOKEN` | unset | Bearer token for all API and MCP routes |
| `SHIPYARD_MASTER_KEY` | generated | Vault key for provider secrets |
| `SHIPYARD_SKILLS_DIR` | `./skills` | Built-in skill directory |
| `GITHUB_TOKEN` / `GITLAB_TOKEN` | unset | Host API/push credentials |
| `GITHUB_API_URL` / `GITLAB_API_URL` | vendor default | Self-hosted or mock host API |
| `SHIPYARD_URL` | `http://127.0.0.1:4317` | CLI API base |
| `SHIPYARD_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `SHIPYARD_FETCH_ALLOW_PRIVATE` | unset | `1` allows fetching private hosts. **Tests/demos only.** |

See [`.env.example`](.env.example).

## Status

This repository is a working, tested implementation of the architecture, not a mockup:
83 tests cover git delivery, sandbox policy, repository intelligence, provider adapters,
Agent Skills, outbound URL fetching, the task runner, server API, MCP, and an end-to-end
GitHub delivery. Merging and deployment remain intentionally unimplemented and
permission-gated.
