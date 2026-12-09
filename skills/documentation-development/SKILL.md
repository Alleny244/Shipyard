---
name: documentation-development
description: "Create and update documentation that matches the code: READMEs, guides, API reference, docstrings, examples, changelogs, and migration notes. Use when a change alters documented behaviour or documentation is missing or stale."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: development
  tags:
    - "documentation"
    - "readme"
    - "api-docs"
    - "changelog"
    - "examples"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "code/diff"
    - "target audience"
    - "existing docs and style guide"
    - "acceptance criteria"
  outputs:
    - "documentation changes"
    - "verified examples"
    - "changelog entry"
    - "docs consistency check"
  prerequisites:
    - "The implementation or a reviewed diff to document."
    - "Repository profile and documentation conventions."
    - "Audience and the task the documentation must support."
  dependencies:
    - "repository-exploration"
  allowedTools:
    - "read"
    - "search"
    - "write"
    - "shell"
---

# Documentation Development

Produce accurate, navigable documentation for a specific audience, verified against the implementation. Documentation is part of the change, not an afterthought.

## When to use this skill

- A user-facing behaviour, API, configuration option, or CLI changed.
- A README, guide, docstring, or example is missing, stale, or wrong.
- A new feature needs usage instructions, migration notes, or a changelog entry.
- A support question reveals a documentation gap.

## Prerequisites

- The implementation or a reviewed diff to document.
- Repository profile and documentation conventions.
- Audience and the task the documentation must support.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `subject` | yes | Feature, API, change, or gap to document. |
| `audience` | no | End users, integrators, operators, or contributors. |
| `sources` | yes | Code, tests, diffs, and existing docs used as ground truth. |

## Workflow

1. Identify the audience and the job the reader is trying to do. Write for that job, not for the implementation.
2. Read code and tests to establish ground truth: parameter names, defaults, error messages, limits, and edge cases.
3. Locate the canonical place for this content (README section, docs/, API reference, docstring, changelog). Follow existing structure and tone.
4. Draft the minimal complete content: what it does, when to use it, prerequisites, a working example, common errors, and links.
5. Use executable examples. Run them against the real code when possible; otherwise mark them clearly as illustrative.
6. Document failure behaviour, limits, and security considerations — including what not to do.
7. Update all affected surfaces together: README, API docs, CLI help, examples, changelog, migration guide, config reference.
8. Check internal links, anchors, version references, and stale screenshots or diagrams.
9. Verify code snippets compile/run or are marked pseudo-code. Remove references to APIs that no longer exist.
10. Self-review for accuracy, brevity, scannability, and inclusive language. Prefer short sentences and concrete examples.
11. For release-visible changes, add a changelog entry with user impact and migration step.

## Output contract

Return:

```markdown
## Audience and goal
## Files updated
## Content summary
## Examples verified (command -> result)
## Links and references checked
## Gaps and follow-ups
```

## Failure handling

- The implementation is ambiguous or unfinished: document only verified behaviour and mark the rest as pending.
- No canonical docs location exists: propose one following repository conventions and keep the change minimal.
- Examples cannot be executed (missing credentials/services): state prerequisites explicitly and label the example as unexecuted.
- Docs contradict code: trust the code, cite the file, fix the docs, and flag the discrepancy.
- Translation/localisation required: keep source edits and translations separate and mark untranslated strings.

## Quality gates

- [ ] All statements match current code or tests.
- [ ] Every command and code sample is copy-pasteable and correct, or explicitly marked illustrative.
- [ ] Links and anchors resolve.
- [ ] The change includes a changelog entry when behaviour is user-visible.
- [ ] The documentation answers the audience’s task, not internal implementation trivia.
- [ ] Deprecated or removed APIs are no longer documented as current.

## Guardrails

- Do not document secrets, internal hostnames, or personal data.
- Do not invent configuration options or APIs.
- Do not rewrite unrelated documentation or reformat the whole file.
- Do not claim examples were run if they were not.

## Bundled resources

- `references/doc-structure.md` — Structure guide for READMEs, how-to guides, API reference, and changelogs.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
