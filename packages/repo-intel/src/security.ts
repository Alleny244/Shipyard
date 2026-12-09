import fs from 'node:fs';
import path from 'node:path';
import { IGNORED_DIRS } from './analyze.js';

export type SecuritySeverity = 'critical' | 'high' | 'medium' | 'low';

export interface SecurityFinding {
  rule: string;
  severity: SecuritySeverity;
  path: string;
  line: number;
  excerpt: string;
  remediation: string;
}

export interface SecurityScanResult {
  findings: SecurityFinding[];
  counts: Record<SecuritySeverity, number>;
  riskScore: number;
  scannedFiles: number;
  truncated: boolean;
}

interface Rule {
  rule: string;
  severity: SecuritySeverity;
  pattern: RegExp;
  remediation: string;
  extensions?: (ext: string) => boolean;
  /** Skip generated/lockfile-like content. */
  skip?: (file: string) => boolean;
}

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.kt', '.rb', '.php', '.cs', '.c', '.h', '.cc', '.cpp', '.hpp',
  '.swift', '.sql', '.sh', '.bash', '.yaml', '.yml', '.json', '.toml', '.env', '.tf', '.properties', '.xml', '.gradle', '.vue', '.svelte',
]);

const SKIP_FILES = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|Gemfile\.lock|go\.sum|\.min\.(?:js|css))$/i;

