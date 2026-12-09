import type { ExecutionPlan, PlanStep, ReviewFinding, RepoProfile, TaskRecord, TaskType } from '@shipyard/shared';
import { newId, nowIso } from '@shipyard/shared';

export interface ClassificationResult {
  type: TaskType;
  confidence: number;
  reasoning: string;
  suggestedTitle: string;
}

const TYPE_KEYWORDS: { type: TaskType; terms: string[]; weight?: number }[] = [
  { type: 'security', terms: ['security', 'vulnerability', 'cve', 'xss', 'csrf', 'injection', 'secret leak', 'exploit', 'ssrf', 'path traversal'], weight: 2 },
  { type: 'ci_failure', terms: ['ci', 'pipeline', 'workflow', 'build failed', 'check failed', 'github actions', 'gitlab ci', 'flaky'], weight: 1.6 },
  { type: 'bug_fix', terms: ['bug', 'error', 'crash', 'broken', 'fix', 'regression', 'exception', 'fails', 'failure', 'incorrect', 'panic'], weight: 1.2 },
  { type: 'dependency', terms: ['dependency', 'dependencies', 'upgrade', 'bump', 'version', 'cve package', 'lockfile'], weight: 1.4 },
  { type: 'documentation', terms: ['docs', 'documentation', 'readme', 'guide', 'typo', 'comment'], weight: 1.2 },
  { type: 'refactor', terms: ['refactor', 'clean up', 'restructure', 'extract', 'simplify', 'tech debt', 'duplicate'], weight: 1.3 },
  { type: 'test', terms: ['test', 'coverage', 'unit test', 'integration test', 'test suite'], weight: 1.1 },
  { type: 'performance', terms: ['performance', 'slow', 'latency', 'memory', 'cpu', 'optimize', 'throughput'], weight: 1.3 },
  { type: 'release', terms: ['release', 'changelog', 'version bump', 'tag', 'publish'], weight: 1.3 },
  { type: 'cross_repo', terms: ['multiple repositories', 'cross-repo', 'monorepo', 'both repos', 'several repos'], weight: 1.5 },
  { type: 'enhancement', terms: ['improve', 'enhance', 'better', 'usability', 'polish'], weight: 1.0 },
  { type: 'feature', terms: ['add', 'implement', 'support', 'new', 'feature', 'introduce', 'allow'], weight: 0.9 },
];

/**
 * Deterministic fallback classifier. It is intentionally conservative: the task
 * type is already supplied by the caller, and this only fills gaps or suggests a
 * correction when the caller asks for classification.
 */
