# Architecture map template

Write the summary in this order. Keep it under 400 words and reference real paths.

1. **System purpose** — one paragraph from README/docs.
2. **Runtime shape** — process types (HTTP, worker, CLI, library), how they start.
3. **Module map** — top-level directories and responsibilities; dependency direction.
4. **Entry points** — exact files, routes, exported interfaces.
5. **Data and state** — databases, migrations, queues, caches, external services.
6. **Cross-cutting concerns** — config, logging, errors, auth, feature flags.
7. **Test topology** — unit/integration/E2E locations and how to select them.
8. **Hotspots** — high-churn, high-risk, or recently reverted areas.

Include "unknowns" explicitly. A wrong map is worse than a missing one.
