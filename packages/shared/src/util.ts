import { randomUUID, randomBytes, createHash } from 'node:crypto';
import type { TaskType } from './types.js';

export function newId(prefix = 'id'): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

export function shortId(prefix = 'id'): string {
  return `${prefix}_${randomBytes(6).toString('hex')}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new Error('aborted'));
      },
      { once: true },
    );
  });
}

export function truncate(value: string, max = 4000): string {
  if (value.length <= max) return value;
  const head = value.slice(0, Math.floor(max * 0.7));
  const tail = value.slice(value.length - Math.floor(max * 0.2));
  return `${head}\n… [${value.length - head.length - tail.length} chars elided] …\n${tail}`;
}

/** Last N lines, used for command output tails. */
export function tail(value: string, lines = 120, maxChars = 12000): string {
  const sliced = value.split('\n').slice(-lines).join('\n');
  return truncate(sliced, maxChars);
}

export function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function slugify(value: string, max = 60): string {
  const slug = value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return (slug || 'task').slice(0, max).replace(/-$/, '');
}

export function safeJsonParse<T = unknown>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

/** Extract the first JSON object/array from a possibly markdown-fenced string. */
export function extractJson<T = unknown>(value: string): T | null {
  const direct = safeJsonParse<T>(value);
  if (direct !== null) return direct;
  const fenced = value.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    const parsed = safeJsonParse<T>(fenced[1]);
    if (parsed !== null) return parsed;
  }
  const firstBrace = value.indexOf('{');
  const firstBracket = value.indexOf('[');
  const start = [firstBrace, firstBracket].filter((n) => n >= 0).sort((a, b) => a - b)[0];
  if (start === undefined) return null;
  const open = value[start];
  const close = open === '{' ? '}' : ']';
  const end = value.lastIndexOf(close);
  if (end <= start) return null;
  return safeJsonParse<T>(value.slice(start, end + 1));
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/** Compare dotted versions. Supports 1, 1.2, 1.2.3 with optional v prefix. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * Minimal semver range check sufficient for skill/shipyard compatibility:
 * "", "*", "x", ">=1.2.0", ">1.2", "<=2", "<2", "^1.2.0", "~1.2.0", "1.x", "1.2.x", "1.2.3".
 * Multiple comparators separated by spaces are ANDed.
 */
export function satisfiesVersion(version: string, range: string): boolean {
  const clean = range.trim();
  if (!clean || clean === '*' || clean.toLowerCase() === 'x') return true;
  const comparators = clean.split(/\s+/);
  return comparators.every((comparator) => satisfiesComparator(version, comparator));
}

function satisfiesComparator(version: string, comparator: string): boolean {
  const m = comparator.match(/^(>=|<=|>|<|=|\^|~)?\s*(.+)$/);
  if (!m) return true;
  const op = m[1] ?? '=';
  const target = m[2];
  if (target.toLowerCase() === 'x' || target === '*') return true;
  const parts = target.replace(/^v/, '').split('.');
  const wildcard = parts.findIndex((p) => p === 'x' || p === 'X' || p === '*');
  if (wildcard >= 0) {
    const prefix = parts.slice(0, wildcard);
    const vparts = version.replace(/^v/, '').split('.');
    return prefix.every((p, i) => Number.parseInt(p, 10) === Number.parseInt(vparts[i] ?? '0', 10));
  }
  const cmp = compareVersions(version, target);
  switch (op) {
    case '>':
      return cmp > 0;
    case '>=':
      return cmp >= 0;
    case '<':
      return cmp < 0;
    case '<=':
      return cmp <= 0;
    case '^': {
      const targetParts = target.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
      const upp = targetParts[0] === 0 ? [0, targetParts[1] + 1, 0] : [targetParts[0] + 1, 0, 0];
      return cmp >= 0 && compareVersions(version, upp.join('.')) < 0;
    }
    case '~': {
      const targetParts = target.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
      const upp = [targetParts[0], targetParts[1] + 1, 0];
      return cmp >= 0 && compareVersions(version, upp.join('.')) < 0;
    }
    default:
      return cmp === 0;
  }
}

export interface ClassificationResult {
  type: TaskType;
  confidence: number;
  scores: Record<string, number>;
  matched: string[];
}

const TYPE_PATTERNS: Record<Exclude<TaskType, 'unknown'>, string[]> = {
  bug_fix: ['bug', 'fix', 'broken', 'crash', 'error', 'exception', 'incorrect', 'wrong', 'regression', 'fails', 'failing', 'panic', 'stack trace', 'undefined is not', 'null pointer'],
  feature: ['add support', 'implement', 'new feature', 'feature', 'build', 'introduce', 'allow users', 'support for', 'create endpoint', 'add endpoint'],
  enhancement: ['improve', 'enhance', 'optimize ux', 'upgrade experience', 'extend', 'refine', 'better', 'usability'],
  refactor: ['refactor', 'clean up', 'cleanup', 'restructure', 'extract', 'rename', 'simplify', 'technical design', 'decouple', 'split module'],
  tech_debt: ['tech debt', 'technical debt', 'deprecated', 'legacy', 'dead code', 'duplication', 'duplicate code', 'maintainability', 'lint warning'],
  test: ['add tests', 'test coverage', 'write tests', 'unit test', 'integration test', 'e2e test', 'flaky test', 'test suite', 'coverage'],
  ci_failure: ['ci', 'pipeline', 'workflow failure', 'build failed', 'build is failing', 'github actions', 'gitlab ci', 'jenkins', 'continuous integration'],
  dependency: ['dependency', 'dependencies', 'upgrade', 'bump', 'outdated', 'npm package', 'library version', 'cve in', 'renovate', 'dependabot'],
  security: ['security', 'vulnerability', 'cve', 'xss', 'csrf', 'sql injection', 'auth bypass', 'secret', 'sanitize', 'insecure', 'privilege escalation', 'ssrf'],
  documentation: ['documentation', 'docs', 'readme', 'docstring', 'changelog', 'guide', 'tutorial', 'comments'],
  performance: ['performance', 'slow', 'latency', 'memory leak', 'cpu', 'throughput', 'optimize performance', 'cache', 'o(n^2)', 'bottleneck'],
  cross_repo: ['multiple repositories', 'cross-repo', 'cross repo', 'another repository', 'monorepo packages', 'downstream repo', 'upstream repo'],
  release: ['release', 'version bump', 'publish', 'tag', 'release notes', 'prepare release'],
};

/**
 * Deterministic keyword classifier. The orchestrator can ask a model to refine the
 * result, but this guarantees classification works offline and is testable.
 */
export function classifyTaskType(title: string, description: string): ClassificationResult {
  const text = `${title} ${title} ${description}`.toLowerCase();
  const scores: Record<string, number> = {};
  const matched: string[] = [];
  for (const [type, patterns] of Object.entries(TYPE_PATTERNS)) {
    let score = 0;
    for (const p of patterns) {
      if (text.includes(p)) {
        score += p.includes(' ') ? 2 : 1;
        if (type === 'bug_fix' || type === 'feature') score += title.toLowerCase().includes(p) ? 1 : 0;
        matched.push(`${type}:${p}`);
      }
    }
    scores[type] = score;
  }
  // A test-only request should not be classified as a bug even if "failing" appears.
  if (scores.test > 0 && scores.test >= (scores.bug_fix ?? 0) && /add|write|improve/.test(text)) {
    scores.test += 1;
  }
  if (scores.ci_failure >= 3) scores.bug_fix = Math.min(scores.bug_fix, scores.ci_failure - 1);
  if (scores.documentation >= 2 && scores.feature <= 1) scores.feature = 0;

  let best: TaskType = 'unknown';
  let bestScore = 0;
  for (const [type, score] of Object.entries(scores)) {
    if (score > bestScore) {
      bestScore = score;
      best = type as TaskType;
    }
  }
  if (bestScore === 0) return { type: 'feature', confidence: 0.3, scores, matched };
  const total = Object.values(scores).reduce((a, b) => a + b, 0) || 1;
  return {
    type: best,
    confidence: Math.min(0.98, Math.max(0.4, bestScore / total + 0.25)),
    scores,
    matched: matched.slice(0, 20),
  };
}

/** Parse test-runner output into pass/fail counts where possible. */
export function parseTestCounts(output: string): { passed: number; failed: number; total: number } {
  const first = (patterns: RegExp[]): number | null => {
    for (const pattern of patterns) {
      const match = output.match(pattern);
      if (match) return Number.parseInt(match[1], 10) || 0;
    }
    return null;
  };
  const passed = first([
    /(\d+)\s+(?:tests?\s+)?passed\b/i,
    /(\d+)\s+passing\b/i,
    /#\s*pass\s+(\d+)/i,
    /(\d+)\s+successful\b/i,
  ]);
  const failed = first([
    /(\d+)\s+(?:tests?\s+)?failed\b/i,
    /(\d+)\s+failing\b/i,
    /#\s*fail\s+(\d+)/i,
    /(\d+)\s+failures?\b/i,
  ]);
  if (passed === null && failed === null) return { passed: 0, failed: 0, total: 0 };
  const p = passed ?? 0;
  const f = failed ?? 0;
  return { passed: p, failed: f, total: p + f };
}

export function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length;
}

export function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

export function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

export function ensureTrailingNewline(value: string): string {
  return value.endsWith('\n') ? value : `${value}\n`;
}

export function stripAnsi(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\u001b\[[0-9;]*m/g, '');
}
