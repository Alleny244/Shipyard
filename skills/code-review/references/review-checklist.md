# Code review checklist (risk ordered)

## Correctness
- [ ] Logic matches the requirement; no off-by-one or inverted conditions
- [ ] Empty/null/undefined/overflow inputs handled
- [ ] Errors propagated or handled; no swallowed exceptions
- [ ] Resources closed; no leaks; transactions consistent
- [ ] Concurrency/ordering assumptions documented and safe

## Tests
- [ ] Tests fail without the change (bug fixes)
- [ ] Boundary and failure cases covered
- [ ] No flakiness (time, randomness, shared state)
- [ ] No assertions on private implementation details

## Compatibility
- [ ] Public API/schema/defaults unchanged or versioned
- [ ] Migration/rollback considered
- [ ] Error messages/serialisation changes reviewed
- [ ] Downstream consumers identified

## Security
- [ ] Input validated at trust boundaries
- [ ] Authn/authz enforced on new paths
- [ ] No secrets or sensitive data logged
- [ ] No injection/SSRF/path traversal/unsafe deserialisation
- [ ] New dependencies reviewed

## Maintainability
- [ ] Follows repository conventions
- [ ] No dead code, debug output, or commented-out blocks
- [ ] Naming explains intent; functions cohesive
- [ ] Duplication avoided without premature abstraction

## Performance
- [ ] No unbounded queries/allocations
- [ ] Hot paths avoid blocking work
- [ ] Complexity acceptable for expected data size
