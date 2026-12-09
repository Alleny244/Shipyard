import fs from 'node:fs';
import path from 'node:path';
import type { RepositoryRecord } from '@shipyard/shared';
import { LocalGit } from '@shipyard/git';
import { envTokenFor, resolvePushTarget } from '@shipyard/git';

export interface WorkspaceMetadata {
  taskId: string;
  repository: string;
  provider: RepositoryRecord['provider'];
  baseBranch: string;
  branch: string;
  workspacePath: string;
  artifactsDir: string;
  createdAt: string;
  source: 'local-path' | 'remote';
}

export interface TaskWorkspace extends WorkspaceMetadata {
  git: LocalGit;
}

export interface WorkspaceManagerOptions {
  dataDir: string;
  /** Optional per-command git timeout, mainly for tests. */
  gitTimeoutMs?: number;
}

/**
 * Creates one isolated clone per task. The task's code always lives in its own
 * directory, never in the user's checkout, and artifacts live outside the repo
 * so the agent cannot rewrite the audit trail.
 */
export class WorkspaceManager {
  readonly workspacesDir: string;
  readonly tasksDir: string;

  constructor(private readonly options: WorkspaceManagerOptions) {
    this.workspacesDir = path.join(options.dataDir, 'workspaces');
    this.tasksDir = path.join(options.dataDir, 'tasks');
    fs.mkdirSync(this.workspacesDir, { recursive: true });
    fs.mkdirSync(this.tasksDir, { recursive: true });
  }

  taskDir(taskId: string): string {
    return path.join(this.tasksDir, safeSegment(taskId));
  }

  artifactsDir(taskId: string): string {
    return path.join(this.taskDir(taskId), 'artifacts');
  }

  async create(input: { taskId: string; repository: RepositoryRecord; baseBranch?: string; branch?: string; timeoutMs?: number }): Promise<TaskWorkspace> {
    const taskId = safeSegment(input.taskId);
    const root = path.join(this.workspacesDir, taskId);
    if (fs.existsSync(root) && fs.readdirSync(root).length > 0) throw new Error(`workspace already exists for task ${taskId}: ${root}`);
    fs.mkdirSync(root, { recursive: true });
    const artifactsDir = this.artifactsDir(taskId);
    fs.mkdirSync(artifactsDir, { recursive: true });

    const repository = input.repository;
    const baseBranch = input.baseBranch || repository.defaultBranch;
    const localPath = repository.localPath && fs.existsSync(repository.localPath) ? repository.localPath : null;
    const target = resolvePushTarget(repository);
    const token = localPath ? null : target.token ?? envTokenFor(repository.provider);
    const cloneUrl = localPath ?? target.url;
    if (!cloneUrl) throw new Error(`repository ${repository.fullName} has no clone source`);

    const git = await LocalGit.clone({
      url: cloneUrl,
      token: token ?? undefined,
      destination: root,
      branch: baseBranch,
      timeoutMs: input.timeoutMs ?? this.options.gitTimeoutMs ?? 900_000,
    });
    if (input.branch) await git.createBranch(input.branch);

    const metadata: WorkspaceMetadata = {
      taskId,
      repository: repository.fullName,
      provider: repository.provider,
      baseBranch,
      branch: input.branch ?? baseBranch,
      workspacePath: root,
      artifactsDir,
      createdAt: new Date().toISOString(),
      source: localPath ? 'local-path' : 'remote',
    };
    fs.writeFileSync(path.join(this.taskDir(taskId), 'workspace.json'), JSON.stringify(metadata, null, 2));
    return { ...metadata, git };
  }

  async destroy(taskId: string): Promise<void> {
    const root = path.join(this.workspacesDir, safeSegment(taskId));
    if (!root.startsWith(this.workspacesDir + path.sep)) throw new Error(`refusing to remove path outside workspaces: ${root}`);
    await fs.promises.rm(root, { recursive: true, force: true });
  }

  list(): WorkspaceMetadata[] {
    if (!fs.existsSync(this.tasksDir)) return [];
    const records: WorkspaceMetadata[] = [];
    for (const entry of fs.readdirSync(this.tasksDir)) {
      const metadataPath = path.join(this.tasksDir, entry, 'workspace.json');
      if (!fs.existsSync(metadataPath)) continue;
      try {
        records.push(JSON.parse(fs.readFileSync(metadataPath, 'utf8')) as WorkspaceMetadata);
      } catch {
        /* ignore corrupt metadata */
      }
    }
    return records;
  }

  /** Open an existing workspace, e.g. after a server restart. */
  open(metadata: WorkspaceMetadata): TaskWorkspace {
    if (!fs.existsSync(metadata.workspacePath)) throw new Error(`workspace missing on disk: ${metadata.workspacePath}`);
    return { ...metadata, git: new LocalGit(metadata.workspacePath, [], this.options.gitTimeoutMs ?? 120_000) };
  }
}

function safeSegment(value: string): string {
  const safe = value.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^[-.]+/, '');
  if (!safe) throw new Error(`invalid identifier: ${value}`);
  return safe.slice(0, 120);
}
