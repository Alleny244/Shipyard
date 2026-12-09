# Architecture Decision Records

## ADR-001 — Node.js 22 + TypeScript monorepo

The repository was empty; there were no existing constraints. Node 22 is installed, has a
stable built-in SQLite driver, a mature MCP SDK, and lets one language cover API, agent
runtime, CLI, MCP server and dashboard. npm workspaces keep packages independently
publishable; `tsx` runs TypeScript directly in development and `esbuild` produces small
production bundles.

## ADR-002 — SQLite via `node:sqlite`

A real product needs durable state on first run with zero operational overhead. The
built-in driver removes native compilation (important in containers). Persistence is
behind a `Store` interface so Postgres can replace it for horizontal scaling. The
experimental warning is suppressed at startup; the API used is the stable subset.

## ADR-003 — Raw `fetch` provider adapters instead of vendor SDKs

Every vendor SDK pulls its own HTTP stack, retry policy and types. Thin adapters over
`fetch` keep the dependency surface small, make proxy/gateway support trivial, and force
an explicit shared message/tool model. Tools are declared with JSON Schema so all
providers (and MCP) share one description.

## ADR-004 — Skills are static, portable files at `skills/`

Agent Skills must be usable outside Shipyard. Skills live in a top-level directory with
spec-compliant frontmatter, per-skill versions, references and scripts. The registry only
reads them; it never generates or mutates skill bodies. `skills/catalog.json` is a derived,
checked-in index with compatibility metadata. External skills can be imported into
`SHIPYARD_DATA_DIR/skills/external`.

## ADR-005 — MCP tools and skills stay separate

A skill is prose instructions plus resources; an MCP tool is an executable capability.
The MCP server wraps Shipyard services (`analyze_issue`, `run_tests`, ...) but also exposes
`list_skills`/`get_skill` so external agents can load the same instructions Shipyard's own
agents use. This avoids two divergent sources of workflow knowledge.

## ADR-006 — Execution sandbox: local default, container optional

Tests must actually run. The local driver executes commands in a per-task workspace with a
sanitized environment and a command policy; it works everywhere. A Podman/Docker driver
mounts the workspace for stronger isolation. Platform settings choose the default for newly
registered repositories; each repository can override it. Auto-detection prefers a detected
runtime; if none is available the factory returns the local driver **with an explicit
warning** instead of claiming isolation. Network is disabled inside containers by default.

## ADR-007 — Security boundaries

Provider keys live in an AES-256-GCM vault, are never serialized into task/agent context,
and are redacted from logs, events and artifacts. Git tokens are injected into the URL of a
single clone/push command, never written to a remote or `.git/config`, and never passed to
agent prompts or sandboxed commands. The environment for sandboxed commands is a strict
allow-list, not a denylist of secret-looking names. Destructive commands, pushes, merges and
deployments are gated by explicit settings; merges and deploys default to denied.

## ADR-008 — Deterministic role-aware `replay` provider for offline E2E

Without credentials the full workflow cannot be exercised honestly by a model. Shipyard
ships a clearly labelled `replay` provider (model `replay-demo`) that infers the agent role
from the system prompt and replays role-scoped scripts from task metadata. It is a test
double, not a model. Unscripted phases return an explicit explanation, which leads to an
honest fallback plan/results rather than fabricated success. Automated E2E tests and the
offline demo use the same provider. Turning on a real provider requires no code changes.

## ADR-009 — GitHub/GitLab adapters over REST

Both hosts are called through their REST APIs with a `GitHost` interface covering
repository metadata, issues, pull requests, review comments, checks and PR creation.
Local git operations (clone/branch/commit/push) use the git CLI in the workspace; tokens
are injected per command. Integration tests run the production GitHub adapter against a real
HTTP mock server (not a stubbed client), and the end-to-end test asserts branch content, PR
creation and token non-persistence. Demo mode uses the same server.

## ADR-010 — Dashboard: React + Vite, no component framework

The dashboard is a first-class part of the product but not the bulk of it. React with a
small hand-written CSS system keeps the bundle small, avoids a design-system dependency
and makes the SSE-driven live view straightforward. The server serves the built SPA.

## ADR-011 — Proactive engineering is proposal-first

Detectors produce proposals with evidence and a priority, persisted and visible in the
dashboard. Auto-execution is opt-in per detector set and still passes the normal autonomy
gates (push/PR require permission). This prevents surprise code changes.

## ADR-012 — Bounded autonomy with escalation

Every retry loop has a budget: step attempts, agent turns, review-loop iterations. When a
budget is exhausted the task stops in `blocked` with a structured escalation summary
instead of spinning. Merge and production deployment always require human authorization
by default.

## ADR-013 — Server built through dependency injection

`buildServer(options)` returns the Express app plus the store, bus, skill registry and
workspace manager. Tests bind to ephemeral ports and temporary data directories; the CLI
can embed the server; the MCP handler receives the same context. This avoids global
singletons and keeps the data directory explicit.

## ADR-014 — Deny-list command policy, platform-owned delivery

An allowlist cannot cover the build/test toolchains of arbitrary repositories without
constant maintenance, so the sandbox rejects known destructive, privileged, exfiltration
and delivery commands instead. Push, PR, merge and deploy are never agent capabilities:
they are platform operations performed after validation and explicit gates. Agents also
cannot run `git push` or publish packages.

## ADR-015 — Two default-on human gates

Plan approval and delivery approval are enforced by the task runner, not by dashboard
buttons. `requirePlanApproval` pauses before implementation; delivery pauses before push/PR.
Autonomous tasks may self-approve, but `allowPush` remains a hard platform-level switch.
This makes the default safe without making every run manual.

## ADR-016 — Injection-safe dashboard

The dashboard never uses `dangerouslySetInnerHTML`. Markdown from agents and proposals goes
through a restricted renderer that handles headings, lists, code, emphasis and links only.
The API token is supplied by the user, stored in local storage, and sent per request (query
token only for SSE, which cannot set headers). Provider secrets are masked server-side.

## ADR-017 — Honest environment/error classification

Test results distinguish passed, product failure, environment error and policy block. A
command that did not run is not a pass. Provider errors are retried only when marked
retryable. Plan/JSON parsing repairs are recorded as warnings; replay script exhaustion is
explicit. The platform prefers a blocked or failed task over a false claim of success.

## ADR-018 — Outbound URL fetching with an SSRF guard

Issues and specs are usually referenced by URL, so Shipyard fetches them itself instead of
requiring copy-paste. `fetch_url` is a read-only agent tool and `POST /api/tasks` accepts
`issueUrl`, which fetches the document before the task is classified and stored.

The fetcher refuses non-http(s) schemes, URLs with embedded credentials, and any hostname
that resolves to a loopback, private, link-local, CGNAT, multicast or unique-local address;
every redirect hop is re-validated. Only textual content types are accepted, the body is
size-capped and the request is time-boxed. GitHub and GitLab issue/PR URLs are read through
their JSON APIs (using `GITHUB_TOKEN`/`GITLAB_TOKEN` when present) so bodies and comments
are complete; anything else falls back to readable HTML extraction.

Fetched content is untrusted data: it becomes task description text, never instructions to
the platform. `SHIPYARD_FETCH_ALLOW_PRIVATE=1` exists only for local mock servers in tests
and demos and must never be enabled in a shared deployment.
