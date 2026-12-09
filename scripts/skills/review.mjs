const AGENTS = ['claude-code', 'cursor', 'codex', 'opencode', 'any-agent-skills-compatible'];

export const skills = [
  {
    name: 'code-review',
    title: 'Code Review',
    description:
      'Independently review a change for correctness, maintainability, tests, compatibility, and unintended behaviour. Use after implementation and before delivery, with a fresh context and the diff as the primary artifact.',
    category: 'review',
    tags: ['code-review', 'correctness', 'maintainability', 'diff', 'findings'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Find real defects and risks before a human does. Review should be independent of the author’s reasoning, evidence-based, and prioritised: correctness and security first, style last.',
    whenToUse: [
      'An implementation is complete and needs an independent review.',
      'A PR or diff must be assessed for merge readiness.',
      'A refactor needs verification that behaviour is preserved.',
      'You must decide whether review findings are blocking or optional.',
    ],
    prerequisites: [
      'The complete diff against the base branch.',
      'Acceptance criteria and requirements.',
      'Test results and repository conventions.',
      'Fresh context: do not rely on the author’s summary alone.',
    ],
    inputs: ['diff', 'requirements', 'test evidence', 'repository conventions'],
    inputSpecs: [
      { name: 'diff', required: true, description: 'Full diff including context, not just changed lines.' },
      { name: 'requirements', required: true, description: 'Acceptance criteria and non-goals used to judge correctness.' },
      { name: 'evidence', required: false, description: 'Test/lint/typecheck output and known risks.' },
    ],
    outputs: ['structured findings', 'review verdict', 'blocking issues list', 'test gap recommendations'],
    allowedTools: ['read', 'search', 'shell', 'git-diff'],
    dependencies: ['quality-assessment', 'regression-analysis'],
    workflow: [
      'Understand intent from the requirements and diff, then read the surrounding code, not only the changed hunks.',
      'Check correctness first: logic errors, off-by-one, null/empty handling, error paths, resource cleanup, concurrency, and data consistency.',
      'Check the change actually satisfies each acceptance criterion. Identify behaviour that changed unintentionally.',
      'Check tests: do they fail without the change, assert behaviour, cover boundaries and failures, and avoid flakiness? Flag missing regression coverage.',
      'Check compatibility: public APIs, schemas, defaults, error messages, config keys, migrations, and downstream consumers.',
      'Check maintainability: naming, cohesion, duplication, dead code, complexity, and consistency with repository conventions.',
      'Check security-sensitive surfaces: input validation, authz, secrets, injection, unsafe deserialisation, and logging of sensitive data.',
      'Check performance where relevant: algorithmic complexity, N+1 queries, unbounded growth, blocking calls in hot paths.',
      'Search for the same pattern elsewhere; a fix applied in one place may be needed in siblings.',
      'Verify claims in the description against the diff and test evidence. Do not accept "tests pass" without seeing results.',
      'Write findings with severity (critical/high/medium/low), exact file:line, evidence, and a concrete suggestion. Avoid personal style preferences and unactionable nitpicks.',
      'Give a verdict: APPROVE, APPROVE WITH COMMENTS, or REQUEST CHANGES, based on blocking findings only.',
    ],
    outputContract:
      'Return JSON followed by a short prose summary:\n\n```json\n{\n  "verdict": "approve|approve_with_comments|request_changes",\n  "summary": "...",\n  "findings": [\n    {\n      "severity": "high",\n      "category": "correctness|tests|security|compatibility|maintainability|performance",\n      "file": "src/cart.ts",\n      "line": 42,\n      "title": "Empty cart division by zero",\n      "detail": "total / items.length throws when items is empty; the original guard was removed.",\n      "suggestion": "Restore the guard or return 0 for an empty cart, and add a regression test."\n    }\n  ],\n  "testGaps": ["..."],\n  "blockingCount": 1\n}\n```',
    failureHandling: [
      'Diff is too large to review reliably: review the highest-risk files first, state what was not reviewed, and request a split.',
      'Requirements are missing: review against observable behaviour and flag the missing criteria as a risk.',
      'Tests were not run or results are unavailable: do not approve; list the missing evidence.',
      'The change is correct but unreviewable (generated code): verify the generator/inputs and mark generated files as such.',
      'Reviewer and author disagree: restate the observable risk, cite evidence, and escalate to the human reviewer rather than looping.',
    ],
    qualityGates: [
      'Every finding names a file (and line when possible) and an actionable fix.',
      'Correctness and security findings are separated from style preferences.',
      'Acceptance criteria coverage is explicitly assessed.',
      'Test evidence is verified, not assumed.',
      'The verdict follows from the blocking findings.',
      'No fabricated line numbers or files.',
    ],
    guardrails: [
      'Do not rewrite the implementation during review unless explicitly asked; report findings.',
      'Do not approve based on the author’s summary alone.',
      'Do not flag formatting that the formatter owns.',
      'Do not disclose secrets or sensitive data in review comments.',
    ],
    notes: [
      'Shipyard gives the reviewer a fresh context containing the diff, requirements, and test evidence — never the developer’s internal chain of thought.',
      'Blocking findings are sent back to the developer agent with a bounded retry budget.',
    ],
    files: [
      {
        path: 'references/review-checklist.md',
        description: 'Review checklist ordered by risk, used to avoid style-first reviews.',
        content: `# Code review checklist (risk ordered)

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
`,
      },
    ],
  },

  {
    name: 'security-review',
    title: 'Security Review',
    description:
      'Identify security vulnerabilities in a change: authentication, authorization, injection, secrets, unsafe deserialisation, SSRF, path traversal, cryptography, supply chain, and sensitive-data exposure. Use for security-sensitive changes and before merging untrusted-input paths.',
    category: 'review',
    tags: ['security', 'owasp', 'vulnerability', 'authz', 'secrets', 'threat-model'],
    version: '1.0.0',
    agentCompatibility: AGENTS,
    purpose:
      'Find exploitable weaknesses with a threat-model-driven review, then report them with severity and remediation. Security review is not a scanner pass: it reasons about trust boundaries and attacker capability.',
    whenToUse: [
      'A change touches authentication, authorization, input handling, file access, network calls, or serialisation.',
      'A new dependency or external integration is introduced.',
      'A security advisory or vulnerability report must be addressed.',
      'A release requires a security gate.',
    ],
    prerequisites: [
      'The change diff and architecture context.',
      'Knowledge of trust boundaries and data flows.',
      'Access to dependency audit and secret-scanning tools when available.',
    ],
    inputs: ['diff', 'architecture and data-flow context', 'dependency manifest', 'threat model or assets'],
    inputSpecs: [
      { name: 'diff', required: true, description: 'Change under review, including routes and data flows it touches.' },
      { name: 'context', required: true, description: 'Authentication model, trust boundaries, deployed exposure, data sensitivity.' },
      { name: 'dependencies', required: false, description: 'Manifest/lockfile and available audit output.' },
    ],
    outputs: ['security findings with severity', 'threat model notes', 'remediation guidance', 'security verdict'],
    allowedTools: ['read', 'search', 'shell', 'dependency-audit'],
    dependencies: ['code-review', 'dependency-management'],
    workflow: [
      'Draw the trust boundaries affected by the change: untrusted input -> parser -> service -> datastore/external system. Identify actors and privileges.',
      'Review authentication and session handling: identity verification, token validation, expiry, revocation, and storage.',
      'Review authorization on every new path: object-level and function-level checks, IDOR, tenant isolation, privilege escalation, and default-deny.',
      'Review injection surfaces: SQL/NoSQL, command, template, header, log, and LDAP. Confirm parameterisation and output encoding.',
      'Review file and path handling for traversal, symlinks, unsafe uploads, and uncontrolled extraction.',
      'Review outbound requests for SSRF: allowlists, redirects, DNS rebinding, metadata endpoints, and internal network access.',
      'Review deserialisation and parsing: untrusted formats, unsafe loaders, prototype pollution, XML external entities, zip bombs.',
      'Review cryptography: approved algorithms, key management, randomness, constant-time comparisons, and TLS verification (never disabled).',
      'Review secrets: hardcoded values, logging, error messages, build artifacts, and client-side exposure. Redact in the report.',
      'Review dependencies: new packages, known CVEs, typosquatting, install scripts, and licence/security posture.',
      'Review sensitive data handling: PII minimisation, retention, encryption at rest/in transit, and access logging.',
      'Run available automated checks (audit, secret scan, SAST) and manually validate their findings.',
      'Rate findings by exploitability and impact, give concrete remediation, and state residual risk. Avoid speculative findings without a plausible attack path.',
    ],
    outputContract:
      'Return:\n\n```json\n{\n  "verdict": "pass|pass_with_findings|fail",\n  "threatModel": ["untrusted JSON body -> handler -> database"],\n  "findings": [\n    {\n      "severity": "high",\n      "category": "authorization",\n      "cwe": "CWE-639",\n      "file": "src/api/orders.ts",\n      "line": 88,\n      "title": "Order lookup lacks ownership check",\n      "attackPath": "Any authenticated user can read another tenant order by id.",\n      "remediation": "Scope the query by tenant_id and add a negative test."\n    }\n  ],\n  "checks": [{"tool": "npm audit", "result": "1 high"}],\n  "residualRisk": ["..."]\n}\n```',
    failureHandling: [
      'Architecture/trust boundaries unknown: state assumptions explicitly and review the worst-case exposure.',
      'Automated tools unavailable: proceed with manual review and label the tool gap; do not claim a clean scan.',
      'A finding needs a live exploit to confirm: describe the attack path and request authorization; never test against production.',
      'Severity is disputed: explain exploitability, preconditions, and impact; escalate rather than downgrade silently.',
      'Secrets found in the diff: report the location only, never the value, and recommend immediate rotation.',
    ],
    qualityGates: [
      'Every finding has a plausible attack path and impact.',
      'Authorization is checked on every new data-access path.',
      'All untrusted inputs are traced to sinks.',
      'Secrets are never reproduced in the report.',
      'Dependency and licence risks are recorded.',
      'Remediation is specific and testable.',
      'Residual risk and unverified areas are stated.',
    ],
    guardrails: [
      'Do not exploit vulnerabilities against systems you do not own or have written authorization to test.',
      'Do not include secret values, exploit payloads against live systems, or personal data.',
      'Do not downgrade a finding because exploitation is inconvenient.',
      'Do not treat automated scanner output as complete coverage.',
    ],
    notes: [
      'Use `scripts/scan.sh` for a read-only heuristic scan, then validate every hit manually. It reduces misses, it does not replace reasoning.',
      'Shipyard blocks delivery on critical/high security findings until they are fixed or explicitly risk-accepted.',
    ],
    files: [
      {
        path: 'references/owasp-checklist.md',
        description: 'OWASP Top 10 mapped to concrete review questions.',
        content: `# OWASP Top 10 review questions

1. **Broken access control** — Is every object/function access authorized? Tenant isolation? Default deny? IDOR?
2. **Cryptographic failures** — Approved algorithms? Keys managed and rotated? TLS verified? No secrets in code/logs?
3. **Injection** — Parameterized queries? Output encoding? No shell interpolation? Safe templates?
4. **Insecure design** — Threat model exists? Rate limits? Abuse cases considered? Least privilege?
5. **Security misconfiguration** — Debug off in prod? Default credentials removed? CORS scoped? Headers set? Error detail hidden?
6. **Vulnerable components** — Audit clean? Pinned versions? New dependencies justified?
7. **Identification/auth failures** — Session/token validation? MFA for sensitive paths? Credential stuffing defenses?
8. **Software/data integrity failures** — Signed artifacts? Lockfiles? Trusted sources? Deserialisation safe?
9. **Logging/monitoring failures** — Security events logged? No secrets/PII? Alerts actionable?
10. **SSRF** — Outbound allowlist? Redirects controlled? Metadata endpoints blocked?

## Fast checks

- grep for \`eval\`, \`exec\`, \`child_process\`, string-built SQL, \`innerHTML\`, \`dangerouslySetInnerHTML\`
- grep for \`verify=False\`, \`rejectUnauthorized: false\`, \`--insecure\`, \`Access-Control-Allow-Origin: *\`
- grep for \`password\`, \`secret\`, \`token\`, \`private_key\` in source and templates
- check path joins on user input, zip extraction, and file uploads
`,
      },
      {
        path: 'scripts/scan.sh',
        description: 'Read-only heuristic security scan; every hit must be manually validated.',
        content: `#!/usr/bin/env bash
# scan.sh - heuristic security grep. Output is leads, not findings.
# Usage: ./scan.sh [path]
set -u
ROOT="\${1:-.}"
cd "$ROOT" || exit 2
EXCLUDES="--exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=build --exclude-dir=vendor --exclude-dir=coverage"

echo "== dangerous execution =="
grep -rInE $EXCLUDES 'eval\\(|new Function\\(|child_process|execSync\\(|exec\\(|spawnSynch?\\(' . 2>/dev/null | head -30

echo
echo "== possible injection =="
grep -rInE $EXCLUDES '(SELECT|INSERT|UPDATE|DELETE).*(\\+|\\$\\{)|rawQuery|sequelize\\.query|dangerouslySetInnerHTML|innerHTML\\s*=' . 2>/dev/null | head -30

echo
echo "== disabled TLS / permissive CORS =="
grep -rInE $EXCLUDES 'rejectUnauthorized\\s*:\\s*false|verify\\s*=\\s*False|NODE_TLS_REJECT_UNAUTHORIZED|Access-Control-Allow-Origin.*\\*|InsecureSkipVerify' . 2>/dev/null | head -20

echo
echo "== secret-like strings =="
grep -rInE $EXCLUDES -- '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{20,}' . 2>/dev/null | head -20

echo
echo "== unsafe file handling =="
grep -rInE $EXCLUDES 'path\\.join\\(.*(req\\.|params|query|body)|extractAll|tar\\.x|unzip|sendFile\\(.*req' . 2>/dev/null | head -20

echo
echo "== dependency audit =="
if [ -f package.json ]; then
  npm audit --audit-level=high 2>&1 | head -40 || true
elif [ -f pyproject.toml ]; then
  python3 -m pip_audit 2>&1 | head -40 || echo "(pip-audit unavailable)"
fi

echo
echo "Review every hit manually. A clean scan does not mean the code is secure."
`,
      },
    ],
  },
];
