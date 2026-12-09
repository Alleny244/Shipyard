# Release checklist

## Versioning
- [ ] Semver bump justified by the change set
- [ ] Breaking changes identified and documented
- [ ] Version files consistent (manifest, lockfile, constants, docs)

## Evidence
- [ ] Required CI checks green on the release commit
- [ ] Tests executed (unit/integration/E2E as applicable)
- [ ] Security scan reviewed; advisories triaged
- [ ] Performance impact assessed for user-facing changes
- [ ] Docs, examples, and changelog updated

## Release artifacts
- [ ] Changelog grouped for users
- [ ] Migration guide for breaking changes
- [ ] Release notes with highlights and known issues
- [ ] Upgrade instructions and supported versions

## Operations
- [ ] Rollout plan (canary/staged/flags) and success metrics
- [ ] Monitoring/alerting in place for new behaviour
- [ ] Rollback plan and trigger conditions
- [ ] On-call/owner identified

## Approvals
- [ ] Merge/deploy authorization recorded
- [ ] Security sign-off for security-relevant changes
- [ ] Release notes reviewed by a human
