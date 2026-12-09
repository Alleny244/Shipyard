# Shipyard Agent Skills

Shipyard's engineering capabilities are published as portable [Agent Skills](https://agentskills.io/).
Each directory is a self-contained skill: a `SKILL.md` with YAML frontmatter (name, description,
version, compatibility, inputs/outputs), optional `references/` and executable `scripts/`.

There are 24 skills across four categories: engineering discovery, development, quality
engineering, and review & delivery.

## Use them outside Shipyard

Any Agent Skills–compatible agent (Claude Code, Cursor, Codex, OpenCode, custom runtimes) can
discover and load these skills directly:

```bash
# Copy the skills you need into your agent's skills directory, or keep a shared checkout.
cp -r skills/bug-fixing ~/.claude/skills/bug-fixing
cp -r skills/test-execution ~/.cursor/skills/test-execution

# Or point an agent at this directory and let it discover SKILL.md files.
ls skills/*/SKILL.md
```

Skills do not import Shipyard code. Supporting scripts use only `bash`, `git`, and standard
Unix tools, so they run anywhere. Model choice, prompt style and tool names are never hardcoded.

## Discover

```bash
npm run skills -- list                       # all skills with versions and categories
npm run skills -- search "flaky integration" # ranked discovery
npm run skills -- show bug-fixing            # full instructions
npm run skills -- validate                   # spec + compatibility validation
npm run skills -- catalog --write            # regenerate skills/catalog.json
```

`catalog.json` is the machine-readable index (descriptions, versions, compatibility, checksums).
Shipyard's MCP servers expose the same catalog via `list_skills` and `get_skill`.

## Versioning and compatibility

Skills are versioned independently with semver. Frontmatter compatibility declares the Shipyard
release range and compatible agent runtimes. Ships are immutable: bump `metadata.version` when
instructions or scripts change. `checksum` in the catalog enables integrity checks and change
detection when importing third-party skills.

## Importing external skills

```bash
npm run skills -- install /path/to/skill --to "$SHIPYARD_DATA_DIR/skills/external"
```

Shipyard validates external skills (name format, description length, frontmatter, body) and
refuses directory traversal. Enable or disable imported skills from the dashboard's Skill
Marketplace. Skills shadowing a builtin name are ignored.
