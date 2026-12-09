---
name: security-review
description: "Identify security vulnerabilities in a change: authentication, authorization, injection, secrets, unsafe deserialisation, SSRF, path traversal, cryptography, supply chain, and sensitive-data exposure. Use for security-sensitive changes and before merging untrusted-input paths."
license: Apache-2.0
metadata:
  version: 1.0.0
  category: review
  tags:
    - "security"
    - "owasp"
    - "vulnerability"
    - "authz"
    - "secrets"
    - "threat-model"
  compatibility:
    shipyard: ">=0.1.0"
    agents:
      - "claude-code"
      - "cursor"
      - "codex"
      - "opencode"
      - "any-agent-skills-compatible"
  inputs:
    - "diff"
    - "architecture and data-flow context"
    - "dependency manifest"
    - "threat model or assets"
  outputs:
    - "security findings with severity"
    - "threat model notes"
    - "remediation guidance"
    - "security verdict"
  prerequisites:
    - "The change diff and architecture context."
    - "Knowledge of trust boundaries and data flows."
    - "Access to dependency audit and secret-scanning tools when available."
  dependencies:
    - "code-review"
    - "dependency-management"
  allowedTools:
    - "read"
    - "search"
    - "shell"
    - "dependency-audit"
---

# Security Review

Find exploitable weaknesses with a threat-model-driven review, then report them with severity and remediation. Security review is not a scanner pass: it reasons about trust boundaries and attacker capability.

## When to use this skill

- A change touches authentication, authorization, input handling, file access, network calls, or serialisation.
- A new dependency or external integration is introduced.
- A security advisory or vulnerability report must be addressed.
- A release requires a security gate.

## Prerequisites

- The change diff and architecture context.
- Knowledge of trust boundaries and data flows.
- Access to dependency audit and secret-scanning tools when available.

## Inputs

| Input | Required | Description |
| --- | --- | --- |
| `diff` | yes | Change under review, including routes and data flows it touches. |
| `context` | yes | Authentication model, trust boundaries, deployed exposure, data sensitivity. |
| `dependencies` | no | Manifest/lockfile and available audit output. |

## Workflow

1. Draw the trust boundaries affected by the change: untrusted input -> parser -> service -> datastore/external system. Identify actors and privileges.
2. Review authentication and session handling: identity verification, token validation, expiry, revocation, and storage.
3. Review authorization on every new path: object-level and function-level checks, IDOR, tenant isolation, privilege escalation, and default-deny.
4. Review injection surfaces: SQL/NoSQL, command, template, header, log, and LDAP. Confirm parameterisation and output encoding.
5. Review file and path handling for traversal, symlinks, unsafe uploads, and uncontrolled extraction.
6. Review outbound requests for SSRF: allowlists, redirects, DNS rebinding, metadata endpoints, and internal network access.
7. Review deserialisation and parsing: untrusted formats, unsafe loaders, prototype pollution, XML external entities, zip bombs.
8. Review cryptography: approved algorithms, key management, randomness, constant-time comparisons, and TLS verification (never disabled).
9. Review secrets: hardcoded values, logging, error messages, build artifacts, and client-side exposure. Redact in the report.
10. Review dependencies: new packages, known CVEs, typosquatting, install scripts, and licence/security posture.
11. Review sensitive data handling: PII minimisation, retention, encryption at rest/in transit, and access logging.
12. Run available automated checks (audit, secret scan, SAST) and manually validate their findings.
13. Rate findings by exploitability and impact, give concrete remediation, and state residual risk. Avoid speculative findings without a plausible attack path.

## Output contract

Return:

```json
{
  "verdict": "pass|pass_with_findings|fail",
  "threatModel": ["untrusted JSON body -> handler -> database"],
  "findings": [
    {
      "severity": "high",
      "category": "authorization",
      "cwe": "CWE-639",
      "file": "src/api/orders.ts",
      "line": 88,
      "title": "Order lookup lacks ownership check",
      "attackPath": "Any authenticated user can read another tenant order by id.",
      "remediation": "Scope the query by tenant_id and add a negative test."
    }
  ],
  "checks": [{"tool": "npm audit", "result": "1 high"}],
  "residualRisk": ["..."]
}
```

## Failure handling

- Architecture/trust boundaries unknown: state assumptions explicitly and review the worst-case exposure.
- Automated tools unavailable: proceed with manual review and label the tool gap; do not claim a clean scan.
- A finding needs a live exploit to confirm: describe the attack path and request authorization; never test against production.
- Severity is disputed: explain exploitability, preconditions, and impact; escalate rather than downgrade silently.
- Secrets found in the diff: report the location only, never the value, and recommend immediate rotation.

## Quality gates

- [ ] Every finding has a plausible attack path and impact.
- [ ] Authorization is checked on every new data-access path.
- [ ] All untrusted inputs are traced to sinks.
- [ ] Secrets are never reproduced in the report.
- [ ] Dependency and licence risks are recorded.
- [ ] Remediation is specific and testable.
- [ ] Residual risk and unverified areas are stated.

## Guardrails

- Do not exploit vulnerabilities against systems you do not own or have written authorization to test.
- Do not include secret values, exploit payloads against live systems, or personal data.
- Do not downgrade a finding because exploitation is inconvenient.
- Do not treat automated scanner output as complete coverage.

## Notes

- Use `scripts/scan.sh` for a read-only heuristic scan, then validate every hit manually. It reduces misses, it does not replace reasoning.
- Shipyard blocks delivery on critical/high security findings until they are fixed or explicitly risk-accepted.


## Bundled resources

- `references/owasp-checklist.md` — OWASP Top 10 mapped to concrete review questions.
- `scripts/scan.sh` — Read-only heuristic security scan; every hit must be manually validated.


---

_This skill follows the open Agent Skills specification (agentskills.io). It is model-agnostic: no model provider, SDK or vendor API is assumed. Version and compatibility metadata live in the frontmatter, so it can be versioned and installed independently of Shipyard._
