import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { CreatePullRequestInput } from '@shipyard/git';
import type { ProviderConfigRecord, RepositoryRecord, TaskRecord, TaskType } from '@shipyard/shared';
import { newId, nowIso, SHIPYARD_VERSION, TASK_TYPES, type SandboxDriverKind } from '@shipyard/shared';
import { EventBus } from '@shipyard/shared';
import { ShipyardStore, defaultRepositoryConfig } from '@shipyard/store';
import { createProvider, providerCapability, validateProviderConfig, PROVIDER_CAPABILITIES, type ProviderConfigLike } from '@shipyard/providers';
import { SkillRegistry, resolveBuiltinSkillsDir } from '@shipyard/skills';
import { LocalGit, createGitHostForRepository, resolvePushTarget } from '@shipyard/git';
import { WorkspaceManager, createSandboxDriver, detectContainerRuntime } from '@shipyard/sandbox';
import { analyzeRepository } from '@shipyard/repo-intel';
import { TaskRunner, classifyTask, discoverProposals, fetchIssue, renderRepoProfile } from '@shipyard/agents';
import { createMcpHttpHandler } from '@shipyard/mcp';

export interface ServerOptions {
  dataDir?: string;
  apiToken?: string | null;
  staticDir?: string | null;
  extraSkillDirs?: string[];
  port?: number;
}

export interface ShipyardServer {
  app: express.Express;
  store: ShipyardStore;
  bus: EventBus;
  skills: SkillRegistry;
  workspaceManager: WorkspaceManager;
  config: { dataDir: string; startedAt: string; apiToken: string | null; port: number };
  close: () => Promise<void>;
}

const TASK_TYPES_SET = new Set<string>(TASK_TYPES);

