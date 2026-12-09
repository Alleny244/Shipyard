import type { DatabaseSync } from 'node:sqlite';
import {
  newId,
  nowIso,
  type AgentRunRecord,
  type AuditEvent,
  type CommandRecord,
  type ProviderConfigRecord,
  type ProactiveProposal,
  type PullRequestInfo,
  type RepositoryConfig,
  type RepositoryRecord,
  type ReviewFinding,
  type SettingsRecord,
  type ShipyardEvent,
  type TaskRecord,
  type ToolInvocationRecord,
} from '@shipyard/shared';
import { openDatabase, closeDatabase, SCHEMA_VERSION } from './db.js';
import { SecretsVault } from './secrets.js';

type Row = Record<string, any>;

const json = (value: unknown): string => JSON.stringify(value ?? null);
const parse = <T>(value: string | null | undefined, fallback: T): T => {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};
const flag = (value: unknown): boolean => value === 1 || value === true;

export function emptyMetrics(): TaskRecord['metrics'] {
  return {
    stepsTotal: 0,
    stepsCompleted: 0,
    agentRuns: 0,
    toolCalls: 0,
    commands: 0,
    inputTokens: 0,
    outputTokens: 0,
    durationMs: 0,
    testsRun: 0,
    testsPassed: 0,
    testsFailed: 0,
  };
}

export function defaultRepositoryConfig(): RepositoryConfig {
  return {
    instructions: '',
    installCommand: null,
    buildCommand: null,
    testCommand: null,
    lintCommand: null,
    typecheckCommand: null,
    securityCommand: null,
    containerImage: null,
    sandbox: 'auto',
    autoPush: false,
    autoCreatePr: false,
    env: {},
    testTimeoutSeconds: 900,
  };
}

export function defaultSettings(): SettingsRecord {
  return {
    defaultProviderId: 'replay',
    defaultModel: 'replay-demo',
    defaults: {
      autonomy: 'supervised',
      autoPush: false,
      autoCreatePr: false,
      maxReviewIterations: 3,
    },
    autonomy: {
      requirePlanApproval: true,
      allowPush: false,
      allowMerge: false,
      allowDeploy: false,
    },
    reviewLoop: { enabled: true, maxIterations: 3 },
    scheduler: {
      enabled: false,
      intervalMinutes: 60,
      detectors: ['dependencies', 'security', 'test-health', 'documentation', 'ci'],
      autoExecute: false,
      autonomy: 'supervised',
    },
    sandbox: {
      defaultDriver: 'local',
      containerRuntime: 'auto',
      networkInContainer: false,
      commandTimeoutSeconds: 900,
    },
    llm: { temperature: 0.2, maxTokens: 8192, requestTimeoutMs: 180_000 },
    skills: { allowExternal: true, compatibilityRange: '>=0.1.0' },
    updatedAt: nowIso(),
  };
}

export interface ProviderSeed {
  id: string;
  kind: ProviderConfigRecord['kind'];
  label: string;
  baseUrl: string | null;
  defaultModel: string;
  enabled: boolean;
  isDefault: boolean;
}

