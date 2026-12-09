import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentRole,
  ExecutionPlan,
  LlmProvider,
  PlanStep,
  PullRequestInfo,
  RepoProfile,
  RepositoryRecord,
  ReviewFinding,
  SkillInfo,
  TaskPhase,
  TaskRecord,
  TaskStatus,
} from '@shipyard/shared';
import { newId, nowIso } from '@shipyard/shared';
import type { EventBus } from '@shipyard/shared';
import type { ShipyardStore } from '@shipyard/store';
import { LocalGit, createGitHostForRepository, resolvePushTarget, type GitHost } from '@shipyard/git';
import {
  TestRunner,
  WorkspaceManager,
  createSandboxDriver,
  type SandboxDriver,
  type TestPlan,
  type TestRunReport,
} from '@shipyard/sandbox';
import { analyzeRepository, profileTestPlan, renderRepoProfile, scanSecurity } from '@shipyard/repo-intel';
import { skillInstructions, type SkillRegistry } from '@shipyard/skills';
import { agentDefinition } from './roles.js';
import { runAgent } from './loop.js';
import { ToolRegistry } from './tools.js';
import { fallbackPlan, parseFindings, parsePlan, repositoryBrief, type ParsedPlan } from './planning.js';
import { buildDeliveryBody, buildRolePrompt } from './prompts.js';

export interface ProviderResolution {
  provider: LlmProvider;
  model: string;
}

export interface TaskRunnerDependencies {
  store: ShipyardStore;
  bus: EventBus;
  workspaceManager: WorkspaceManager;
  skills?: SkillRegistry | null;
  resolveProvider: (task: TaskRecord) => Promise<ProviderResolution>;
  /** Override sandbox creation (tests and embedding). */
  sandboxFactory?: (input: { workspace: string; repository: RepositoryRecord }) => Promise<{ driver: SandboxDriver; warning: string | null }>;
  gitHostFactory?: (repository: RepositoryRecord) => GitHost;
}

export interface RunTaskOptions {
  approvePlan?: boolean;
  approveDelivery?: boolean;
  autoApprove?: boolean;
  requirePlanApproval?: boolean;
  allowPush?: boolean;
  push?: boolean;
  createPullRequest?: boolean;
  skipTests?: boolean;
  maxReviewIterations?: number;
  /** Optional model runtime overrides from platform settings. */
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  dryRun?: boolean;
}

export interface RunTaskResult {
  task: TaskRecord;
  status: TaskStatus;
  awaitingApproval?: 'plan' | 'delivery';
  error?: string;
}

/**
 * End-to-end task pipeline: profile -> discover -> plan -> implement -> test ->
 * review -> repair -> validate -> deliver. Each phase is bounded and writes
 * evidence to the task, artifacts and event stream.
 */
export class TaskRunner {
  constructor(private readonly deps: TaskRunnerDependencies) {}