/** Build the HTTP API. Kept dependency-injectable so tests can run it on an ephemeral port. */
export async function buildServer(options: ServerOptions = {}): Promise<ShipyardServer> {
  const dataDir = path.resolve(options.dataDir ?? process.env.SHIPYARD_DATA_DIR ?? '.shipyard');
  const apiToken = options.apiToken ?? process.env.SHIPYARD_API_TOKEN ?? null;
  const startedAt = nowIso();
  fs.mkdirSync(dataDir, { recursive: true });
  const store = ShipyardStore.open({ dataDir });
  const bus = new EventBus();
  bus.subscribe((event) => {
    try {
      store.appendEvent(event);
    } catch {
      /* event persistence must not break a run */
    }
  });

  const workspaceManager = new WorkspaceManager({ dataDir });
  const externalSkillsDir = path.join(dataDir, 'skills');
  const disabledSkills = readDisabledSkills(dataDir);
  const skills = await SkillRegistry.create(
    [
      { path: resolveBuiltinSkillsDir(), source: 'builtin' },
      { path: externalSkillsDir, source: 'external' },
      ...(options.extraSkillDirs ?? []).map((dir) => ({ path: path.resolve(dir), source: 'external' as const })),
    ],
    { enabledNames: null, compatibilityRange: store.getSettings().skills.compatibilityRange },
  );
  if (disabledSkills.length) skills.setEnabledNames(skills.all().map((skill) => skill.name).filter((name) => !disabledSkills.includes(name)));

  const running = new Map<string, AbortController>();
  const runner = new TaskRunner({
    store,
    bus,
    skills,
    workspaceManager,
    sandboxFactory: async ({ workspace, repository }) => {
      const settings = store.getSettings();
      return createSandboxDriver({
        workspaceRoot: workspace,
        requested: repository.config.sandbox,
        runtimePreference: settings.sandbox.containerRuntime,
        containerImage: repository.config.containerImage,
        network: settings.sandbox.networkInContainer,
      });
    },
    resolveProvider: async (task) => {
      const settings = store.getSettings();
      const config = store.getProvider(task.providerId) ?? store.getProvider(settings.defaultProviderId) ?? store.listProviders().find((provider) => provider.enabled);
      if (!config) throw new Error('No enabled model provider is configured');
      if (!config.enabled) throw new Error(`Provider ${config.label} is disabled`);
      const apiKey = store.getProviderApiKey(config.id);
      const missing = validateProviderConfig(config, Boolean(apiKey));
      if (missing.length) throw new Error(`Provider ${config.label} is not configured: ${missing.join(', ')}`);
      const roleScripts = readRoleScripts(task.metadata.replayScripts);
      const provider = createProvider(config, { apiKey, replayRoleScripts: roleScripts, timeoutMs: settings.llm.requestTimeoutMs });
      return { provider, model: task.model || config.defaultModel || settings.defaultModel };
    },
  });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

  app.use((req, res, next) => {
    if (!apiToken) return next();
    if (req.path === '/api/health') return next();
    const header = req.headers.authorization ?? '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7) : '';
    const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
    if (bearer === apiToken || queryToken === apiToken) return next();
    res.status(401).json({ error: 'unauthorized' });
  });

  const route = (handler: (req: Request, res: Response) => Promise<void> | void) => (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res)).catch(next);
  };

  // -------------------------------------------------------------------------
  // Health, stats, deployment
  // -------------------------------------------------------------------------
  app.get('/api/health', route(async (_req, res) => {
    const runtime = await detectContainerRuntime(store.getSettings().sandbox.containerRuntime);
    res.json({
      ok: true,
      version: SHIPYARD_VERSION,
      dataDir,
      startedAt,
      sandbox: { local: true, container: Boolean(runtime), runtime: runtime ? `${runtime.binary} ${runtime.version}` : null },
      providers: store.listProviders().map((provider) => ({ id: provider.id, kind: provider.kind, enabled: provider.enabled, isDefault: provider.isDefault })),
      skills: skills.all().length,
      features: { approvals: true, proposals: true, mcp: true, sse: true },
    });
  }));

  app.get('/api/stats', route((_req, res) => {
    res.json(store.stats());
  }));

  app.get('/api/settings', route((_req, res) => {
    res.json(store.getSettings());
  }));

  app.patch('/api/settings', route((req, res) => {
    const settings = store.updateSettings(req.body);
    store.appendAudit({ id: newId('audit'), ts: nowIso(), actor: 'user', action: 'settings.updated', taskId: null, repositoryId: null, severity: 'info', detail: 'Settings updated', metadata: {} });
    res.json(settings);
  }));

  // -------------------------------------------------------------------------
  // Repositories
  // -------------------------------------------------------------------------
  app.get('/api/repositories', route((_req, res) => {
    res.json(store.listRepositories());
  }));

  app.post('/api/repositories', route((req, res) => {
    const body = req.body ?? {};
    if (!body.fullName || typeof body.fullName !== 'string') {
      res.status(400).json({ error: 'fullName is required' });
      return;
    }
    const provider = body.provider ?? 'local';
    if (!['github', 'gitlab', 'local'].includes(provider)) {
      res.status(400).json({ error: 'provider must be github, gitlab or local' });
      return;
    }
    const existing = store.findRepositoryByFullName(provider, body.fullName);
    if (existing) {
      res.status(409).json({ error: `repository already exists: ${existing.id}` });
      return;
    }
    const localPath = typeof body.localPath === 'string' ? path.resolve(body.localPath) : null;
    if (provider === 'local' && (!localPath || !fs.existsSync(localPath))) {
      res.status(400).json({ error: 'local repositories require an existing localPath' });
      return;
    }
    const settings = store.getSettings();
    const config = {
      ...defaultRepositoryConfig(),
      sandbox: settings.sandbox.defaultDriver,
      testTimeoutSeconds: settings.sandbox.commandTimeoutSeconds,
      ...(body.config ?? {}),
    };
    const now = nowIso();
    const repository = store.insertRepository({
      id: newId('repo'),
      provider,
      fullName: body.fullName,
      url: body.url ?? body.cloneUrl ?? localPath ?? '',
      defaultBranch: body.defaultBranch ?? 'main',
      cloneUrl: body.cloneUrl ?? (provider === 'local' ? localPath : null),
      localPath,
      description: body.description ?? '',
      private: Boolean(body.private),
      config,
      profile: null,
      createdAt: now,
      updatedAt: now,
      lastAnalyzedAt: null,
    });
    store.appendAudit({ id: newId('audit'), ts: now, actor: 'user', action: 'repository.created', taskId: null, repositoryId: repository.id, severity: 'info', detail: repository.fullName, metadata: {} });
    res.status(201).json(repository);
  }));

  app.get('/api/repositories/:id', route((req, res) => {
    const repository = store.getRepository(param(req, 'id'));
    if (!repository) return void res.status(404).json({ error: 'repository not found' });
    res.json(repository);
  }));

  app.patch('/api/repositories/:id', route((req, res) => {
    const repository = store.getRepository(param(req, 'id'));
    if (!repository) return void res.status(404).json({ error: 'repository not found' });
    const body = req.body ?? {};
    const patch: Partial<RepositoryRecord> = {};
    for (const key of ['fullName', 'url', 'defaultBranch', 'cloneUrl', 'localPath', 'description'] as const) {
      if (typeof body[key] === 'string') (patch as any)[key] = body[key];
    }
    if (typeof body.private === 'boolean') patch.private = body.private;
    if (body.config && typeof body.config === 'object') patch.config = { ...repository.config, ...body.config };
    res.json(store.updateRepository(repository.id, patch));
  }));

  app.delete('/api/repositories/:id', route((req, res) => {
    store.deleteRepository(param(req, 'id'));
    res.status(204).end();
  }));

  app.post('/api/repositories/:id/analyze', route(async (req, res) => {
    const repository = store.getRepository(param(req, 'id'));
    if (!repository) return void res.status(404).json({ error: 'repository not found' });
    const profile = await analyzeRepositorySource(repository, dataDir);
    const updated = store.updateRepository(repository.id, { profile, lastAnalyzedAt: nowIso() });
    bus.emit({ type: 'repo.profiled', repositoryId: repository.id, message: `Repository profiled: ${profile.fileCount} files`, data: { profile } });
    res.json({ repository: updated, markdown: renderRepoProfile(profile) });
  }));

  app.post('/api/repositories/:id/discover', route(async (req, res) => {
    const repository = store.getRepository(param(req, 'id'));
    if (!repository) return void res.status(404).json({ error: 'repository not found' });
    const profile = repository.profile ?? (await analyzeRepositorySource(repository, dataDir));
    const workspace = repository.localPath;
    if (!workspace || !fs.existsSync(workspace)) return void res.status(400).json({ error: 'discovery requires an existing localPath (clone the repository first)' });
    const proposals = await discoverProposals({ repository, workspace, profile, detectors: req.body?.detectors, maxProposals: req.body?.maxProposals });
    for (const proposal of proposals) {
      store.insertProposal(proposal);
      bus.emit({ type: 'proactive.proposal', repositoryId: repository.id, message: proposal.title, data: { proposal } });
    }
    res.json({ proposals, profile: store.updateRepository(repository.id, { profile, lastAnalyzedAt: nowIso() }) });
  }));

  // -------------------------------------------------------------------------
  // Tasks
  // -------------------------------------------------------------------------
  app.get('/api/tasks', route((req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status.split(',') as TaskRecord['status'][] : undefined;
    res.json(store.listTasks({
      status,
      repositoryId: typeof req.query.repositoryId === 'string' ? req.query.repositoryId : undefined,
      type: typeof req.query.type === 'string' ? req.query.type as TaskType : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      offset: req.query.offset ? Number(req.query.offset) : undefined,
    }));
  }));

  app.post('/api/tasks', route(async (req, res) => {
    const body = req.body ?? {};
    const issueUrl = typeof body.issueUrl === 'string' ? body.issueUrl.trim() : '';
    let title = typeof body.title === 'string' ? body.title.trim() : '';
    let description = typeof body.description === 'string' ? body.description : '';
    let sourceUrl: string | null = null;
    let sourceKind: string | null = null;
    if (issueUrl) {
      try {
        const document = await fetchIssue(issueUrl, { maxChars: 55_000, timeoutMs: 30_000 });
        sourceUrl = document.finalUrl;
        sourceKind = document.kind;
        title = title || (document.title ?? '').slice(0, 300) || issueUrl;
        const fetched = `## Source\n${document.finalUrl}\n\n${document.text}`;
        description = description ? `${fetched}\n\n---\n\n${description}` : fetched;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return void res.status(400).json({ error: `could not read issueUrl: ${message}` });
      }
    }
    if (!title) return void res.status(400).json({ error: 'title is required' });
    if (!description.trim()) return void res.status(400).json({ error: 'description is required' });
    const repository = body.repositoryId ? store.getRepository(body.repositoryId) : null;
    if (body.repositoryId && !repository) return void res.status(400).json({ error: 'repository not found' });
    const settings = store.getSettings();
    const classified = classifyTask(`${title}\n${description}`, TASK_TYPES_SET.has(body.type) ? body.type : undefined);
    const providerId = body.providerId ?? settings.defaultProviderId;
    const provider = store.getProvider(providerId);
    const now = nowIso();
    const task = store.insertTask({
      id: newId('task'),
      title: title.slice(0, 300),
      description: description.slice(0, 60_000),
      type: TASK_TYPES_SET.has(body.type) ? body.type : classified.type,
      typeConfidence: TASK_TYPES_SET.has(body.type) ? 1 : classified.confidence,
      status: 'queued',
      phase: 'queued',
      repositoryId: repository?.id ?? null,
      providerId: provider?.id ?? providerId,
      model: body.model ?? provider?.defaultModel ?? settings.defaultModel,
      autonomy: ['assisted', 'supervised', 'autonomous'].includes(body.autonomy) ? body.autonomy : settings.defaults.autonomy,
      baseBranch: body.baseBranch ?? repository?.defaultBranch ?? 'main',
      branch: null,
      workspacePath: null,
      plan: null,
      acceptanceCriteria: Array.isArray(body.acceptanceCriteria) ? body.acceptanceCriteria.map(String).slice(0, 30) : [],
      skillNames: [],
      findings: [],
      summary: null,
      error: null,
      pr: null,
      reviewIterations: 0,
      maxReviewIterations: Number(body.maxReviewIterations ?? (settings.reviewLoop.enabled ? settings.reviewLoop.maxIterations : settings.defaults.maxReviewIterations)),
      autoPush: Boolean(body.autoPush ?? settings.defaults.autoPush),
      autoCreatePr: Boolean(body.autoCreatePr ?? settings.defaults.autoCreatePr),
      metrics: { stepsTotal: 0, stepsCompleted: 0, agentRuns: 0, toolCalls: 0, commands: 0, inputTokens: 0, outputTokens: 0, durationMs: 0, testsRun: 0, testsPassed: 0, testsFailed: 0 },
      metadata: {
        ...(body.metadata && typeof body.metadata === 'object' ? body.metadata : {}),
        ...(sourceUrl ? { sourceUrl, sourceKind } : {}),
      },
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
    });
    store.appendAudit({ id: newId('audit'), ts: now, actor: 'user', action: 'task.created', taskId: task.id, repositoryId: task.repositoryId, severity: 'info', detail: task.title, metadata: { type: task.type } });
    bus.emit({ type: 'task.created', taskId: task.id, repositoryId: task.repositoryId, message: `Task created: ${task.title}`, data: { type: task.type, autonomy: task.autonomy } });
    res.status(201).json(task);
    if (body.run === true) startTask(task.id);
  }));

  app.get('/api/tasks/:id', route((req, res) => {
    const task = store.getTask(param(req, 'id'));
    if (!task) return void res.status(404).json({ error: 'task not found' });
    res.json({
      ...task,
      runs: store.listAgentRuns(task.id),
      toolInvocations: store.listToolInvocations(task.id, 300),
      commands: store.listCommands(task.id, 300),
      artifacts: store.listArtifacts(task.id).map(({ content, ...artifact }) => ({ ...artifact, size: content.length })),
      events: store.listEvents(task.id, 0, 500),
    });
  }));

  app.post('/api/tasks/:id/run', route((req, res) => {
    const task = store.getTask(param(req, 'id'));
    if (!task) return void res.status(404).json({ error: 'task not found' });
    if (running.has(task.id)) return void res.status(409).json({ error: 'task is already running' });
    const started = startTask(task.id, req.body ?? {});
    res.status(202).json(started);
  }));

  app.post('/api/tasks/:id/approve', route((req, res) => {
    const task = store.getTask(param(req, 'id'));
    if (!task) return void res.status(404).json({ error: 'task not found' });
    const kind = req.body?.kind ?? task.metadata.pendingApproval;
    if (kind !== 'plan' && kind !== 'delivery') return void res.status(400).json({ error: 'kind must be plan or delivery' });
    if (task.status !== 'awaiting_approval' && !task.metadata.pendingApproval) return void res.status(409).json({ error: 'task is not awaiting approval' });
    if (running.has(task.id)) return void res.status(409).json({ error: 'task is already running' });
    const by = req.body?.by ?? 'user';
    const updated = kind === 'plan'
      ? store.updateTask(task.id, {
          status: 'queued',
          plan: task.plan ? { ...task.plan, approvedAt: nowIso(), approvedBy: by } : null,
          metadata: { ...task.metadata, pendingApproval: null, planApprovedBy: by },
        })
      : store.updateTask(task.id, { status: 'queued', metadata: { ...task.metadata, pendingApproval: 'delivery', deliveryApprovedBy: by } });
    bus.emit({ type: kind === 'plan' ? 'plan.approved' : 'task.status', taskId: task.id, repositoryId: task.repositoryId, message: `${kind === 'plan' ? 'Plan' : 'Delivery'} approved`, data: { kind, by: req.body?.by ?? 'user' } });
    store.appendAudit({ id: newId('audit'), ts: nowIso(), actor: 'user', action: `${kind}.approved`, taskId: task.id, repositoryId: task.repositoryId, severity: 'info', detail: `${kind} approved`, metadata: {} });
    startTask(task.id, { [kind === 'plan' ? 'approvePlan' : 'approveDelivery']: true });
    res.status(202).json(updated);
  }));

  app.post('/api/tasks/:id/cancel', route((req, res) => {
    const task = store.getTask(param(req, 'id'));
    if (!task) return void res.status(404).json({ error: 'task not found' });
    running.get(task.id)?.abort();
    const cancelled = store.updateTask(task.id, { status: 'cancelled', finishedAt: nowIso(), metadata: { ...task.metadata, pendingApproval: null } });
    bus.emit({ type: 'task.cancelled', taskId: task.id, repositoryId: task.repositoryId, level: 'warning', message: `Task cancelled: ${task.title}` });
    res.json(cancelled);
  }));

  app.get('/api/tasks/:id/diff', route(async (req, res) => {
    const task = store.getTask(param(req, 'id'));
    if (!task) return void res.status(404).json({ error: 'task not found' });
    if (!task.workspacePath || !task.branch) return void res.status(409).json({ error: 'task has no workspace or branch' });
    const file = typeof req.query.file === 'string' ? req.query.file : null;
    const git = new LocalGit(task.workspacePath);
    if (file) {
      // Per-file unified diff. Restrict to known changed files to avoid the
      // query parameter being used as an arbitrary path probe.
      const changed = await git.changedFiles(task.baseBranch);
      if (!changed.includes(file)) return void res.status(404).json({ error: 'file not changed in this task' });
      const full = await git.diff(task.baseBranch);
      const hunks = splitDiffForFile(full, file);
      return void res.json({ file, baseBranch: task.baseBranch, diff: hunks });
    }
    const stat = await git.diff(task.baseBranch, { stat: true });
    const files = parseDiffStat(stat);
    res.json({ baseBranch: task.baseBranch, files });
  }));

  app.get('/api/tasks/:id/events', route((req, res) => {
    const task = store.getTask(param(req, 'id'));
    if (!task) return void res.status(404).json({ error: 'task not found' });
    res.json(store.listEvents(task.id, Number(req.query.after ?? 0), Number(req.query.limit ?? 1000)));
  }));

  app.get('/api/tasks/:id/stream', (req, res) => {
    if (!store.getTask(param(req, 'id'))) return void res.status(404).json({ error: 'task not found' });
    streamEvents(req, res, bus, store, param(req, 'id'));
  });

  app.get('/api/events', (req, res) => streamEvents(req, res, bus, store, null));

  app.get('/api/tasks/:id/artifacts', route((req, res) => {
    res.json(store.listArtifacts(param(req, 'id')));
  }));

  app.get('/api/tasks/:id/artifacts/:artifactId', route((req, res) => {
    const artifact = store.listArtifacts(param(req, 'id')).find((candidate) => candidate.id === param(req, 'artifactId'));
    if (!artifact) return void res.status(404).json({ error: 'artifact not found' });
    res.json(artifact);
  }));

  // -------------------------------------------------------------------------
  // Providers
  // -------------------------------------------------------------------------
  app.get('/api/providers', route((_req, res) => {
    res.json({
      capabilities: PROVIDER_CAPABILITIES,
      providers: store.listProviders().map(maskProvider),
    });
  }));

  app.post('/api/providers', route((req, res) => {
    const body = req.body ?? {};
    const kind = body.kind;
    if (!PROVIDER_CAPABILITIES.some((capability) => capability.kind === kind)) return void res.status(400).json({ error: 'unknown provider kind' });
    const capability = providerCapability(kind);
    const config = {
      id: body.id ?? String(kind),
      kind,
      label: body.label ?? capability.label,
      baseUrl: body.baseUrl ?? capability.defaultBaseUrl,
      defaultModel: body.defaultModel ?? capability.defaultModel,
      enabled: body.enabled ?? true,
      isDefault: Boolean(body.isDefault),
    } as Omit<ProviderConfigRecord, 'apiKeySecret' | 'createdAt' | 'updatedAt'>;
    const apiKey = typeof body.apiKey === 'string' && body.apiKey ? body.apiKey : null;
    const problems = validateProviderConfig(config, Boolean(apiKey || store.getProviderApiKey(config.id)));
    if (problems.length) return void res.status(400).json({ error: problems.join('; ') });
    const provider = store.upsertProvider({ ...config, apiKeySecret: apiKey ? store.vault.encrypt(apiKey) : null });
    if (provider.isDefault) store.setDefaultProvider(provider.id);
    res.status(201).json(maskProvider(provider));
  }));

  app.patch('/api/providers/:id', route((req, res) => {
    const current = store.getProvider(param(req, 'id'));
    if (!current) return void res.status(404).json({ error: 'provider not found' });
    const body = req.body ?? {};
    const apiKey = typeof body.apiKey === 'string' && body.apiKey ? body.apiKey : null;
    const next = {
      id: current.id,
      kind: body.kind ?? current.kind,
      label: body.label ?? current.label,
      baseUrl: body.baseUrl === undefined ? current.baseUrl : body.baseUrl,
      defaultModel: body.defaultModel ?? current.defaultModel,
      enabled: body.enabled === undefined ? current.enabled : Boolean(body.enabled),
      isDefault: body.isDefault === undefined ? current.isDefault : Boolean(body.isDefault),
      apiKeySecret: apiKey ? store.vault.encrypt(apiKey) : current.apiKeySecret,
    };
    const problems = validateProviderConfig(next, Boolean(apiKey || store.getProviderApiKey(current.id)));
    if (problems.length) return void res.status(400).json({ error: problems.join('; ') });
    const saved = store.upsertProvider(next);
    if (saved.isDefault) store.setDefaultProvider(saved.id);
    res.json(maskProvider(saved));
  }));

  app.delete('/api/providers/:id', route((req, res) => {
    store.deleteProvider(param(req, 'id'));
    res.status(204).end();
  }));

  app.post('/api/providers/:id/default', route((req, res) => {
    store.setDefaultProvider(param(req, 'id'));
    const settings = store.updateSettings({ defaultProviderId: param(req, 'id') });
    res.json({ settings, provider: maskProvider(store.getProvider(param(req, 'id'))!) });
  }));

  app.post('/api/providers/models', route(async (req, res) => {
    const body = req.body ?? {};
    const kind = body.kind;
    if (!PROVIDER_CAPABILITIES.some((capability) => capability.kind === kind)) return void res.status(400).json({ error: 'unknown provider kind' });
    const capability = providerCapability(kind);
    const baseUrl = body.baseUrl ?? capability.defaultBaseUrl;
    const apiKey = typeof body.apiKey === 'string' && body.apiKey ? body.apiKey
      : typeof body.providerId === 'string' && body.providerId ? store.getProviderApiKey(body.providerId) ?? '' : '';
    const config: ProviderConfigLike = { id: typeof body.providerId === 'string' && body.providerId ? body.providerId : String(kind), kind, label: capability.label, baseUrl, defaultModel: body.defaultModel || capability.defaultModel || 'model-probe' };
    const problems = validateProviderConfig(config, Boolean(apiKey));
    if (problems.length) return void res.status(400).json({ error: problems.join('; ') });
    try {
      const provider = createProvider(config, { apiKey });
      res.json({ models: await provider.listModels() });
    } catch (error) {
      res.status(502).json({ models: [], error: (error as Error).message });
    }
  }));

  app.post('/api/providers/:id/test', route(async (req, res) => {
    const config = store.getProvider(param(req, 'id'));
    if (!config) return void res.status(404).json({ error: 'provider not found' });
    try {
      const provider = createProvider(config, { apiKey: store.getProviderApiKey(config.id) });
      const health = await provider.healthCheck();
      res.json({ ok: health.ok, detail: health.detail, models: health.ok ? await provider.listModels() : [] });
    } catch (error) {
      res.status(502).json({ ok: false, error: (error as Error).message });
    }
  }));

  // -------------------------------------------------------------------------
  // Skills
  // -------------------------------------------------------------------------
  app.get('/api/skills', route((req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    res.json({
      categories: skills.categories(),
      validations: skills.validations(),
      skills: query || category ? skills.search({ query, category, includeDisabled: true, limit: 200 }) : skills.all(),
    });
  }));

  app.get('/api/skills/:name', route((req, res) => {
    const skill = skills.get(param(req, 'name'));
    if (!skill) return void res.status(404).json({ error: 'skill not found' });
    res.json(skill);
  }));

  app.post('/api/skills/:name/enable', route((req, res) => {
    const skill = skills.get(param(req, 'name'));
    if (!skill) return void res.status(404).json({ error: 'skill not found' });
    const names = skills.all().filter((candidate) => candidate.enabled || candidate.name === skill.name).map((candidate) => candidate.name);
    skills.setEnabledNames(names);
    persistDisabledSkills(dataDir, skills.all().filter((candidate) => !candidate.enabled).map((candidate) => candidate.name));
    bus.emit({ type: 'skill.enabled', message: `Skill enabled: ${skill.name}`, data: { skill: skill.name } });
    res.json(skills.get(skill.name));
  }));

  app.post('/api/skills/:name/disable', route((req, res) => {
    const skill = skills.get(param(req, 'name'));
    if (!skill) return void res.status(404).json({ error: 'skill not found' });
    const disabled = skills.all().filter((candidate) => !candidate.enabled || candidate.name === skill.name).map((candidate) => candidate.name);
    skills.setEnabledNames(skills.all().map((candidate) => candidate.name).filter((name) => !disabled.includes(name)));
    persistDisabledSkills(dataDir, disabled);
    bus.emit({ type: 'skill.disabled', message: `Skill disabled: ${skill.name}`, data: { skill: skill.name } });
    res.json(skills.get(skill.name));
  }));

  app.post('/api/skills/import', route(async (req, res) => {
    if (!store.getSettings().skills.allowExternal) return void res.status(403).json({ error: 'external skills are disabled in settings' });
    const body = req.body ?? {};
    if (typeof body.content === 'string') {
      const skill = await skills.importFromContent(body.content, Array.isArray(body.files) ? body.files : [], externalSkillsDir, Boolean(body.overwrite));
      bus.emit({ type: 'skill.imported', message: `Skill imported: ${skill.name}`, data: { skill: skill.name } });
      return void res.status(201).json(skill);
    }
    if (typeof body.path === 'string') {
      const source = path.resolve(body.path);
      if (!fs.existsSync(source)) return void res.status(400).json({ error: 'path does not exist' });
      const skill = await skills.installSourceDir(source, externalSkillsDir, Boolean(body.overwrite));
      bus.emit({ type: 'skill.imported', message: `Skill installed: ${skill.name}`, data: { skill: skill.name } });
      return void res.status(201).json(skill);
    }
    res.status(400).json({ error: 'provide content (SKILL.md) or a path to a skill directory' });
  }));

  app.post('/api/skills/validate', route(async (req, res) => {
    const dir = typeof req.body?.path === 'string' ? path.resolve(req.body.path) : externalSkillsDir;
    res.json({ results: await SkillRegistry.validateDirectory(dir) });
  }));

  // -------------------------------------------------------------------------
  // Proposals
  // -------------------------------------------------------------------------
  app.get('/api/proposals', route((req, res) => {
    res.json(store.listProposals({
      status: typeof req.query.status === 'string' ? req.query.status as any : undefined,
      repositoryId: typeof req.query.repositoryId === 'string' ? req.query.repositoryId : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    }));
  }));

  app.post('/api/proposals/:id/accept', route((req, res) => {
    const proposal = store.getProposal(param(req, 'id'));
    if (!proposal) return void res.status(404).json({ error: 'proposal not found' });
    const repository = store.getRepository(proposal.repositoryId);
    if (!repository) return void res.status(404).json({ error: 'repository not found' });
    const settings = store.getSettings();
    const now = nowIso();
    const task = store.insertTask({
      id: newId('task'),
      title: proposal.title,
      description: `${proposal.description}\n\nEvidence:\n${proposal.evidence}`,
      type: proposal.taskType,
      typeConfidence: 0.8,
      status: 'queued',
      phase: 'queued',
      repositoryId: repository.id,
      providerId: settings.defaultProviderId,
      model: settings.defaultModel,
      autonomy: settings.defaults.autonomy,
      baseBranch: repository.defaultBranch,
      branch: null,
      workspacePath: null,
      plan: null,
      acceptanceCriteria: [],
      skillNames: [],
      findings: [],
      summary: null,
      error: null,
      pr: null,
      reviewIterations: 0,
      maxReviewIterations: settings.reviewLoop.maxIterations,
      autoPush: settings.defaults.autoPush,
      autoCreatePr: settings.defaults.autoCreatePr,
      metrics: { stepsTotal: 0, stepsCompleted: 0, agentRuns: 0, toolCalls: 0, commands: 0, inputTokens: 0, outputTokens: 0, durationMs: 0, testsRun: 0, testsPassed: 0, testsFailed: 0 },
      metadata: { proposalId: proposal.id, detector: proposal.detector },
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
    });
    store.updateProposal(proposal.id, { status: 'accepted', taskId: task.id });
    bus.emit({ type: 'task.created', taskId: task.id, repositoryId: repository.id, message: `Task created from proposal: ${proposal.title}`, data: { proposalId: proposal.id } });
    res.status(201).json({ proposal: store.getProposal(proposal.id), task });
  }));

  app.post('/api/proposals/:id/dismiss', route((req, res) => {
    const proposal = store.getProposal(param(req, 'id'));
    if (!proposal) return void res.status(404).json({ error: 'proposal not found' });
    res.json(store.updateProposal(proposal.id, { status: 'dismissed' }));
  }));

  // -------------------------------------------------------------------------
  // MCP (Streamable HTTP, stateless)
  // -------------------------------------------------------------------------
  const mcpHandler = createMcpHttpHandler({ store, skills, startTask: (taskId, extra) => startTask(taskId, extra) });
  app.all('/mcp', (req, res, next) => {
    void mcpHandler(req, res, req.body).catch(next);
  });

  // -------------------------------------------------------------------------
  // Audit + static web
  // -------------------------------------------------------------------------
  app.get('/api/audit', route((req, res) => {
    res.json(store.listAudit({
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      taskId: typeof req.query.taskId === 'string' ? req.query.taskId : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity as any : undefined,
    }));
  }));

  const staticDir = options.staticDir ?? path.resolve(process.cwd(), 'apps/web/dist');
  if (fs.existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(staticDir, 'index.html')));
  }

  app.use((req, res) => res.status(404).json({ error: `not found: ${req.method} ${req.path}` }));
  app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    const status = /not found/i.test(error.message) ? 404 : 400;
    res.status(status).json({ error: error.message });
  });

  function startTask(taskId: string, extra: Record<string, unknown> = {}): TaskRecord {
    const task = store.getTask(taskId);
    if (!task) throw new Error('task not found');
    if (running.has(taskId)) return task;
    const controller = new AbortController();
    running.set(taskId, controller);
    const settings = store.getSettings();
    const autoApprove = task.autonomy === 'autonomous';
    const options = {
      approvePlan: Boolean(extra.approvePlan),
      approveDelivery: Boolean(extra.approveDelivery),
      autoApprove,
      requirePlanApproval: settings.autonomy.requirePlanApproval,
      allowPush: settings.autonomy.allowPush,
      push: typeof extra.push === 'boolean' ? extra.push : task.autoPush,
      createPullRequest: typeof extra.createPullRequest === 'boolean' ? extra.createPullRequest : task.autoCreatePr,
      maxReviewIterations: settings.reviewLoop.enabled ? settings.reviewLoop.maxIterations : task.maxReviewIterations,
      temperature: settings.llm.temperature,
      maxTokens: settings.llm.maxTokens,
      signal: controller.signal,
      dryRun: Boolean(extra.dryRun),
    };
    void runner
      .run(taskId, options)
      .catch((error) => {
        bus.emit({ type: 'task.failed', taskId, level: 'error', message: `Task runner crashed: ${(error as Error).message}` });
      })
      .finally(() => running.delete(taskId));
    return task;
  }

  return {
    app,
    store,
    bus,
    skills,
    workspaceManager,
    config: { dataDir, startedAt, apiToken, port: options.port ?? Number(process.env.PORT ?? 4317) },
    close: async () => {
      for (const controller of running.values()) controller.abort();
      store.close();
    },
  };
}