const RULES: Rule[] = [
  {
    rule: 'private-key',
    severity: 'critical',
    pattern: /-----BEGIN (?:RSA |OPENSSH |DSA |EC |PGP )?PRIVATE KEY-----/,
    remediation: 'Remove the key, rotate it, and load secrets from a secret manager at runtime.',
    skip: (file) => /(?:^|\/)(?:test|tests|fixtures|__tests__)\//.test(file),
  },
  {
    rule: 'aws-access-key',
    severity: 'critical',
    pattern: /\bAKIA[0-9A-Z]{16}\b/,
    remediation: 'Rotate the access key and use short-lived credentials instead.',
  },
  {
    rule: 'github-token',
    severity: 'critical',
    pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
    remediation: 'Revoke the token and read it from the environment or secret store.',
    skip: (file) => /(?:^|\/)(?:test|tests|fixtures|__tests__)\//.test(file),
  },
  {
    rule: 'generic-secret',
    severity: 'high',
    pattern: /\b(?:api[_-]?key|secret|token|password|passwd)\b\s*[:=]\s*['"`]([^'"`]{8,})['"`]/i,
    remediation: 'Move the credential to a secret store and reference it through configuration.',
    skip: (file) => /(?:^|\/)(?:test|tests|fixtures|__tests__|\.env\.example|\.env\.sample)/i.test(file),
  },
  {
    rule: 'env-secret',
    severity: 'high',
    pattern: /^(?:export\s+)?[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)\s*=\s*\S{8,}$/m,
    remediation: 'Load the value from a secret store; never commit .env files with real credentials.',
    skip: (file) => !/(?:^|\/)\.env(?:\.|$)/i.test(file) || /\.(?:example|sample|template)$/i.test(file),
  },
  {
    rule: 'insecure-tls',
    severity: 'high',
    pattern: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/,
    remediation: 'Never disable certificate verification; configure a trusted CA instead.',
  },
  {
    rule: 'dangerous-html',
    severity: 'high',
    pattern: /dangerouslySetInnerHTML/,
    remediation: 'Sanitize untrusted HTML or render text content instead.',
    extensions: (ext) => ['.js', '.jsx', '.ts', '.tsx'].includes(ext),
  },
  {
    rule: 'shell-execution',
    severity: 'high',
    pattern: /\b(?:child_process\s*\.\s*)?(?:execSync|exec)\s*\(\s*(?:[`'"].*\$\{|\w+\s*\+)/,
    remediation: 'Use execFile/spawn with an argument array and validate all inputs.',
  },
  {
    rule: 'sql-concatenation',
    severity: 'high',
    pattern: /(?:query|execute|raw)\s*\(\s*[`'"][^`'"]*(?:\$\{|\+\s*\w+)/,
    remediation: 'Use parameterized queries instead of string interpolation.',
  },
  {
    rule: 'dynamic-code-eval',
    severity: 'medium',
    pattern: /\beval\s*\(|\bnew\s+Function\s*\(/,
    remediation: 'Avoid eval; parse data with a safe serializer.',
    extensions: (ext) => ['.js', '.jsx', '.ts', '.tsx', '.py', '.rb', '.php'].includes(ext),
  },
  {
    rule: 'weak-hash',
    severity: 'medium',
    pattern: /createHash\s*\(\s*['"](?:md5|sha1)['"]|hashlib\.(?:md5|sha1)\s*\(/i,
    remediation: 'Use a modern password hash (argon2/bcrypt/scrypt) or SHA-256 for integrity.',
  },
  {
    rule: 'insecure-http',
    severity: 'low',
    pattern: /\bhttp:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])[^\s'"`]+/,
    remediation: 'Use HTTPS for remote endpoints.',
    skip: (file) => /(?:^|\/)(?:docs?|examples?|test|tests|fixtures)\//i.test(file),
  },
  {
    rule: 'security-todo',
    severity: 'low',
    pattern: /(?:TODO|FIXME|XXX)[^\n]{0,60}(?:security|auth(?:entication|orization)?|vulnerab|injection|sanitiz)/i,
    remediation: 'Track and resolve the security follow-up before release.',
  },
];

/**
 * Deterministic, offline security review. It mimics the checks a reviewer does
 * with grep and known-dangerous API patterns; it is not a replacement for
 * CodeQL/Semgrep, but it produces actionable findings without a model.
 */
export async function scanSecurity(root: string, options: { maxFiles?: number; maxFindings?: number; maxFileBytes?: number } = {}): Promise<SecurityScanResult> {
  const maxFiles = options.maxFiles ?? 20_000;
  const maxFindings = options.maxFindings ?? 200;
  const maxFileBytes = options.maxFileBytes ?? 512 * 1024;
  const findings: SecurityFinding[] = [];
  let scannedFiles = 0;
  let truncated = false;

  const walk = (absolute: string, relative: string) => {
    if (scannedFiles >= maxFiles || findings.length >= maxFindings) {
      truncated = true;
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absolute, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (findings.length >= maxFindings || scannedFiles >= maxFiles) {
        truncated = true;
        return;
      }
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        if (entry.name.startsWith('.') && !['.github', '.circleci', '.buildkite'].includes(entry.name)) continue;
        walk(path.join(absolute, entry.name), rel);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!TEXT_EXTENSIONS.has(ext) && !/^\.env(?:\.|$)/.test(entry.name)) continue;
        if (SKIP_FILES.test(rel)) continue;
        let content: string;
        try {
          const stat = fs.statSync(path.join(absolute, entry.name));
          if (stat.size > maxFileBytes) continue;
          content = fs.readFileSync(path.join(absolute, entry.name), 'utf8');
        } catch {
          continue;
        }
        scannedFiles += 1;
        scanContent(rel, content, ext, findings, maxFindings);
      }
    }
  };
  walk(root, '');

  const counts: Record<SecuritySeverity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  const riskScore = Math.min(100, counts.critical * 25 + counts.high * 10 + counts.medium * 3 + counts.low);
  return { findings, counts, riskScore, scannedFiles, truncated };
}

function scanContent(file: string, content: string, ext: string, findings: SecurityFinding[], maxFindings: number): void {
  const lines = content.split('\n');
  for (const rule of RULES) {
    if (findings.length >= maxFindings) return;
    if (rule.extensions && !rule.extensions(ext)) continue;
    if (rule.skip?.(file)) continue;
    // Reset lastIndex because some patterns are global in future revisions.
    rule.pattern.lastIndex = 0;
    for (let index = 0; index < lines.length; index += 1) {
      if (findings.length >= maxFindings) return;
      const line = lines[index];
      if (!line || line.length > 2000) continue;
      const match = rule.pattern.exec(line);
      if (!match) continue;
      if (rule.rule === 'generic-secret' && isPlaceholder(match[1] ?? line)) continue;
      findings.push({
        rule: rule.rule,
        severity: rule.severity,
        path: file,
        line: index + 1,
        excerpt: line.trim().slice(0, 240),
        remediation: rule.remediation,
      });
    }
  }
}

function isPlaceholder(value: string): boolean {
  return /(?:example|sample|placeholder|changeme|change-me|your[_-]|dummy|fake|redacted|xxxx|\.\.\.|\$\{|\{\{|process\.env|os\.environ)/i.test(value);
}

export function renderSecuritySummary(result: SecurityScanResult): string {
  if (result.findings.length === 0) return `No security findings in ${result.scannedFiles} scanned files.`;
  const lines = [`${result.findings.length} finding(s) across ${result.scannedFiles} files; risk score ${result.riskScore}/100.`];
  for (const finding of result.findings.slice(0, 30)) {
    lines.push(`- [${finding.severity}] ${finding.rule} at ${finding.path}:${finding.line} — ${finding.excerpt}`);
  }
  if (result.findings.length > 30) lines.push(`- … ${result.findings.length - 30} more findings (see artifacts)`);
  return lines.join('\n');
}