  async run(taskId: string, options: RunTaskOptions = {}): Promise<RunTaskResult> {
    let task = this.requireTask(taskId);
    const repository = task.repositoryId ? this.deps.store.getRepository(task.repositoryId) : null;
    if (!repository) return this.fail(task, 'The task has no valid repository.');
    if (['completed', 'cancelled'].includes(task.status) && !options.approveDelivery) {
      return { task, status: task.status };
    }
    const autoApprove = options.autoApprove ?? false;
    const runtime = { temperature: options.temperature, maxTokens: options.maxTokens };
    if (task.metadata.pendingApproval === 'delivery' && !(options.approveDelivery || autoApprove)) {
      return { task, status: 'awaiting_approval', awaitingApproval: 'delivery' };
    }
    const started = Date.now();
    let sandbox: SandboxDriver | null = null;
    let git: LocalGit | null = null;

    try {
      task = this.transition(task, 'running', 'classifying', 'Task started');
      task = this.deps.store.updateTask(task.id, { startedAt: task.startedAt ?? nowIso(), error: null, finishedAt: null });

      const resolution = await this.deps.resolveProvider(task);
      const provider = resolution.provider;
      const model = resolution.model || task.model;

      // ---- workspace + repository intelligence ---------------------------
      const { workspace, git: workspaceGit } = await this.ensureWorkspace(task, repository, options);
      git = workspaceGit;
      task = this.deps.store.updateTask(task.id, { workspacePath: workspace.workspacePath, branch: workspace.branch });

      const profile = repository.profile ?? (await this.profileRepository(repository, workspace.workspacePath, git));
      this.deps.bus.emit({
        type: 'repo.profiled',
        taskId: task.id,
        repositoryId: repository.id,
        message: `Repository profiled: ${profile.fileCount} files, ${profile.languages[0]?.name ?? 'unknown language'}`,
        data: { languages: profile.languages.slice(0, 6), frameworks: profile.frameworks, testFrameworks: profile.testFrameworks },
      });
      const sandboxSetup = this.deps.sandboxFactory
        ? await this.deps.sandboxFactory({ workspace: workspace.workspacePath, repository })
        : await createSandboxDriver({
            workspaceRoot: workspace.workspacePath,
            requested: repository.config.sandbox,
            containerImage: repository.config.containerImage,
            network: false,
          });
      sandbox = sandboxSetup.driver;
      if (sandboxSetup.warning) {
        this.deps.bus.emit({ type: 'task.log', taskId: task.id, repositoryId: repository.id, level: 'warning', message: sandboxSetup.warning });
      }

      const artifactsDir = workspace.artifactsDir;
      fs.mkdirSync(artifactsDir, { recursive: true });
      const testRunner = new TestRunner(sandbox, workspace.workspacePath, artifactsDir);
      const repositoryContext = [repositoryBrief(profile), repository.config.instructions ? `Repository instructions:\n${repository.config.instructions}` : '']
        .filter(Boolean)
        .join('\n\n');

      // ---- resume: delivery already approved -----------------------------
      if (task.metadata.pendingApproval === 'delivery' && (options.approveDelivery || autoApprove)) {
        this.deps.store.updateTask(task.id, {
          metadata: { ...task.metadata, pendingApproval: null, deliveryApprovedAt: nowIso() },
          status: 'running',
        });
        task = this.requireTask(task.id);
        task = this.transition(task, 'running', 'delivering', 'Delivery approved; resuming');
        const resumePush = options.allowPush === false ? false : options.push ?? (task.autoPush || repository.config.autoPush);
        const resumePr = options.allowPush === false ? false : options.createPullRequest ?? (task.autoCreatePr || repository.config.autoCreatePr);
        return await this.deliver(task, repository, workspace.workspacePath, git, { ...options, push: resumePush || resumePr, createPullRequest: resumePr }, profile, null);
      }

      // ---- discovery + planning ------------------------------------------
      let plan = task.plan;
      let requirements = String(task.metadata.requirements ?? '');
      if (!plan?.approvedAt) {
        task = this.transition(task, 'running', 'exploring', 'Exploring the repository');
        requirements = await this.runRole(task, repository, profile, provider, model, 'product', {
          prompt: buildRolePrompt('product', { task, repositoryContext, extra: requirements ? `Existing notes:\n${requirements}` : undefined }),
          systemContext: repositoryContext,
          sandbox,
          git,
          artifactsDir,
          runtime,
          signal: options.signal,
        });
        this.deps.store.insertArtifact({ taskId: task.id, kind: 'requirements', name: 'requirements.md', content: requirements });
        task = this.deps.store.updateTask(task.id, { metadata: { ...task.metadata, requirements } });

        task = this.transition(task, 'running', 'planning', 'Drafting an execution plan');
        const architectOutput = await this.runRole(task, repository, profile, provider, model, 'architect', {
          prompt: buildRolePrompt('architect', { task, repositoryContext, extra: requirements }),
          systemContext: repositoryContext,
          sandbox,
          git,
          artifactsDir,
          runtime,
          signal: options.signal,
        });
        const parsed = parsePlan(architectOutput, task);
        plan = parsed.plan;
        for (const warning of parsed.warnings) {
          this.deps.bus.emit({ type: 'task.log', taskId: task.id, repositoryId: repository.id, level: 'warning', message: warning });
        }
        this.deps.store.insertArtifact({ taskId: task.id, kind: 'plan', name: 'plan.json', content: JSON.stringify(plan, null, 2) });
        this.deps.store.updateTask(task.id, { plan, acceptanceCriteria: plan.validation.criteria.length ? plan.validation.criteria : task.acceptanceCriteria });
        this.deps.bus.emit({
          type: 'plan.created',
          taskId: task.id,
          repositoryId: repository.id,
          message: `Plan created with ${plan.steps.length} step(s)`,
          data: { planId: plan.id, summary: plan.summary, risks: plan.risks, steps: plan.steps.map((step) => ({ title: step.title, agentRole: step.agentRole })) },
        });
        task = this.requireTask(task.id);

        const needsApproval = (options.requirePlanApproval ?? true) && !autoApprove && !options.approvePlan;
        if (needsApproval) {
          task = this.deps.store.updateTask(task.id, {
            status: 'awaiting_approval',
            phase: 'planning',
            metadata: { ...task.metadata, pendingApproval: 'plan' },
          });
          this.deps.bus.emit({
            type: 'task.status',
            taskId: task.id,
            repositoryId: repository.id,
            level: 'warning',
            message: 'Waiting for plan approval',
            data: { status: task.status, pendingApproval: 'plan' },
          });
          return { task, status: 'awaiting_approval', awaitingApproval: 'plan' };
        }
      }
      if (!plan) throw new Error('no execution plan available');
      if (!plan.approvedAt) {
        plan = { ...plan, approvedAt: nowIso(), approvedBy: autoApprove ? 'auto' : 'user' };
        this.deps.store.updateTask(task.id, { plan, status: 'running', metadata: { ...task.metadata, pendingApproval: null } });
        task = this.requireTask(task.id);
        this.deps.bus.emit({ type: 'plan.approved', taskId: task.id, repositoryId: repository.id, message: `Plan approved by ${plan.approvedBy}` });
      }

      // ---- implementation -------------------------------------------------
      task = this.transition(task, 'running', 'implementing', 'Implementing the approved plan');
      for (const [index, step] of plan.steps.entries()) {
        if (step.status === 'completed' || step.status === 'skipped') continue;
        plan = await this.executeStep({ task, repository, profile, provider, model, plan, step, index, sandbox, git, artifactsDir, repositoryContext, requirements, options, runtime });
        task = this.requireTask(task.id);
      }

      // A completed code task must actually change the repository. Reporting
      // success for a no-op would be dishonest, so fail loudly with the reason.
      // Changes may be either uncommitted (dirty tree) or committed on the task
      // branch ahead of the base branch — the developer role is instructed to
      // commit its work, so a clean tree with new commits is a valid outcome.
      const implementationChangedRepo = !(await git.status()).clean
        || (await git.log(task.baseBranch, 1)).length > 0;
      if (task.type !== 'unknown' && !implementationChangedRepo) {
        this.deps.bus.emit({
          type: 'task.log',
          taskId: task.id,
          repositoryId: repository.id,
          level: 'error',
          message: 'Implementation finished without modifying any repository files',
        });
        throw new Error('Implementation produced no repository changes; refusing to report success');
      }

      // ---- test + review + repair loop ------------------------------------
      let testReport: TestRunReport | null = null;
      const maxIterations = options.maxReviewIterations ?? task.maxReviewIterations ?? 3;
      if (options.skipTests) {
        this.deps.bus.emit({ type: 'task.log', taskId: task.id, repositoryId: repository.id, level: 'warning', message: 'Tests were explicitly skipped' });
      } else {
        task = this.transition(task, 'running', 'testing', 'Running tests');
        const testPlan = this.buildTestPlan(profile, repository);
        testReport = await this.runTests(testRunner, testPlan, task, repository);
        task = this.requireTask(task.id);
        if (testReport.status === 'failed' || testReport.status === 'environment_error') {
          for (let iteration = 1; iteration <= Math.min(maxIterations, 2); iteration += 1) {
            task = this.transition(task, 'running', 'resolving', `Repairing test failures (attempt ${iteration})`);
            await this.runRole(task, repository, profile, provider, model, 'qe', {
              prompt: buildRolePrompt('qe', {
                task,
                repositoryContext,
                extra: `Tests did not pass. Diagnose and fix the cause.\n\n${testReport.failureSummary}`,
              }),
              systemContext: repositoryContext,
              sandbox,
              git,
              artifactsDir,
              runtime,
              signal: options.signal,
            });
            testReport = await this.runTests(testRunner, testPlan, task, repository);
            task = this.requireTask(task.id);
            if (testReport.status === 'passed' || testReport.status === 'skipped') break;
          }
        }
        if (testReport.status === 'failed') {
          throw new Error(`Tests failed after repair attempts:\n${testReport.failureSummary}`);
        }
        if (testReport.status === 'environment_error') {
          throw new Error(`Test environment is not working, so the change cannot be validated:\n${testReport.failureSummary}`);
        }
      }

      task = this.transition(task, 'running', 'reviewing', 'Reviewing the diff');
      let findings: ReviewFinding[] = [];
      for (let iteration = 0; iteration <= maxIterations; iteration += 1) {
        const security = await scanSecurity(workspace.workspacePath);
        const securityFindings: ReviewFinding[] = security.findings.map((finding) => ({
          id: newId('finding'),
          severity: finding.severity,
          category: `security:${finding.rule}`,
          title: `${finding.rule} in ${finding.path}`,
          detail: `${finding.excerpt}\n${finding.remediation}`,
          file: finding.path,
          line: finding.line,
          suggestion: finding.remediation,
          status: 'open',
          source: 'security',
          createdAt: nowIso(),
        }));
        this.deps.store.insertArtifact({ taskId: task.id, kind: 'security', name: 'security-report.json', content: JSON.stringify(security, null, 2) });
        const reviewOutput = await this.runRole(task, repository, profile, provider, model, 'reviewer', {
          prompt: buildRolePrompt('reviewer', {
            task,
            repositoryContext,
            extra: `Review the diff against ${task.baseBranch}. Findings so far: ${findings.length}.`,
          }),
          systemContext: repositoryContext,
          sandbox,
          git,
          artifactsDir,
          runtime,
          signal: options.signal,
        });
        const parsed = parseFindings(reviewOutput);
        findings = [...parsed.findings, ...securityFindings];
        task = this.deps.store.updateTask(task.id, { findings });
        for (const finding of findings) {
          this.deps.bus.emit({
            type: 'review.finding',
            taskId: task.id,
            repositoryId: repository.id,
            level: finding.severity === 'critical' ? 'error' : finding.severity === 'high' ? 'warning' : 'info',
            message: `[${finding.severity}] ${finding.title}`,
            data: { finding },
          });
        }
        this.deps.store.insertArtifact({ taskId: task.id, kind: 'review', name: `review-${iteration + 1}.json`, content: JSON.stringify(findings, null, 2) });
        const blocking = findings.filter((finding) => finding.status === 'open' && (finding.severity === 'critical' || finding.severity === 'high'));
        if (blocking.length === 0 || iteration >= maxIterations) break;
        task = this.transition(task, 'running', 'resolving', `Addressing ${blocking.length} review finding(s)`);
        this.deps.bus.emit({
          type: 'review.iteration',
          taskId: task.id,
          repositoryId: repository.id,
          message: `Repair iteration ${iteration + 1}: ${blocking.length} blocking finding(s)`,
          data: { iteration: iteration + 1, findings: blocking.map((finding) => finding.title) },
        });
        task = this.deps.store.updateTask(task.id, { reviewIterations: iteration + 1 });
        await this.runRole(task, repository, profile, provider, model, 'developer', {
          prompt: buildRolePrompt('developer', {
            task,
            repositoryContext,
            extra: `Fix these review findings without regressing existing behavior:\n${blocking
              .map((finding) => `- [${finding.severity}] ${finding.title} (${finding.file ?? 'unknown'}:${finding.line ?? '?'}) ${finding.detail}\n  Suggestion: ${finding.suggestion ?? 'none'}`)
              .join('\n')}`,
          }),
          systemContext: repositoryContext,
          sandbox,
          git,
          artifactsDir,
          runtime,
          signal: options.signal,
        });
        task = this.requireTask(task.id);
        if (!options.skipTests) {
          testReport = await this.runTests(testRunner, this.buildTestPlan(profile, repository), task, repository);
          task = this.requireTask(task.id);
          if (testReport.status === 'failed') throw new Error(`Tests failed while fixing review findings:\n${testReport.failureSummary}`);
        }
      }
      const openBlocking = findings.filter((finding) => finding.status === 'open' && (finding.severity === 'critical' || finding.severity === 'high'));
      if (openBlocking.length > 0) throw new Error(`Unresolved blocking review findings: ${openBlocking.map((finding) => finding.title).join('; ')}`);

      // ---- validate + deliver ---------------------------------------------
      task = this.transition(task, 'running', 'validating', 'Final validation');
      if (!options.skipTests && testReport) {
        const finalReport = testReport.status === 'passed' ? testReport : await this.runTests(testRunner, this.buildTestPlan(profile, repository), task, repository);
        task = this.requireTask(task.id);
        if (finalReport.status === 'failed' || finalReport.status === 'environment_error') {
          throw new Error(`Final validation failed:\n${finalReport.failureSummary}`);
        }
      }

      const pushAllowed = options.allowPush ?? true;
      const shouldPr = pushAllowed && (options.createPullRequest ?? (task.autoCreatePr || repository.config.autoCreatePr));
      const shouldPush = pushAllowed && (shouldPr || (options.push ?? (task.autoPush || repository.config.autoPush)));
      if (!pushAllowed && (task.autoPush || task.autoCreatePr)) {
        this.deps.bus.emit({ type: 'task.log', taskId: task.id, repositoryId: repository.id, level: 'warning', message: 'Push and pull-request creation are disabled by platform settings' });
      }
      if (!options.dryRun && (shouldPush || shouldPr)) {
        const deliveryApproved = options.approveDelivery || autoApprove;
        if (!deliveryApproved) {
          task = this.deps.store.updateTask(task.id, {
            status: 'awaiting_approval',
            phase: 'delivering',
            metadata: { ...task.metadata, pendingApproval: 'delivery' },
          });
          this.deps.bus.emit({
            type: 'task.status',
            taskId: task.id,
            repositoryId: repository.id,
            level: 'warning',
            message: 'Waiting for delivery approval (push / pull request)',
            data: { status: task.status, pendingApproval: 'delivery' },
          });
          return { task, status: 'awaiting_approval', awaitingApproval: 'delivery' };
        }
        task = this.deps.store.updateTask(task.id, { metadata: { ...task.metadata, pendingApproval: null, deliveryApprovedAt: nowIso() } });
        task = this.requireTask(task.id);
      }

      task = this.transition(task, 'running', 'delivering', options.dryRun ? 'Dry run: delivery skipped' : 'Delivering the change');
      return await this.deliver(task, repository, workspace.workspacePath, git, { ...options, push: shouldPush, createPullRequest: shouldPr }, profile, { requirements, testReport, findings });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.deps.bus.emit({ type: 'task.failed', taskId, repositoryId: task.repositoryId, level: 'error', message: `Task failed: ${message}`, data: { error: message } });
      const failed = this.deps.store.updateTask(taskId, {
        status: 'failed',
        phase: task.phase,
        error: message,
        finishedAt: nowIso(),
        metrics: { ...task.metrics, durationMs: Date.now() - started },
      });
      this.deps.store.appendAudit({
        id: newId('audit'),
        ts: nowIso(),
        actor: 'system',
        action: 'task.failed',
        taskId,
        repositoryId: task.repositoryId,
        severity: 'warning',
        detail: message,
        metadata: {},
      });
      return { task: failed, status: 'failed', error: message };
    } finally {
      if (sandbox?.dispose) await sandbox.dispose().catch(() => undefined);
    }
  }