/** Parses `git diff --stat` output into per-file addition/deletion counts. */
function parseDiffStat(stat: string): { path: string; additions: number; deletions: number }[] {
  const files: { path: string; additions: number; deletions: number }[] = [];
  for (const line of stat.split('\n')) {
    // Matches lines like `src/app.py | 12 ++++----`; the +/- marker run may be
    // additions-only, deletions-only, both, or absent (binary / mode changes).
    const match = line.match(/^\s*(.*?)\s+\|\s+\d+\s*([+-]*)\s*$/);
    if (!match) continue;
    const [, path, markers] = match;
    files.push({
      path: path.trim(),
      additions: (markers.match(/\+/g) ?? []).length,
      deletions: (markers.match(/-/g) ?? []).length,
    });
  }
  return files;
}

/** Extracts the unified-diff hunks belonging to one file from a full diff. */
function splitDiffForFile(fullDiff: string, file: string): string {
  const lines = fullDiff.split('\n');
  const hunks: string[] = [];
  let current: string[] | null = null;
  const matches = (header: string) => header.startsWith('diff --git ') && (header.includes(` b/${file} `) || header.endsWith(` b/${file}`) || header.includes(` b/${file}\t`));
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      if (current) hunks.push(current.join('\n'));
      current = matches(line) ? [line] : null;
    } else if (current) {
      current.push(line);
    }
  }
  if (current) hunks.push(current.join('\n'));
  return hunks.join('\n');
}