export const DEFAULT_PROVIDERS: ProviderSeed[] = [
  { id: 'replay', kind: 'replay', label: 'Replay (offline, deterministic)', baseUrl: null, defaultModel: 'replay-demo', enabled: true, isDefault: true },
  { id: 'openai', kind: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4.1', enabled: false, isDefault: false },
  { id: 'anthropic', kind: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-sonnet-4-5', enabled: false, isDefault: false },
  { id: 'gemini', kind: 'gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', defaultModel: 'gemini-2.5-pro', enabled: false, isDefault: false },
  { id: 'ollama', kind: 'ollama', label: 'Ollama (local)', baseUrl: 'http://127.0.0.1:11434', defaultModel: 'qwen2.5-coder:7b', enabled: false, isDefault: false },
  { id: 'openai-compatible', kind: 'openai-compatible', label: 'OpenAI-compatible endpoint', baseUrl: null, defaultModel: 'local-model', enabled: false, isDefault: false },
];

export interface StoreOptions {
  dataDir?: string;
  dbPath?: string;
  inMemory?: boolean;
  masterKey?: string;
  seed?: boolean;
}

export interface TaskQuery {
  status?: TaskRecord['status'] | TaskRecord['status'][];
  repositoryId?: string;
  type?: TaskRecord['type'];
  search?: string;
  limit?: number;
  offset?: number;
}

export interface DashboardStats {
  tasks: { total: number; running: number; awaitingApproval: number; completed: number; failed: number; cancelled: number; autonomous: number };
  repositories: number;
  providers: { total: number; enabled: number };
  proposals: { open: number; total: number };
  deliveries: { pullRequests: number; pushedBranches: number };
  openPullRequests: number;
  successRate: number;
  agentRuns: number;
  toolCalls: number;
  tests: { passed: number; failed: number };
  skills?: number;
  recentTasks: TaskRecord[];
  schemaVersion: number;
}

function rowToTask(row: Row): TaskRecord {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    type: row.type,
    typeConfidence: row.type_confidence,
    status: row.status,
    phase: row.phase,
    repositoryId: row.repository_id ?? null,
    providerId: row.provider_id,
    model: row.model,
    autonomy: row.autonomy,
    baseBranch: row.base_branch,
    branch: row.branch ?? null,
    workspacePath: row.workspace_path ?? null,
    plan: parse(row.plan_json, null),
    acceptanceCriteria: parse(row.acceptance_criteria_json, []),
    skillNames: parse(row.skill_names_json, []),
    findings: parse<ReviewFinding[]>(row.findings_json, []),
    summary: row.summary ?? null,
    error: row.error ?? null,
    pr: parse<PullRequestInfo | null>(row.pr_json, null),
    reviewIterations: row.review_iterations,
    maxReviewIterations: row.max_review_iterations,
    autoPush: flag(row.auto_push),
    autoCreatePr: flag(row.auto_create_pr),
    metrics: parse(row.metrics_json, emptyMetrics()),
    metadata: parse(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at ?? null,
    finishedAt: row.finished_at ?? null,
  };
}

function rowToAgentRun(row: Row): AgentRunRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    stepId: row.step_id ?? null,
    role: row.role,
    providerId: row.provider_id,
    model: row.model,
    status: row.status,
    inputSummary: row.input_summary,
    output: row.output ?? null,
    iterations: row.iterations,
    toolCallCount: row.tool_call_count,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    error: row.error ?? null,
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
  };
}

function rowToRepository(row: Row): RepositoryRecord {
  return {
    id: row.id,
    provider: row.provider,
    fullName: row.full_name,
    url: row.url,
    defaultBranch: row.default_branch,
    cloneUrl: row.clone_url ?? null,
    localPath: row.local_path ?? null,
    description: row.description,
    private: flag(row.private),
    config: { ...defaultRepositoryConfig(), ...parse(row.config_json, {}) },
    profile: parse(row.profile_json, null),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastAnalyzedAt: row.last_analyzed_at ?? null,
  };
}

