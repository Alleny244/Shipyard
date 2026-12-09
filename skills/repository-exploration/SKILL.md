---
name: repository-exploration
description: "Map an unfamiliar repository: structure, languages, dependencies, build and test commands, architecture, conventions, CI, and risk areas. Use before planning or changing code in a repository you have not fully profiled, and whenever you need canonical build or test commands."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: engineering-discovery
  tags:
    - "repository"
    - "architecture"
    - "dependencies"
    - "conventions"
    - "onboarding"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "workspace path"
    - "target revision or branch"
    - "optional focus area"
  outputs:
    - "repository profile"
    - "canonical commands"
    - "architecture summary"
    - "conventions"
    - "risk areas"
  prerequisites:
    - "A local checkout at the target revision, or the ability to clone it."
    - "Read access to CI configuration, docs, and git history."
    - "Optional: issue/PR history for related-work discovery."
  dependencies: []
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "git-history"
---

# Repository Exploration

Build a factual dossier of how a repository is organised and how it is built, tested, and contributed to. Shipyard never generates code without this context: conventions discovered here are reused by every downstream agent.

## When to use this skill

- Starting work in a repository or subdirectory you have not explored.
- You need the canonical install, build, test, lint, and typecheck commands.
- You must locate the components affected by a request.
- You need project conventions: naming, formatting, commit style, branch names, PR expectations.
- You are evaluating impact across packages in a monorepo or across repositories.

## Prerequisites

- A local checkout at the target revision, or the ability to clone it.
- Read access to CI configuration, docs, and git history.
- Optional: issue/PR history for related-work discovery.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `workspace` | yes | Absolute path to the repository checkout. |
| `focus` | no | Symbol, route, package, or task description to focus the exploration. |
| `depth` | no | `quick` for layout and commands, `full` for architecture and conventions. |

## Workflow

1. Inventory the repository: top-level layout, file count, size, monorepo workspaces, vendored directories, generated code.
2. Detect languages by file extension and byte share. Mark generated and vendored code so it is never edited.
3. Read manifests (`package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `pom.xml`, `build.gradle`, `Gemfile`, `composer.json`) and lockfiles.
4. Determine package manager(s) and build system(s) from manifests, lockfiles, and CI configuration.
5. Find canonical commands: install, build, test, lint, typecheck, security scan. Prefer project-declared scripts; record where each came from.
6. Identify test frameworks, test directories, fixtures, and how integration/E2E suites are selected. Note commands that need services or credentials.
7. Locate entry points: application main files, package exports, HTTP routes, CLIs, workers, scheduled jobs.
8. Map architecture: major modules, dependency direction, boundaries, shared utilities, configuration and feature-flag systems.
9. Extract conventions: formatter/linter config, naming, error handling, logging, result types, import style, test patterns. Quote concrete examples with file paths.
10. Read contribution docs (`CONTRIBUTING.md`, `docs/`, PR templates) and CI workflows to learn required checks.
11. Inspect git history: default branch, recent commits, message style, branch prefixes, top authors, recently churned and hot-fix-heavy files.
12. Search related issues and pull requests for the focus area when a tracker is available.
13. Identify risk areas: migrations, auth, payments, public API surfaces, data deletion, concurrency, previously reverted changes.
14. Produce the repository profile and a short architecture summary a new engineer could use on day one.

## Output contract

Return a JSON profile:

```json
{
  "repoName": "...",
  "languages": [{"name": "TypeScript", "files": 120, "pct": 82}],
  "packageManagers": ["npm"],
  "buildSystems": ["vite"],
  "testFrameworks": ["vitest"],
  "commands": {
    "install": {"command": "npm ci", "source": "CI workflow", "confidence": 0.95},
    "build": {"command": "npm run build", "source": "package.json", "confidence": 0.9},
    "test": {"command": "npm test", "source": "package.json", "confidence": 0.9}
  },
  "sourceDirs": ["src"],
  "testDirs": ["tests"],
  "entryPoints": ["src/index.ts"],
  "architectureSummary": "...",
  "conventions": {"formatters": ["prettier"], "commitStyles": ["conventional"], "notes": ["..."]},
  "contributionGuidelines": ["CONTRIBUTING.md: run npm test before opening a PR"],
  "ciFiles": [".github/workflows/ci.yml"],
  "riskAreas": ["src/auth/**"],
  "patterns": ["handlers return Result<T,E> instead of throwing"],
  "git": {"branch": "main", "commitCount": 1200, "recentCommits": []},
  "analyzedAt": "ISO-8601"
}
```

## Failure handling

- Workspace is empty or missing: stop and report the path; never fabricate a profile.
- No tests detected: record `test` as null, list observable alternatives (lint, typecheck, build), and flag the test gap as a risk.
- Commands cannot run because of missing services or credentials: document the prerequisite instead of marking validation as passed.
- Huge monorepo: profile the relevant workspace first, then the root; record what was skipped.
- Conflicting signals (multiple lockfiles, old and new build systems): report both and prefer the one CI uses, citing evidence.
- Fork with diverged history: note upstream/default branch divergence before recommending a base branch.

## Quality gates

- [ ] Every command in the profile was found in a file or CI config, with its source recorded.
- [ ] The architecture summary names real directories and modules.
- [ ] Generated and vendored directories are identified and marked read-only.
- [ ] Conventions are supported by at least one concrete file reference.
- [ ] Test commands distinguish fast unit tests from integration/E2E tests that need services.
- [ ] Risk areas are specific paths or subsystems, not generic warnings.

## Guardrails

- Do not install dependencies or modify files; use the bundled scan script for a read-only first pass.
- Do not read or print `.env` files, credentials, or private keys.
- Do not assume a framework convention without evidence from config or code.
- Never profile `node_modules`, `.git`, or build output.

## Notes

- Run `scripts/repo-scan.sh <path>` for a fast, offline first pass. It prints manifests, languages, commands, CI files, recent commits, and TODO hotspots.
- Shipyard persists the profile and injects it into every agent prompt for the task.


## Bundled resources

- `scripts/repo-scan.sh` — Read-only repository scanner: layout, manifests, languages, commands, CI, git history, and TODO/FIXME hotspots.
- `references/architecture-map.md` — Template for writing an architecture summary that downstream agents can use.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