function param(req: Request, key: string): string {
  const value = req.params[key];
  return Array.isArray(value) ? value[0] : value;
}

function maskProvider(provider: ProviderConfigRecord): Omit<ProviderConfigRecord, 'apiKeySecret'> & { hasApiKey: boolean } {
  const { apiKeySecret, ...rest } = provider;
  return { ...rest, hasApiKey: Boolean(apiKeySecret) };
}

function readRoleScripts(value: unknown): Record<string, any> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, steps]) => Array.isArray(steps));
  return entries.length ? (Object.fromEntries(entries) as Record<string, any>) : undefined;
}

function readDisabledSkills(dataDir: string): string[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, 'skills-state.json'), 'utf8')) as { disabled?: string[] };
    return Array.isArray(parsed.disabled) ? parsed.disabled : [];
  } catch {
    return [];
  }
}

function persistDisabledSkills(dataDir: string, disabled: string[]): void {
  fs.writeFileSync(path.join(dataDir, 'skills-state.json'), JSON.stringify({ disabled }, null, 2));
}

function streamEvents(req: Request, res: Response, bus: EventBus, store: ShipyardStore, taskId: string | null): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const after = Number(req.query.after ?? 0);
  let lastSeq = after;
  const send = (event: unknown, seq?: number) => {
    if (typeof seq === 'number') {
      if (seq <= lastSeq) return;
      lastSeq = seq;
    }
    res.write(`event: shipyard\ndata: ${JSON.stringify(event)}\n\n`);
  };
  if (taskId) {
    for (const event of store.listEvents(taskId, after, 500)) send(event, event.seq);
  }
  send({ type: 'stream.ready', ts: nowIso(), taskId, message: 'connected' });
  const unsubscribe = bus.subscribe((event) => {
    if (taskId && event.taskId !== taskId) return;
    send(event, event.seq);
  });
  const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
}

async function analyzeRepositorySource(repository: RepositoryRecord, dataDir: string) {
  const localPath = repository.localPath && fs.existsSync(repository.localPath) ? repository.localPath : null;
  if (localPath) {
    return analyzeRepository(localPath, { repoName: repository.fullName });
  }
  const target = resolvePushTarget(repository);
  const cloneDir = path.join(dataDir, 'analysis', `${repository.id}-${Date.now()}`);
  fs.mkdirSync(path.dirname(cloneDir), { recursive: true });
  try {
    const git = await LocalGit.clone({ url: target.url, token: target.token ?? undefined, destination: cloneDir, branch: repository.defaultBranch, timeoutMs: 300_000 });
    return analyzeRepository(cloneDir, { git, repoName: repository.fullName });
  } finally {
    fs.rmSync(cloneDir, { recursive: true, force: true });
  }
}
