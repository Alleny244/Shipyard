# OWASP Top 10 review questions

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

- grep for `eval`, `exec`, `child_process`, string-built SQL, `innerHTML`, `dangerouslySetInnerHTML`
- grep for `verify=False`, `rejectUnauthorized: false`, `--insecure`, `Access-Control-Allow-Origin: *`
- grep for `password`, `secret`, `token`, `private_key` in source and templates
- check path joins on user input, zip extraction, and file uploads