  // -------------------------------------------------------------------------
  // Workspace + profile
  // -------------------------------------------------------------------------

  private async ensureWorkspace(
    task: TaskRecord,
    repository: RepositoryRecord,
    options: RunTaskOptions,
  ): Promise<{ workspace: Awaited<ReturnType<WorkspaceManager['create']>>; git: LocalGit }> {
    if (task.workspacePath && fs.existsSync(path.join(task.workspacePath, '.git'))) {
      const workspace = this.deps.workspaceManager.open({
        taskId: task.id,
        repository: repository.fullName,
        provider: repository.provider,
        baseBranch: task.baseBranch,
        branch: task.branch ?? task.baseBranch,
        workspacePath: task.workspacePath,
        artifactsDir: this.deps.workspaceManager.artifactsDir(task.id),
        createdAt: task.createdAt,
        source: 'local-path',
      });
      return { workspace, git: workspace.git };
    }
    const branch = task.branch || `shipyard/${slug(task.title)}-${task.id.slice(-6)}`;
    const workspace = await this.deps.workspaceManager.create({
      taskId: task.id,
      repository,
      baseBranch: task.baseBranch,
      branch,
      timeoutMs: 900_000,
    });
    this.deps.bus.emit({
      type: 'task.log',
      taskId: task.id,
      repositoryId: repository.id,
      message: `Workspace ready at ${workspace.workspacePath} on branch ${branch}`,
      data: { workspace: workspace.workspacePath, branch, source: workspace.source },
    });
    return { workspace, git: workspace.git };
  }

