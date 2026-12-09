import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Ordered schema migrations. `PRAGMA user_version` tracks the applied count, so
 * adding a migration is append-only and safe for existing installations.
 */
const MIGRATIONS: { name: string; sql: string }[] = [
  {
    name: '001-initial',
    sql: `
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        type TEXT NOT NULL,
        type_confidence REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        phase TEXT NOT NULL,
        repository_id TEXT,
        provider_id TEXT NOT NULL,
        model TEXT NOT NULL,
        autonomy TEXT NOT NULL,
        base_branch TEXT NOT NULL,
        branch TEXT,
        workspace_path TEXT,
        plan_json TEXT,
        acceptance_criteria_json TEXT NOT NULL DEFAULT '[]',
        skill_names_json TEXT NOT NULL DEFAULT '[]',
        findings_json TEXT NOT NULL DEFAULT '[]',
        summary TEXT,
        error TEXT,
        pr_json TEXT,
        review_iterations INTEGER NOT NULL DEFAULT 0,
        max_review_iterations INTEGER NOT NULL DEFAULT 3,
        auto_push INTEGER NOT NULL DEFAULT 0,
        auto_create_pr INTEGER NOT NULL DEFAULT 0,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT
      );
      CREATE INDEX idx_tasks_status ON tasks(status);
      CREATE INDEX idx_tasks_repository ON tasks(repository_id);
      CREATE INDEX idx_tasks_created ON tasks(created_at DESC);

      CREATE TABLE agent_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        step_id TEXT,
        role TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model TEXT NOT NULL,
        status TEXT NOT NULL,
        input_summary TEXT NOT NULL DEFAULT '',
        output TEXT,
        iterations INTEGER NOT NULL DEFAULT 0,
        tool_call_count INTEGER NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_agent_runs_task ON agent_runs(task_id, started_at);

      CREATE TABLE tool_invocations (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        agent_run_id TEXT,
        tool TEXT NOT NULL,
        args_json TEXT NOT NULL DEFAULT '{}',
        result_summary TEXT NOT NULL DEFAULT '',
        is_error INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_tool_invocations_task ON tool_invocations(task_id, created_at);

      CREATE TABLE commands (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        command TEXT NOT NULL,
        cwd TEXT NOT NULL,
        exit_code INTEGER,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        stdout_tail TEXT NOT NULL DEFAULT '',
        stderr_tail TEXT NOT NULL DEFAULT '',
        blocked INTEGER NOT NULL DEFAULT 0,
        block_reason TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_commands_task ON commands(task_id, created_at);

      CREATE TABLE audit_events (
        id TEXT PRIMARY KEY,
        ts TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        task_id TEXT,
        repository_id TEXT,
        severity TEXT NOT NULL,
        detail TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX idx_audit_ts ON audit_events(ts DESC);
      CREATE INDEX idx_audit_task ON audit_events(task_id);

      CREATE TABLE repositories (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        full_name TEXT NOT NULL,
        url TEXT NOT NULL,
        default_branch TEXT NOT NULL,
        clone_url TEXT,
        local_path TEXT,
        description TEXT NOT NULL DEFAULT '',
        private INTEGER NOT NULL DEFAULT 0,
        config_json TEXT NOT NULL,
        profile_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_analyzed_at TEXT
      );
      CREATE UNIQUE INDEX idx_repositories_full_name ON repositories(provider, full_name);

      CREATE TABLE providers (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        base_url TEXT,
        default_model TEXT NOT NULL,
        api_key_secret TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE settings (
        id TEXT PRIMARY KEY CHECK (id = 'global'),
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE proposals (
        id TEXT PRIMARY KEY,
        repository_id TEXT NOT NULL,
        detector TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        task_type TEXT NOT NULL,
        priority TEXT NOT NULL,
        evidence TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        task_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_proposals_status ON proposals(status, created_at DESC);

      CREATE TABLE artifacts (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        path TEXT,
        content TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_artifacts_task ON artifacts(task_id, created_at);

      CREATE TABLE event_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL,
        type TEXT NOT NULL,
        task_id TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}',
        ts TEXT NOT NULL
      );
      CREATE INDEX idx_event_log_task ON event_log(task_id, seq);
    `,
  },
];

export interface OpenDatabaseOptions {
  dataDir: string;
  dbPath?: string;
  inMemory?: boolean;
}

export interface OpenDatabaseResult {
  db: DatabaseSync;
  dbPath: string;
  appliedMigrations: string[];
}

export function openDatabase(options: OpenDatabaseOptions): OpenDatabaseResult {
  const dbPath = options.inMemory ? ':memory:' : (options.dbPath ?? path.join(options.dataDir, 'shipyard.db'));
  if (!options.inMemory) fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  if (!options.inMemory) {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
  }
  const appliedMigrations = migrate(db);
  return { db, dbPath, appliedMigrations };
}

export function migrate(db: DatabaseSync): string[] {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
  const current = Number(row?.user_version ?? 0);
  const applied: string[] = [];
  for (let index = current; index < MIGRATIONS.length; index += 1) {
    const migration = MIGRATIONS[index];
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.sql);
      db.exec(`PRAGMA user_version = ${index + 1}`);
      db.exec('COMMIT');
      applied.push(migration.name);
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${migration.name} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return applied;
}

export function closeDatabase(db: DatabaseSync): void {
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {
    // best effort; the database may be in-memory
  }
  db.close();
}

export const SCHEMA_VERSION = MIGRATIONS.length;
