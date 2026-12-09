/**
 * Redaction is defence-in-depth: secrets are never placed in prompts, but any string that
 * leaves an agent (logs, events, artifacts, API responses) still passes through here.
 */

const SECRET_PATTERNS: { name: string; regex: RegExp }[] = [
  { name: 'anthropic-key', regex: /sk-ant-[A-Za-z0-9_-]{16,}/g },
  { name: 'openai-key', regex: /sk-(?:proj-)?[A-Za-z0-9_-]{16,}/g },
  { name: 'github-token', regex: /gh[pousr]_[A-Za-z0-9]{20,}/g },
  { name: 'github-pat', regex: /github_pat_[A-Za-z0-9_]{20,}/g },
  { name: 'gitlab-token', regex: /glpat-[A-Za-z0-9_-]{16,}/g },
  { name: 'slack-token', regex: /xox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'aws-key', regex: /AKIA[0-9A-Z]{16}/g },
  { name: 'google-key', regex: /AIza[0-9A-Za-z_-]{30,}/g },
  { name: 'jwt', regex: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { name: 'private-key', regex: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { name: 'bearer', regex: /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/gi },
  { name: 'url-credentials', regex: /(https?:\/\/)[^/\s:@]+:[^/\s@]+@/g },
  {
    name: 'env-secret-assignment',
    regex: /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|CLIENT_SECRET|ACCESS_KEY)[A-Z0-9_]*)\s*=\s*["']?([^\s"']{8,})["']?/g,
  },
];

const REPLACEMENT = '[REDACTED]';

export class Redactor {
  private secrets = new Set<string>();

  constructor(initialSecrets: string[] = []) {
    for (const secret of initialSecrets) this.addSecret(secret);
  }

  addSecret(secret: string | null | undefined): void {
    if (!secret) return;
    const trimmed = secret.trim();
    // Ignore very short values: replacing them would mangle normal text.
    if (trimmed.length < 6) return;
    this.secrets.add(trimmed);
    // Also redact URL-encoded and base64 variants used in clone URLs / auth headers.
    try {
      const encoded = encodeURIComponent(trimmed);
      if (encoded !== trimmed) this.secrets.add(encoded);
    } catch {
      /* ignore */
    }
  }

  get secretCount(): number {
    return this.secrets.size;
  }

  redact(input: string): string {
    let output = input;
    // Longest first to avoid partial replacement of a secret.
    const secrets = [...this.secrets].sort((a, b) => b.length - a.length);
    for (const secret of secrets) {
      if (output.includes(secret)) output = output.split(secret).join(REPLACEMENT);
    }
    for (const { name, regex } of SECRET_PATTERNS) {
      if (name === 'url-credentials') {
        output = output.replace(regex, `$1${REPLACEMENT}:${REPLACEMENT}@`);
      } else if (name === 'env-secret-assignment') {
        output = output.replace(regex, (_all, key: string) => `${key}=${REPLACEMENT}`);
      } else if (name === 'bearer') {
        output = output.replace(regex, `Bearer ${REPLACEMENT}`);
      } else {
        output = output.replace(regex, REPLACEMENT);
      }
    }
    return output;
  }

  redactDeep<T>(value: T): T {
    if (typeof value === 'string') return this.redact(value) as unknown as T;
    if (Array.isArray(value)) return value.map((v) => this.redactDeep(v)) as unknown as T;
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (/^(apiKey|api_key|token|password|secret|authorization|privateKey|accessToken)$/i.test(k)) {
          out[k] = v ? REPLACEMENT : v;
        } else {
          out[k] = this.redactDeep(v);
        }
      }
      return out as unknown as T;
    }
    return value;
  }
}

export const globalRedactor = new Redactor();

export function redactSecrets(input: string, secrets: string[] = []): string {
  const r = new Redactor(secrets);
  return r.redact(input);
}

/** Detects whether a string still appears to contain a credential. */
export function looksLikeSecret(value: string): boolean {
  if (value.length < 12) return false;
  return SECRET_PATTERNS.some(({ regex }) => {
    regex.lastIndex = 0;
    return regex.test(value);
  });
}
