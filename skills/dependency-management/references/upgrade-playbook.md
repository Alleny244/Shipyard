# Upgrade playbook

1. Read the full changelog between current and target versions.
2. List breaking changes and map each to files in this repository.
3. Check runtime/engine, peer dependencies, and transitive conflicts.
4. Update one dependency at a time; regenerate the lockfile with the native tool.
5. Compile/typecheck before running tests to surface API breaks quickly.
6. Run unit -> integration -> E2E in that order; stop at the first real failure.
7. For each break, apply the documented migration, not a workaround pin.
8. Re-check security advisories and licence for the new version.
9. Record performance/bundle impact for user-facing packages.
10. Revert the entire change if a blocker cannot be resolved in scope; do not merge a partially migrated tree.