export function classifyTask(text: string, hint?: TaskType): ClassificationResult {
  const lower = text.toLowerCase();
  const scores = new Map<TaskType, number>();
  for (const entry of TYPE_KEYWORDS) {
    let score = 0;
    for (const term of entry.terms) {
      const matches = lower.split(term).length - 1;
      if (matches > 0) score += matches * (entry.weight ?? 1);
    }
    if (score > 0) scores.set(entry.type, score);
  }
  if (hint && hint !== 'unknown') scores.set(hint, (scores.get(hint) ?? 0) + 2);
  const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const [type, score] = sorted[0] ?? ['unknown', 0];
  const total = sorted.reduce((sum, [, value]) => sum + value, 0) || 1;
  const firstLine = text.split('\n').map((line) => line.trim()).find(Boolean) ?? 'Untitled task';
  return {
    type,
    confidence: Math.min(0.95, Math.max(0.3, score / total + (hint && hint === type ? 0.25 : 0))),
    reasoning: sorted.length ? `matched ${type.replace('_', ' ')} signals (${sorted.slice(0, 3).map(([name, value]) => `${name}:${value.toFixed(1)}`).join(', ')})` : 'no strong keyword signal',
    suggestedTitle: firstLine.replace(/^#+\s*/, '').slice(0, 120),
  };
}

/** Extract the first JSON object or array from free-form model output. */
export function extractJson<T = unknown>(text: string): T | null {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const candidates: { index: number; text: string }[] = [];
  for (const startChar of ['{', '[']) {
    const start = cleaned.indexOf(startChar);
    if (start < 0) continue;
    const endChar = startChar === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < cleaned.length; index += 1) {
      const char = cleaned[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === startChar) depth += 1;
      else if (char === endChar) {
        depth -= 1;
        if (depth === 0) {
          candidates.push({ index: start, text: cleaned.slice(start, index + 1) });
          break;
        }
      }
    }
  }
  for (const candidate of candidates.sort((a, b) => a.index - b.index)) {
    try {
      return JSON.parse(candidate.text) as T;
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

export interface ParsedPlan {
  plan: ExecutionPlan;
  warnings: string[];
}

/** Convert architect JSON into a stored plan, repairing common omissions. */
export function parsePlan(text: string, task: TaskRecord): ParsedPlan {
  const raw = extractJson<Record<string, unknown>>(text);
  if (!raw) return { plan: fallbackPlan(task), warnings: ['architect output was not valid JSON; used a minimal fallback plan'] };
  const warnings: string[] = [];
  const stepsInput = Array.isArray(raw.steps) ? raw.steps : [];
  const steps: PlanStep[] = stepsInput
    .map((value, index) => {
      const step = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
      const role = ['developer', 'qe', 'reviewer', 'documentation', 'release', 'architect', 'product', 'ci'].includes(String(step.agentRole))
        ? (String(step.agentRole) as PlanStep['agentRole'])
        : 'developer';
      const title = String(step.title ?? '').trim() || `Step ${index + 1}`;
      const description = String(step.description ?? '').trim() || title;
      return {
        id: newId('step'),
        index,
        title: title.slice(0, 160),
        description: description.slice(0, 2000),
        agentRole: role,
        skills: Array.isArray(step.skills) ? step.skills.map(String).slice(0, 10) : [],
        dependsOn: [],
        status: 'pending' as const,
        attempts: 0,
        maxAttempts: 2,
        output: null,
        error: null,
        startedAt: null,
        finishedAt: null,
      };
    })
    .slice(0, 20);
  if (steps.length === 0) {
    warnings.push('architect plan had no steps; used a minimal fallback plan');
    return { plan: fallbackPlan(task), warnings };
  }
  const validation = raw.validation && typeof raw.validation === 'object' ? (raw.validation as Record<string, unknown>) : {};
  return {
    plan: {
      id: newId('plan'),
      objective: String(raw.objective ?? task.title).slice(0, 2000),
      taskType: task.type,
      summary: String(raw.summary ?? '').slice(0, 4000) || `Plan for ${task.title}`,
      steps,
      risks: Array.isArray(raw.risks) ? raw.risks.map(String).slice(0, 20) : [],
      validation: {
        commands: Array.isArray(validation.commands) ? validation.commands.map(String).slice(0, 20) : [],
        criteria: Array.isArray(validation.criteria) ? validation.criteria.map(String).slice(0, 30) : task.acceptanceCriteria,
      },
      approvedAt: null,
      approvedBy: null,
      createdAt: nowIso(),
    },
    warnings,
  };
}

export function fallbackPlan(task: TaskRecord): ExecutionPlan {
  const steps: PlanStep[] = [
    {
      id: newId('step'),
      index: 0,
      title: 'Inspect the relevant code and tests',
      description: `Read the code paths relevant to: ${task.description.slice(0, 500)}`,
      agentRole: 'developer',
      skills: ['repository-exploration'],
      dependsOn: [],
      status: 'pending',
      attempts: 0,
      maxAttempts: 2,
      output: null,
      error: null,
      startedAt: null,
      finishedAt: null,
    },
    {
      id: newId('step'),
      index: 1,
      title: 'Implement the smallest correct change',
      description: 'Implement the change and add focused tests for the affected behavior.',
      agentRole: 'developer',
      skills: ['feature-development'],
      dependsOn: [],
      status: 'pending',
      attempts: 0,
      maxAttempts: 2,
      output: null,
      error: null,
      startedAt: null,
      finishedAt: null,
    },
    {
      id: newId('step'),
      index: 2,
      title: 'Run tests and review the diff',
      description: 'Run the repository test suite, fix failures, and review the diff for regressions.',
      agentRole: 'qe',
      skills: ['test-execution', 'quality-assessment'],
      dependsOn: [],
      status: 'pending',
      attempts: 0,
      maxAttempts: 2,
      output: null,
      error: null,
      startedAt: null,
      finishedAt: null,
    },
  ];
  return {
    id: newId('plan'),
    objective: task.title,
    taskType: task.type,
    summary: `Minimal plan for ${task.title}: inspect, implement, verify.`,
    steps,
    risks: ['Fallback plan: the architect did not return a structured plan, so the change may need broader exploration.'],
    validation: { commands: [], criteria: task.acceptanceCriteria },
    approvedAt: null,
    approvedBy: null,
    createdAt: nowIso(),
  };
}

/** Parse reviewer JSON into findings, discarding malformed entries. */
export function parseFindings(text: string): { findings: ReviewFinding[]; warnings: string[] } {
  const raw = extractJson<unknown>(text);
  const values = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as any).findings) ? (raw as any).findings : null;
  if (!values) return { findings: [], warnings: ['reviewer output was not a JSON array of findings'] };
  const findings: ReviewFinding[] = [];
  for (const value of values.slice(0, 50)) {
    if (!value || typeof value !== 'object') continue;
    const item = value as Record<string, unknown>;
    const severity = ['critical', 'high', 'medium', 'low'].includes(String(item.severity)) ? (String(item.severity) as ReviewFinding['severity']) : 'medium';
    const title = String(item.title ?? '').trim();
    const detail = String(item.detail ?? '').trim();
    if (!title && !detail) continue;
    findings.push({
      id: newId('finding'),
      severity,
      category: String(item.category ?? 'correctness').slice(0, 80),
      title: (title || detail.slice(0, 100)).slice(0, 200),
      detail: detail.slice(0, 4000),
      file: item.file === null || item.file === undefined ? null : String(item.file).slice(0, 500),
      line: Number.isFinite(Number(item.line)) ? Number(item.line) : null,
      suggestion: item.suggestion === null || item.suggestion === undefined ? null : String(item.suggestion).slice(0, 2000),
      status: 'open',
      source: 'reviewer',
      createdAt: nowIso(),
    });
  }
  return { findings, warnings: [] };
}

/** A short repository brief that fits comfortably in a system context. */
export function repositoryBrief(profile: RepoProfile | null): string {
  if (!profile) return 'No repository profile is available yet.';
  const commands = Object.entries(profile.commands)
    .filter(([, command]) => command)
    .map(([name, command]) => `- ${name}: ${command!.command}`)
    .join('\n');
  return [
    `Repository: ${profile.repoName}`,
    profile.architectureSummary,
    `Languages: ${profile.languages.slice(0, 5).map((language) => `${language.name} ${language.pct}%`).join(', ')}`,
    `Frameworks: ${profile.frameworks.join(', ') || 'none detected'}`,
    `Tests: ${profile.testFrameworks.join(', ') || 'none detected'}; dirs: ${profile.testDirs.join(', ') || 'none'}`,
    commands ? `Detected commands:\n${commands}` : 'No commands detected.',
    profile.riskAreas.length ? `Risk areas:\n${profile.riskAreas.map((risk) => `- ${risk}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
