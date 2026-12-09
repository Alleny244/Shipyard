# Safe refactoring patterns

| Pattern | When | Evidence required |
| --- | --- | --- |
| Extract function | Long function, repeated block | Tests around callers; no behaviour change |
| Extract module | Mixed responsibilities | Import graph check; public surface unchanged |
| Move file | Misplaced ownership | All imports/build config updated; tests pass |
| Rename symbol | Unclear naming | Language server rename; no reflection/dynamic usage |
| Inline | Indirection adds no value | Single caller proven; tests pass |
| Introduce parameter object | Many related args | Call-site compilation; defaults preserved |
| Replace conditional with polymorphism | Growing type switch | Table-driven tests for each branch |
| Remove dead code | No references reachable | Static search + entrypoint review |
| Deduplicate | Identical logic in 2+ places | Unified tests cover each former caller |

Rules: one pattern per step, validate after each step, and never change behaviour to make the pattern fit.
