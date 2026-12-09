# Cross-repository coordination playbook

## Patterns

- **Expand/contract** — add the new shape, migrate consumers, then remove the old shape after a measured window.
- **Versioned endpoint/package** — publish v2 alongside v1; consumers pin explicitly.
- **Feature flag** — deploy code dark, enable per consumer or environment.
- **Merge train** — merge producer first, then consumers in dependency order; never invert.

## Required artifacts

1. Contract definition (schema/OpenAPI/types) checked into the producer repository.
2. Consumer inventory with versions.
3. Per-repo validation commands and results.
4. Integrated verification (contract test, staging smoke, E2E).
5. Rollback steps and trigger conditions.
6. Deprecation removal date and owner.

## Anti-patterns

- Merging consumers first and "fixing forward".
- Breaking a schema and relying on coordinated deploys.
- Silent version drift between repositories.
- Cross-repo changes without a single accountable owner.