  private async profileRepository(repository: RepositoryRecord, workspace: string, git: LocalGit): Promise<RepoProfile> {
    const profile = await analyzeRepository(workspace, { git, repoName: repository.fullName });
    this.deps.store.updateRepository(repository.id, { profile, lastAnalyzedAt: nowIso() });
    return profile;
  }

  // -------------------------------------------------------------------------
  // Execution helpers
  // -------------------------------------------------------------------------

  private async runRole(
    task: TaskRecord,
    repository: RepositoryRecord,
    profile: NonNullable<RepositoryRecord['profile']>,
    provider: LlmProvider,
    model: string,
    role: Parameters<typeof agentDefinition>[0],
    input: { prompt: string; systemContext: string; sandbox: SandboxDriver; git: LocalGit; artifactsDir: string; runtime?: { temperature?: number; maxTokens?: number }; signal?: AbortSignal },
  ): Promise<string> {
    const definition = agentDefinition(role);
    const selected = this.selectSkills(task, role, input.prompt);
    if (selected.length > 0) {
      this.deps.bus.emit({
        type: 'skills.discovered',
        taskId: task.id,
        repositoryId: repository.id,
        message: `Selected ${selected.length} skill(s) for ${role}: ${selected.map((skill) => skill.name).join(', ')}`,
        data: { role, skills: selected.map((skill) => skill.name) },
      });
      const names = new Set([...task.skillNames, ...selected.map((skill) => skill.name)]);
      task = this.deps.store.updateTask(task.id, { skillNames: [...names] });
    }
    const tools = new ToolRegistry(
      {
        taskId: task.id,
        repositoryId: repository.id,
        workspace: task.workspacePath ?? '',
        artifactsDir: input.artifactsDir,
        sandbox: input.sandbox,
        git: input.git,
        store: this.deps.store,
        bus: this.deps.bus,
        agentRunId: null,
        signal: input.signal,
      },
      { allowedTools: definition.allowedTools, readOnly: role === 'reviewer' || role === 'architect' || role === 'product' || role === 'release' },
    );
    const result = await runAgent({
      taskId: task.id,
      repositoryId: repository.id,
      role,
      provider,
      model,
      userPrompt: input.prompt,
      systemContext: [input.systemContext, selected.length ? `Relevant skill instructions:\n${skillInstructions(selected)}` : ''].filter(Boolean).join('\n\n'),
      tools,
      store: this.deps.store,
      bus: this.deps.bus,
      maxTurns: definition.maxTurns,
      temperature: input.runtime?.temperature,
      maxTokens: input.runtime?.maxTokens,
      signal: input.signal,
    });
    const current = this.requireTask(task.id);
    this.deps.store.updateTask(task.id, {
      metrics: {
        ...current.metrics,
        agentRuns: current.metrics.agentRuns + 1,
        toolCalls: current.metrics.toolCalls + result.toolCalls,
        inputTokens: current.metrics.inputTokens + result.inputTokens,
        outputTokens: current.metrics.outputTokens + result.outputTokens,
      },
    });
    return result.output;
  }