function rowToProvider(row: Row): ProviderConfigRecord {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    baseUrl: row.base_url ?? null,
    defaultModel: row.default_model,
    apiKeySecret: row.api_key_secret ?? null,
    enabled: flag(row.enabled),
    isDefault: flag(row.is_default),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToProposal(row: Row): ProactiveProposal {
  return {
    id: row.id,
    repositoryId: row.repository_id,
    detector: row.detector,
    title: row.title,
    description: row.description,
    taskType: row.task_type,
    priority: row.priority,
    evidence: row.evidence,
    status: row.status,
    taskId: row.task_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(patch)) return (patch === undefined ? base : (patch as T));
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const current = (base as Record<string, unknown>)[key];
    result[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value;
  }
  return result as T;
}

/**
 * SQLite-backed persistence for every Shipyard entity. All access goes through
 * this class so the storage engine can be swapped without touching the app.
 */
export class ShipyardStore {
  readonly db: DatabaseSync;
  readonly vault: SecretsVault;
  readonly dbPath: string;
  readonly dataDir: string;
  readonly schemaVersion = SCHEMA_VERSION;

  private constructor(db: DatabaseSync, dbPath: string, dataDir: string, vault: SecretsVault) {
    this.db = db;
    this.dbPath = dbPath;
    this.dataDir = dataDir;
    this.vault = vault;
  }

  static open(options: StoreOptions = {}): ShipyardStore {
    const dataDir = options.dataDir ?? process.env.SHIPYARD_DATA_DIR ?? '.shipyard';
    const opened = openDatabase({ dataDir, dbPath: options.dbPath, inMemory: options.inMemory });
    const store = new ShipyardStore(opened.db, opened.dbPath, dataDir, SecretsVault.open(dataDir, options.masterKey));
    if (options.seed !== false) store.seedDefaults();
    return store;
  }

  close(): void {
    closeDatabase(this.db);
  }

  seedDefaults(): void {
    const providerCount = this.db.prepare('SELECT COUNT(*) AS n FROM providers').get() as { n: number };
    if (Number(providerCount.n) === 0) {
      for (const seed of DEFAULT_PROVIDERS) this.upsertProvider(seed);
    }
    const settingsRow = this.db.prepare("SELECT id FROM settings WHERE id = 'global'").get();
    if (!settingsRow) {
      this.db
        .prepare("INSERT INTO settings (id, data_json, updated_at) VALUES ('global', ?, ?)")
        .run(json(defaultSettings()), nowIso());
    }
  }

  // -------------------------------------------------------------------------
  // Tasks
  // -------------------------------------------------------------------------

  insertTask(task: TaskRecord): TaskRecord {
    this.db
      .prepare(
        `INSERT INTO tasks (id, title, description, type, type_confidence, status, phase, repository_id, provider_id, model, autonomy,
          base_branch, branch, workspace_path, plan_json, acceptance_criteria_json, skill_names_json, findings_json, summary, error, pr_json,
          review_iterations, max_review_iterations, auto_push, auto_create_pr, metrics_json, metadata_json, created_at, updated_at, started_at, finished_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        task.id,
        task.title,
        task.description,
        task.type,
        task.typeConfidence,
        task.status,
        task.phase,
        task.repositoryId,
        task.providerId,
        task.model,
        task.autonomy,
        task.baseBranch,
        task.branch,
        task.workspacePath,
        task.plan ? json(task.plan) : null,
        json(task.acceptanceCriteria),
        json(task.skillNames),
        json(task.findings),
        task.summary,
        task.error,
        task.pr ? json(task.pr) : null,
        task.reviewIterations,
        task.maxReviewIterations,
        task.autoPush ? 1 : 0,
        task.autoCreatePr ? 1 : 0,
        json(task.metrics),
        json(task.metadata),
        task.createdAt,
        task.updatedAt,
        task.startedAt,
        task.finishedAt,
      );
    return task;
  }

  getTask(id: string): TaskRecord | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToTask(row) : null;
  }

  listTasks(query: TaskQuery = {}): TaskRecord[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.status) {
      const statuses = Array.isArray(query.status) ? query.status : [query.status];
      if (statuses.length > 0) {
        where.push(`status IN (${statuses.map(() => '?').join(',')})`);
        params.push(...statuses);
      }
    }
    if (query.repositoryId) {
      where.push('repository_id = ?');
      params.push(query.repositoryId);
    }
    if (query.type) {
      where.push('type = ?');
      params.push(query.type);
    }
    if (query.search) {
      where.push('(title LIKE ? OR description LIKE ?)');
      params.push(`%${query.search}%`, `%${query.search}%`);
    }
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 500);
    const offset = Math.max(query.offset ?? 0, 0);
    const sql = `SELECT * FROM tasks ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ? OFFSET ?`;
    const rows = this.db.prepare(sql).all(...(params as any[]), limit, offset) as Row[];
    return rows.map(rowToTask);
  }

  countTasks(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n);
  }

  updateTask(id: string, patch: Partial<TaskRecord>): TaskRecord {
    const current = this.getTask(id);
    if (!current) throw new Error(`task not found: ${id}`);
    const next: TaskRecord = { ...current, ...patch, id, createdAt: current.createdAt, updatedAt: patch.updatedAt ?? nowIso() };
    this.db
      .prepare(
        `UPDATE tasks SET title=?, description=?, type=?, type_confidence=?, status=?, phase=?, repository_id=?, provider_id=?, model=?, autonomy=?,
          base_branch=?, branch=?, workspace_path=?, plan_json=?, acceptance_criteria_json=?, skill_names_json=?, findings_json=?, summary=?, error=?, pr_json=?,
          review_iterations=?, max_review_iterations=?, auto_push=?, auto_create_pr=?, metrics_json=?, metadata_json=?, updated_at=?, started_at=?, finished_at=?
         WHERE id=?`,
      )
      .run(
        next.title,
        next.description,
        next.type,
        next.typeConfidence,
        next.status,
        next.phase,
        next.repositoryId,
        next.providerId,
        next.model,
        next.autonomy,
        next.baseBranch,
        next.branch,
        next.workspacePath,
        next.plan ? json(next.plan) : null,
        json(next.acceptanceCriteria),
        json(next.skillNames),
        json(next.findings),
        next.summary,
        next.error,
        next.pr ? json(next.pr) : null,
        next.reviewIterations,
        next.maxReviewIterations,
        next.autoPush ? 1 : 0,
        next.autoCreatePr ? 1 : 0,
        json(next.metrics),
        json(next.metadata),
        next.updatedAt,
        next.startedAt,
        next.finishedAt,
        id,
      );
    return next;
  }

  // -------------------------------------------------------------------------
  // Agent runs, tools, commands
  // -------------------------------------------------------------------------

  insertAgentRun(run: AgentRunRecord): AgentRunRecord {
    this.db
      .prepare(
        `INSERT INTO agent_runs (id, task_id, step_id, role, provider_id, model, status, input_summary, output, iterations, tool_call_count,
          input_tokens, output_tokens, error, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        run.id,
        run.taskId,
        run.stepId,
        run.role,
        run.providerId,
        run.model,
        run.status,
        run.inputSummary,
        run.output,
        run.iterations,
        run.toolCallCount,
        run.inputTokens,
        run.outputTokens,
        run.error,
        run.startedAt,
        run.finishedAt,
      );
    return run;
  }

  finishAgentRun(
    id: string,
    patch: Partial<Pick<AgentRunRecord, 'status' | 'output' | 'iterations' | 'toolCallCount' | 'inputTokens' | 'outputTokens' | 'error' | 'finishedAt'>>,
  ): void {
    const current = this.db.prepare('SELECT * FROM agent_runs WHERE id = ?').get(id) as Row | undefined;
    if (!current) return;
    const run = { ...rowToAgentRun(current), ...patch };
    this.db
      .prepare(
        'UPDATE agent_runs SET status=?, output=?, iterations=?, tool_call_count=?, input_tokens=?, output_tokens=?, error=?, finished_at=? WHERE id=?',
      )
      .run(run.status, run.output, run.iterations, run.toolCallCount, run.inputTokens, run.outputTokens, run.error, run.finishedAt ?? nowIso(), id);
  }

  listAgentRuns(taskId: string): AgentRunRecord[] {
    const rows = this.db.prepare('SELECT * FROM agent_runs WHERE task_id = ? ORDER BY started_at ASC').all(taskId) as Row[];
    return rows.map(rowToAgentRun);
  }

  insertToolInvocation(record: ToolInvocationRecord): ToolInvocationRecord {
    this.db
      .prepare(
        'INSERT INTO tool_invocations (id, task_id, agent_run_id, tool, args_json, result_summary, is_error, duration_ms, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      )
      .run(
        record.id,
        record.taskId,
        record.agentRunId,
        record.tool,
        json(record.args),
        record.resultSummary,
        record.isError ? 1 : 0,
        record.durationMs,
        record.createdAt,
      );
    return record;
  }

  listToolInvocations(taskId: string, limit = 200): ToolInvocationRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM tool_invocations WHERE task_id = ? ORDER BY created_at ASC LIMIT ?')
      .all(taskId, limit) as Row[];
    return rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      agentRunId: row.agent_run_id ?? null,
      tool: row.tool,
      args: parse(row.args_json, {}),
      resultSummary: row.result_summary,
      isError: flag(row.is_error),
      durationMs: row.duration_ms,
      createdAt: row.created_at,
    }));
  }

  insertCommand(record: CommandRecord): CommandRecord {
    this.db
      .prepare(
        `INSERT INTO commands (id, task_id, command, cwd, exit_code, duration_ms, stdout_tail, stderr_tail, blocked, block_reason, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        record.id,
        record.taskId,
        record.command,
        record.cwd,
        record.exitCode,
        record.durationMs,
        record.stdoutTail,
        record.stderrTail,
        record.blocked ? 1 : 0,
        record.blockReason,
        record.createdAt,
      );
    return record;
  }

  listCommands(taskId: string, limit = 200): CommandRecord[] {
    const rows = this.db.prepare('SELECT * FROM commands WHERE task_id = ? ORDER BY created_at ASC LIMIT ?').all(taskId, limit) as Row[];
    return rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      command: row.command,
      cwd: row.cwd,
      exitCode: row.exit_code ?? null,
      durationMs: row.duration_ms,
      stdoutTail: row.stdout_tail,
      stderrTail: row.stderr_tail,
      blocked: flag(row.blocked),
      blockReason: row.block_reason ?? null,
      createdAt: row.created_at,
    }));
  }

  // -------------------------------------------------------------------------
  // Audit + events
  // -------------------------------------------------------------------------

  appendAudit(event: AuditEvent): AuditEvent {
    this.db
      .prepare('INSERT INTO audit_events (id, ts, actor, action, task_id, repository_id, severity, detail, metadata_json) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(event.id, event.ts, event.actor, event.action, event.taskId, event.repositoryId, event.severity, event.detail, json(event.metadata));
    return event;
  }

  listAudit(options: { limit?: number; taskId?: string; severity?: AuditEvent['severity'] } = {}): AuditEvent[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (options.taskId) {
      where.push('task_id = ?');
      params.push(options.taskId);
    }
    if (options.severity) {
      where.push('severity = ?');
      params.push(options.severity);
    }
    const sql = `SELECT * FROM audit_events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ts DESC LIMIT ?`;
    const rows = this.db.prepare(sql).all(...(params as any[]), Math.min(options.limit ?? 100, 1000)) as Row[];
    return rows.map((row) => ({
      id: row.id,
      ts: row.ts,
      actor: row.actor,
      action: row.action,
      taskId: row.task_id ?? null,
      repositoryId: row.repository_id ?? null,
      severity: row.severity,
      detail: row.detail,
      metadata: parse(row.metadata_json, {}),
    }));
  }

  appendEvent(event: ShipyardEvent): void {
    this.db
      .prepare('INSERT INTO event_log (id, type, task_id, payload_json, ts) VALUES (?,?,?,?,?)')
      .run(event.id, event.type, event.taskId, json(event), event.ts);
  }

  listEvents(taskId: string, afterSeq = 0, limit = 1000): ShipyardEvent[] {
    const rows = this.db
      .prepare('SELECT seq, payload_json FROM event_log WHERE task_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
      .all(taskId, afterSeq, Math.min(limit, 5000)) as Row[];
    return rows.map((row) => ({ ...parse<ShipyardEvent>(row.payload_json, {} as ShipyardEvent), seq: Number(row.seq) }));
  }

  // -------------------------------------------------------------------------
  // Repositories
  // -------------------------------------------------------------------------

  insertRepository(repo: RepositoryRecord): RepositoryRecord {
    this.db
      .prepare(
        `INSERT INTO repositories (id, provider, full_name, url, default_branch, clone_url, local_path, description, private, config_json, profile_json,
          created_at, updated_at, last_analyzed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        repo.id,
        repo.provider,
        repo.fullName,
        repo.url,
        repo.defaultBranch,
        repo.cloneUrl,
        repo.localPath,
        repo.description,
        repo.private ? 1 : 0,
        json(repo.config),
        repo.profile ? json(repo.profile) : null,
        repo.createdAt,
        repo.updatedAt,
        repo.lastAnalyzedAt,
      );
    return repo;
  }

  getRepository(id: string): RepositoryRecord | null {
    const row = this.db.prepare('SELECT * FROM repositories WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToRepository(row) : null;
  }

  findRepositoryByFullName(provider: RepositoryRecord['provider'], fullName: string): RepositoryRecord | null {
    const row = this.db.prepare('SELECT * FROM repositories WHERE provider = ? AND full_name = ?').get(provider, fullName) as Row | undefined;
    return row ? rowToRepository(row) : null;
  }

  listRepositories(): RepositoryRecord[] {
    return (this.db.prepare('SELECT * FROM repositories ORDER BY created_at ASC').all() as Row[]).map(rowToRepository);
  }

  updateRepository(id: string, patch: Partial<RepositoryRecord>): RepositoryRecord {
    const current = this.getRepository(id);
    if (!current) throw new Error(`repository not found: ${id}`);
    const next = { ...current, ...patch, id, createdAt: current.createdAt, updatedAt: patch.updatedAt ?? nowIso() };
    this.db
      .prepare(
        `UPDATE repositories SET full_name=?, url=?, default_branch=?, clone_url=?, local_path=?, description=?, private=?, config_json=?, profile_json=?,
          updated_at=?, last_analyzed_at=? WHERE id=?`,
      )
      .run(
        next.fullName,
        next.url,
        next.defaultBranch,
        next.cloneUrl,
        next.localPath,
        next.description,
        next.private ? 1 : 0,
        json(next.config),
        next.profile ? json(next.profile) : null,
        next.updatedAt,
        next.lastAnalyzedAt,
        id,
      );
    return next;
  }

  deleteRepository(id: string): void {
    this.db.prepare('DELETE FROM repositories WHERE id = ?').run(id);
  }

  // -------------------------------------------------------------------------
  // Providers
  // -------------------------------------------------------------------------

  upsertProvider(input: Omit<ProviderConfigRecord, 'apiKeySecret' | 'createdAt' | 'updatedAt'> & { apiKeySecret?: string | null }): ProviderConfigRecord {
    const existing = this.getProvider(input.id);
    const now = nowIso();
    const record: ProviderConfigRecord = {
      id: input.id,
      kind: input.kind,
      label: input.label,
      baseUrl: input.baseUrl ?? null,
      defaultModel: input.defaultModel,
      apiKeySecret: input.apiKeySecret ?? existing?.apiKeySecret ?? null,
      enabled: input.enabled,
      isDefault: input.isDefault,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (record.isDefault) this.db.prepare('UPDATE providers SET is_default = 0').run();
    this.db
      .prepare(
        `INSERT INTO providers (id, kind, label, base_url, default_model, api_key_secret, enabled, is_default, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, label=excluded.label, base_url=excluded.base_url, default_model=excluded.default_model,
           api_key_secret=excluded.api_key_secret, enabled=excluded.enabled, is_default=excluded.is_default, updated_at=excluded.updated_at`,
      )
      .run(
        record.id,
        record.kind,
        record.label,
        record.baseUrl,
        record.defaultModel,
        record.apiKeySecret,
        record.enabled ? 1 : 0,
        record.isDefault ? 1 : 0,
        record.createdAt,
        record.updatedAt,
      );
    return record;
  }

  getProvider(id: string): ProviderConfigRecord | null {
    const row = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToProvider(row) : null;
  }

  listProviders(): ProviderConfigRecord[] {
    return (this.db.prepare('SELECT * FROM providers ORDER BY is_default DESC, id ASC').all() as Row[]).map(rowToProvider);
  }

  getProviderApiKey(id: string): string | null {
    const provider = this.getProvider(id);
    return this.vault.decryptOptional(provider?.apiKeySecret);
  }

  deleteProvider(id: string): void {
    this.db.prepare('DELETE FROM providers WHERE id = ?').run(id);
  }

  setDefaultProvider(id: string): void {
    const provider = this.getProvider(id);
    if (!provider) throw new Error(`provider not found: ${id}`);
    this.db.prepare('UPDATE providers SET is_default = 0').run();
    this.db.prepare('UPDATE providers SET is_default = 1, updated_at = ? WHERE id = ?').run(nowIso(), id);
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  getSettings(): SettingsRecord {
    const row = this.db.prepare("SELECT * FROM settings WHERE id = 'global'").get() as Row | undefined;
    const base = defaultSettings();
    if (!row) return base;
    return { ...deepMerge(base, parse(row.data_json, {})), updatedAt: row.updated_at };
  }

  updateSettings(patch: unknown): SettingsRecord {
    const next = { ...deepMerge(this.getSettings(), patch), updatedAt: nowIso() };
    this.db
      .prepare("INSERT INTO settings (id, data_json, updated_at) VALUES ('global', ?, ?) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json, updated_at=excluded.updated_at")
      .run(json(next), next.updatedAt);
    return next;
  }

  // -------------------------------------------------------------------------
  // Proposals
  // -------------------------------------------------------------------------

  insertProposal(proposal: ProactiveProposal): ProactiveProposal {
    this.db
      .prepare(
        `INSERT INTO proposals (id, repository_id, detector, title, description, task_type, priority, evidence, status, task_id, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        proposal.id,
        proposal.repositoryId,
        proposal.detector,
        proposal.title,
        proposal.description,
        proposal.taskType,
        proposal.priority,
        proposal.evidence,
        proposal.status,
        proposal.taskId,
        proposal.createdAt,
        proposal.updatedAt,
      );
    return proposal;
  }

  getProposal(id: string): ProactiveProposal | null {
    const row = this.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToProposal(row) : null;
  }

  listProposals(options: { status?: ProactiveProposal['status']; repositoryId?: string; limit?: number } = {}): ProactiveProposal[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (options.status) {
      where.push('status = ?');
      params.push(options.status);
    }
    if (options.repositoryId) {
      where.push('repository_id = ?');
      params.push(options.repositoryId);
    }
    const sql = `SELECT * FROM proposals ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...(params as any[]), Math.min(options.limit ?? 100, 500)) as Row[]).map(rowToProposal);
  }

  updateProposal(id: string, patch: Partial<ProactiveProposal>): ProactiveProposal {
    const current = this.getProposal(id);
    if (!current) throw new Error(`proposal not found: ${id}`);
    const next: ProactiveProposal = { ...current, ...patch, id, createdAt: current.createdAt, updatedAt: patch.updatedAt ?? nowIso() };
    this.db
      .prepare('UPDATE proposals SET detector=?, title=?, description=?, task_type=?, priority=?, evidence=?, status=?, task_id=?, updated_at=? WHERE id=?')
      .run(next.detector, next.title, next.description, next.taskType, next.priority, next.evidence, next.status, next.taskId, next.updatedAt, id);
    return next;
  }

  // -------------------------------------------------------------------------
  // Artifacts
  // -------------------------------------------------------------------------

  insertArtifact(input: { taskId: string; kind: string; name: string; path?: string | null; content: string; metadata?: Record<string, unknown> }): string {
    const id = newId('art');
    this.db
      .prepare('INSERT INTO artifacts (id, task_id, kind, name, path, content, metadata_json, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, input.taskId, input.kind, input.name, input.path ?? null, input.content, json(input.metadata ?? {}), nowIso());
    return id;
  }

  listArtifacts(taskId: string): { id: string; kind: string; name: string; path: string | null; content: string; metadata: Record<string, unknown>; createdAt: string }[] {
    const rows = this.db.prepare('SELECT * FROM artifacts WHERE task_id = ? ORDER BY created_at ASC').all(taskId) as Row[];
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      name: row.name,
      path: row.path ?? null,
      content: row.content,
      metadata: parse(row.metadata_json, {}),
      createdAt: row.created_at,
    }));
  }

  // -------------------------------------------------------------------------
  // Dashboard
  // -------------------------------------------------------------------------

  stats(): DashboardStats {
    const count = (sql: string, ...params: unknown[]): number =>
      Number((this.db.prepare(sql).get(...(params as any[])) as { n: number }).n);
    const metrics = this.db
      .prepare("SELECT metrics_json FROM tasks WHERE status IN ('completed','failed','running')")
      .all() as Row[];
    let testsPassed = 0;
    let testsFailed = 0;
    for (const row of metrics) {
      const parsed = parse<{ testsPassed?: number; testsFailed?: number }>(row.metrics_json, {});
      testsPassed += Number(parsed.testsPassed ?? 0);
      testsFailed += Number(parsed.testsFailed ?? 0);
    }
    const completed = count("SELECT COUNT(*) AS n FROM tasks WHERE status = 'completed'");
    const failed = count("SELECT COUNT(*) AS n FROM tasks WHERE status = 'failed'");
    return {
      tasks: {
        total: count('SELECT COUNT(*) AS n FROM tasks'),
        running: count("SELECT COUNT(*) AS n FROM tasks WHERE status = 'running'"),
        awaitingApproval: count("SELECT COUNT(*) AS n FROM tasks WHERE status = 'awaiting_approval'"),
        completed,
        failed,
        cancelled: count("SELECT COUNT(*) AS n FROM tasks WHERE status = 'cancelled'"),
        autonomous: count("SELECT COUNT(*) AS n FROM tasks WHERE autonomy = 'autonomous'"),
      },
      repositories: count('SELECT COUNT(*) AS n FROM repositories'),
      providers: {
        total: count('SELECT COUNT(*) AS n FROM providers'),
        enabled: count('SELECT COUNT(*) AS n FROM providers WHERE enabled = 1'),
      },
      proposals: {
        open: count("SELECT COUNT(*) AS n FROM proposals WHERE status = 'proposed'"),
        total: count('SELECT COUNT(*) AS n FROM proposals'),
      },
      deliveries: {
        pullRequests: count('SELECT COUNT(*) AS n FROM tasks WHERE pr_json IS NOT NULL'),
        pushedBranches: count("SELECT COUNT(*) AS n FROM tasks WHERE branch IS NOT NULL AND status = 'completed'"),
      },
      openPullRequests: count("SELECT COUNT(*) AS n FROM tasks WHERE pr_json IS NOT NULL AND status != 'cancelled'"),
      successRate: completed + failed > 0 ? completed / (completed + failed) : 0,
      agentRuns: count('SELECT COUNT(*) AS n FROM agent_runs'),
      toolCalls: count('SELECT COUNT(*) AS n FROM tool_invocations'),
      tests: { passed: testsPassed, failed: testsFailed },
      recentTasks: this.listTasks({ limit: 8 }),
      schemaVersion: this.schemaVersion,
    };
  }
}