  private async executeStep(input: {
    task: TaskRecord;
    repository: RepositoryRecord;
    profile: NonNullable<RepositoryRecord['profile']>;
    provider: LlmProvider;
    model: string;
    plan: ExecutionPlan;
    step: PlanStep;
    index: number;
    sandbox: SandboxDriver;
    git: LocalGit;
    artifactsDir: string;
    repositoryContext: string;
    requirements: string;
    options: RunTaskOptions;
    runtime?: { temperature?: number; maxTokens?: number };
  }): Promise<ExecutionPlan> {
    const { task, plan, step } = input;
    if (step.agentRole === 'reviewer') {
      return this.updateStep(plan, step.id, { status: 'skipped', output: 'Deferred to the review phase' });
    }
    let next = this.updateStep(plan, step.id, { status: 'running', startedAt: nowIso(), attempts: step.attempts + 1 });
    this.deps.bus.emit({
      type: 'step.started',
      taskId: task.id,
      repositoryId: input.repository.id,
      message: `Step ${input.index + 1}/${plan.steps.length}: ${step.title}`,
      data: { stepId: step.id, title: step.title, agentRole: step.agentRole, skills: step.skills },
    });
    const prompt = buildRolePrompt(step.agentRole, {
      task,
      repositoryContext: input.repositoryContext,
      extra: `Approved plan:\n${plan.summary}\n\nRequirements:\n${input.requirements}\n\nCurrent step: ${step.title}\n${step.description}`,
    });
    try {
      const output = await this.runRole(task, input.repository, input.profile, input.provider, input.model, step.agentRole, {
        prompt,
        systemContext: input.repositoryContext,
        sandbox: input.sandbox,
        git: input.git,
        artifactsDir: input.artifactsDir,
        runtime: input.runtime,
        signal: input.options.signal,
      });
      next = this.updateStep(next, step.id, { status: 'completed', output: output.slice(0, 20_000), finishedAt: nowIso() });
      this.deps.bus.emit({
        type: 'step.finished',
        taskId: task.id,
        repositoryId: input.repository.id,
        message: `Step completed: ${step.title}`,
        data: { stepId: step.id, summary: output.slice(0, 500) },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      next = this.updateStep(next, step.id, { status: 'failed', error: message, finishedAt: nowIso() });
      this.deps.bus.emit({
        type: 'step.failed',
        taskId: task.id,
        repositoryId: input.repository.id,
        level: 'error',
        message: `Step failed: ${step.title}: ${message}`,
        data: { stepId: step.id, error: message },
      });
      if ((step.attempts + 1) < step.maxAttempts) {
        const retry = next.steps.find((candidate) => candidate.id === step.id)!;
        return this.executeStep({ ...input, plan: next, step: retry, options: input.options });
      }
      throw error;
    } finally {
      this.deps.store.updateTask(task.id, { plan: next });
    }
    return next;
  }

  private updateStep(plan: ExecutionPlan, stepId: string, patch: Partial<PlanStep>): ExecutionPlan {
    return { ...plan, steps: plan.steps.map((step) => (step.id === stepId ? { ...step, ...patch } : step)) };
  }

  private buildTestPlan(profile: NonNullable<RepositoryRecord['profile']>, repository: RepositoryRecord): TestPlan {
    const config = repository.config;
    const plan = profileTestPlan(
      profile,
      {
        install: config.installCommand || undefined,
        test: config.testCommand || undefined,
        lint: config.lintCommand || undefined,
        typecheck: config.typecheckCommand || undefined,
        build: config.buildCommand || undefined,
      },
      config.testTimeoutSeconds || 900,
    );
    const env = config.env ?? {};
    const withEnv = (command: TestPlan[keyof TestPlan]) => (command ? { ...command, env: { ...env, ...(command.env ?? {}) } } : null);
    return {
      install: withEnv(plan.install),
      test: withEnv(plan.test),
      lint: withEnv(plan.lint),
      typecheck: withEnv(plan.typecheck),
      build: withEnv(plan.build),
    };
  }

  private async runTests(testRunner: TestRunner, plan: TestPlan, task: TaskRecord, repository: RepositoryRecord): Promise<TestRunReport> {
    const report = await testRunner.run(plan, {});
    this.deps.store.insertArtifact({ taskId: task.id, kind: 'test', name: 'test-report.json', content: JSON.stringify(report, null, 2) });
    const current = this.requireTask(task.id);
    this.deps.store.updateTask(task.id, {
      metrics: {
        ...current.metrics,
        testsRun: current.metrics.testsRun + report.counts.total,
        testsPassed: current.metrics.testsPassed + report.counts.passed,
        testsFailed: current.metrics.testsFailed + report.counts.failed,
      },
    });
    for (const suite of report.suites) {
      this.deps.bus.emit({
        type: 'validation.result',
        taskId: task.id,
        repositoryId: repository.id,
        level: suite.status === 'passed' ? 'info' : suite.status === 'skipped' ? 'debug' : suite.status === 'blocked' ? 'warning' : 'error',
        message: `${String(suite.name)}: ${suite.status}${suite.counts.total ? ` (${suite.counts.passed} passed, ${suite.counts.failed} failed)` : ''}`,
        data: { suite: suite.name, status: suite.status, exitCode: suite.exitCode, counts: suite.counts, reason: suite.reason, artifacts: suite.artifacts },
      });
    }
    if (report.status === 'skipped') {
      this.deps.bus.emit({ type: 'task.log', taskId: task.id, repositoryId: repository.id, level: 'warning', message: 'No test command is configured or detected; validation relies on review and inspection.' });
    }
    return report;
  }

  private async deliver(
    task: TaskRecord,
    repository: RepositoryRecord,
    workspacePath: string,
    git: LocalGit,
    options: RunTaskOptions,
    profile: NonNullable<RepositoryRecord['profile']>,
    evidence: { requirements: string; testReport: TestRunReport | null; findings: ReviewFinding[] } | null,
  ): Promise<RunTaskResult> {
    let current = task;
    if (options.dryRun) {
      this.deps.bus.emit({ type: 'task.log', taskId: task.id, repositoryId: repository.id, message: 'Dry run: no push or pull request was created' });
    } else {
      const status = await git.status();
      if (!status.clean) {
        const commit = await git.commitAll(commitMessage(task));
        this.deps.bus.emit({
          type: 'task.log',
          taskId: task.id,
          repositoryId: repository.id,
          message: commit.committed ? `Committed final changes as ${commit.sha.slice(0, 8)}` : 'No uncommitted changes to commit',
          data: { sha: commit.sha },
        });
      }
      if (options.push) {
        const target = resolvePushTarget(repository);
        const deliveryGit = new LocalGit(workspacePath, target.token ? [target.token] : []);
        const branch = await deliveryGit.currentBranch();
        this.deps.bus.emit({ type: 'task.log', taskId: task.id, repositoryId: repository.id, message: `Pushing branch ${branch}` });
        await deliveryGit.push({ branch, remoteUrl: target.url });
        this.deps.store.appendAudit({
          id: newId('audit'),
          ts: nowIso(),
          actor: 'agent',
          action: 'git.push',
          taskId: task.id,
          repositoryId: repository.id,
          severity: 'info',
          detail: `Pushed ${branch} to ${repository.fullName}`,
          metadata: { branch },
        });
      }
      if (options.createPullRequest) {
        const pr = await this.createPullRequest(task, repository, profile, evidence);
        if (pr) {
          current = this.deps.store.updateTask(current.id, { pr });
          this.deps.bus.emit({
            type: 'pr.created',
            taskId: current.id,
            repositoryId: repository.id,
            message: `Pull request #${pr.number} created: ${pr.url}`,
            data: { pr },
          });
          this.deps.store.appendAudit({
            id: newId('audit'),
            ts: nowIso(),
            actor: 'agent',
            action: 'pull_request.created',
            taskId: current.id,
            repositoryId: repository.id,
            severity: 'info',
            detail: pr.url,
            metadata: { number: pr.number },
          });
        }
      }
    }

    const summary = [
      `Implemented: ${task.title}`,
      task.summary ?? '',
      evidence?.testReport ? `Tests: ${evidence.testReport.status} (${evidence.testReport.counts.passed} passed, ${evidence.testReport.counts.failed} failed)` : 'Tests: not run',
      current.pr ? `Pull request: ${current.pr.url}` : '',
      options.dryRun ? 'Delivery: dry run' : options.push || options.createPullRequest ? 'Delivery: completed' : 'Delivery: local only (no push requested)',
    ]
      .filter(Boolean)
      .join('\n');
    current = this.deps.store.updateTask(current.id, {
      status: 'completed',
      phase: 'done',
      summary,
      finishedAt: nowIso(),
      error: null,
      metadata: { ...current.metadata, pendingApproval: null },
      metrics: {
        ...current.metrics,
        stepsCompleted: current.plan?.steps.filter((step) => step.status === 'completed').length ?? 0,
        stepsTotal: current.plan?.steps.length ?? 0,
        durationMs: current.startedAt ? Date.now() - new Date(current.startedAt).getTime() : 0,
      },
    });
    this.deps.bus.emit({
      type: 'task.completed',
      taskId: current.id,
      repositoryId: repository.id,
      message: `Task completed: ${task.title}`,
      data: { summary, pr: current.pr, metrics: current.metrics },
    });
    return { task: current, status: 'completed' };
  }

  private async createPullRequest(
    task: TaskRecord,
    repository: RepositoryRecord,
    profile: NonNullable<RepositoryRecord['profile']>,
    evidence: { requirements: string; testReport: TestRunReport | null; findings: ReviewFinding[] } | null,
  ): Promise<PullRequestInfo | null> {
    if (repository.provider === 'local') {
      this.deps.bus.emit({
        type: 'task.log',
        taskId: task.id,
        repositoryId: repository.id,
        level: 'warning',
        message: 'Local repositories have no API host, so no pull request was created',
      });
      return null;
    }
    let host: GitHost;
    try {
      host = this.deps.gitHostFactory ? this.deps.gitHostFactory(repository) : createGitHostForRepository(repository);
    } catch (error) {
      this.deps.bus.emit({
        type: 'task.log',
        taskId: task.id,
        repositoryId: repository.id,
        level: 'warning',
        message: `Could not create a host client: ${(error as Error).message}`,
      });
      return null;
    }
    const body = buildDeliveryBody({
      task,
      profile,
      requirements: evidence?.requirements ?? '',
      tests: evidence?.testReport
        ? `Status: ${evidence.testReport.status}\n${evidence.testReport.suites
            .filter((suite) => suite.command)
            .map((suite) => `- ${String(suite.name)}: ${suite.status} — \`${suite.command}\``)
            .join('\n')}`
        : 'Not run',
      findings: evidence?.findings ?? task.findings,
    });
    const pr = await host.createPullRequest({
      title: task.title,
      body,
      head: task.branch ?? (await new LocalGit(task.workspacePath ?? '').currentBranch()),
      base: task.baseBranch,
      draft: task.autonomy !== 'autonomous',
    });
    return pr;
  }

  private selectSkills(task: TaskRecord, role: AgentRole, extra: string): SkillInfo[] {
    if (!this.deps.skills) return [];
    try {
      return this.deps.skills.search({
        query: `${task.title} ${task.description} ${extra.slice(0, 500)}`,
        taskType: task.type,
        role,
        limit: 4,
        includeDisabled: false,
      });
    } catch {
      return [];
    }
  }

  // -------------------------------------------------------------------------
  // Task state helpers
  // -------------------------------------------------------------------------

  private requireTask(taskId: string): TaskRecord {
    const task = this.deps.store.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    return task;
  }

  private transition(task: TaskRecord, status: TaskStatus, phase: TaskPhase, message: string): TaskRecord {
    const next = this.deps.store.updateTask(task.id, { status, phase });
    this.deps.bus.emit({
      type: phase === 'done' ? 'task.completed' : 'task.phase',
      taskId: task.id,
      repositoryId: task.repositoryId,
      message,
      data: { status, phase, previousPhase: task.phase },
    });
    return next;
  }

  private fail(task: TaskRecord, message: string): RunTaskResult {
    const failed = this.deps.store.updateTask(task.id, { status: 'failed', error: message, finishedAt: nowIso() });
    this.deps.bus.emit({ type: 'task.failed', taskId: task.id, repositoryId: task.repositoryId, level: 'error', message });
    return { task: failed, status: 'failed', error: message };
  }
}

function commitMessage(task: TaskRecord): string {
  const prefix: Record<string, string> = {
    bug_fix: 'fix',
    feature: 'feat',
    enhancement: 'feat',
    refactor: 'refactor',
    tech_debt: 'refactor',
    test: 'test',
    ci_failure: 'ci',
    dependency: 'chore',
    security: 'fix',
    documentation: 'docs',
    performance: 'perf',
    cross_repo: 'feat',
    release: 'chore',
  };
  const type = prefix[task.type] ?? 'chore';
  return `${type}: ${task.title.replace(/\s+/g, ' ').slice(0, 70)}`;
}

export function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'task';
}

export { fallbackPlan, renderRepoProfile };
