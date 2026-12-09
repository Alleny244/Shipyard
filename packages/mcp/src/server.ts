import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { newId, nowIso, SHIPYARD_VERSION, TASK_TYPES, type TaskRecord, type TaskType } from '@shipyard/shared';
import type { ShipyardStore } from '@shipyard/store';
import { defaultRepositoryConfig } from '@shipyard/store';
import type { SkillRegistry } from '@shipyard/skills';
import { fetchIssue, renderRepoProfile } from '@shipyard/agents';

export interface McpContext {
  store: ShipyardStore;
  skills?: SkillRegistry;
  /** Optional runner hook. Without it tasks are created but must be started through the HTTP API. */
  startTask?: (taskId: string, options?: Record<string, unknown>) => unknown | Promise<unknown>;
  version?: string;
}

const TASK_TYPES_SET = new Set<string>(TASK_TYPES);

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

/** An MCP server that exposes Shipyard's control plane to any MCP-compatible client. */
export function createShipyardMcpServer(context: McpContext): McpServer {
  const { store, skills, startTask } = context;
  const server = new McpServer(
    { name: 'shipyard', version: context.version ?? SHIPYARD_VERSION, websiteUrl: 'https://github.com/shipyard-dev/shipyard' },
    { capabilities: { tools: {}, prompts: {}, resources: {} } },
  );

  server.registerTool('shipyard_list_tasks', {
    title: 'List Shipyard tasks',
    description: 'List engineering tasks with status, phase, repository and delivery metadata.',
    inputSchema: {
      status: z.string().optional().describe('Comma-separated statuses: queued,running,awaiting_approval,blocked,completed,failed,cancelled'),
      repositoryId: z.string().optional(),
      search: z.string().optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    annotations: { readOnlyHint: true },
  }, async ({ status, repositoryId, search, limit }) => {
    const tasks = store.listTasks({ status: status ? status.split(',') as any : undefined, repositoryId, search, limit });
    return text({ count: tasks.length, tasks });
  });

  server.registerTool('shipyard_get_task', {
    title: 'Get Shipyard task',
    description: 'Fetch one task with its plan, agent runs, findings, artifacts, commands and recent events.',
    inputSchema: { taskId: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ taskId }) => {
    const task = store.getTask(taskId);
    if (!task) return { ...text(`Task not found: ${taskId}`), isError: true };
    return text({
      task,
      runs: store.listAgentRuns(taskId),
      toolInvocations: store.listToolInvocations(taskId, 200),
      commands: store.listCommands(taskId, 200),
      artifacts: store.listArtifacts(taskId).map(({ content, ...artifact }) => ({ ...artifact, size: content.length })),
      events: store.listEvents(taskId, 0, 300),
    });
  });

  server.registerTool('shipyard_create_task', {
    title: 'Create Shipyard task',
    description: 'Queue an engineering task. Pass issueUrl to fetch an issue, pull request or documentation page and use it as task context; title and description may then be omitted. Set run=true only when this server has a runner; otherwise start it through POST /api/tasks/:id/run.',
    inputSchema: {
      title: z.string().min(3).max(300).optional(),
      description: z.string().min(5).optional(),
      issueUrl: z.string().max(2000).optional().describe('Absolute http(s) URL of an issue, pull request or page to use as context'),
      repositoryId: z.string().optional(),
      type: z.enum([...TASK_TYPES] as [TaskType, ...TaskType[]]).optional(),
      baseBranch: z.string().optional(),
      autonomy: z.enum(['assisted', 'supervised', 'autonomous']).optional(),
      acceptanceCriteria: z.array(z.string()).max(30).optional(),
      run: z.boolean().optional(),
    },
  }, async (input) => {
    const repository = input.repositoryId ? store.getRepository(input.repositoryId) : null;
    if (input.repositoryId && !repository) return { ...text(`Repository not found: ${input.repositoryId}`), isError: true };
    let title = input.title?.trim() ?? '';
    let description = input.description?.trim() ?? '';
    let sourceUrl: string | null = null;
    let sourceKind: string | null = null;
    if (input.issueUrl) {
      try {
        const document = await fetchIssue(input.issueUrl, { maxChars: 55_000, timeoutMs: 30_000 });
        sourceUrl = document.finalUrl;
        sourceKind = document.kind;
        title = title || (document.title ?? '').slice(0, 300) || input.issueUrl;
        const fetched = `## Source\n${document.finalUrl}\n\n${document.text}`;
        description = description ? `${fetched}\n\n---\n\n${description}` : fetched;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ...text(`Could not read issueUrl: ${message}`), isError: true };
      }
    }
    if (!title) return { ...text('title or issueUrl is required'), isError: true };
    if (!description) return { ...text('description or issueUrl is required'), isError: true };
    const settings = store.getSettings();
    const now = nowIso();
    const task = store.insertTask({
      id: newId('task'),
      title: title.slice(0, 300),
      description: description.slice(0, 60_000),
      type: input.type ?? 'feature',
      typeConfidence: input.type ? 1 : 0.5,
      status: 'queued',
      phase: 'queued',
      repositoryId: repository?.id ?? null,
      providerId: settings.defaultProviderId,
      model: settings.defaultModel,
      autonomy: input.autonomy ?? settings.defaults.autonomy,
      baseBranch: input.baseBranch ?? repository?.defaultBranch ?? 'main',
      branch: null,
      workspacePath: null,
      plan: null,
      acceptanceCriteria: input.acceptanceCriteria ?? [],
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
      metadata: { source: 'mcp', ...(sourceUrl ? { sourceUrl, sourceKind } : {}) },
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
    });
    if (input.run) {
      if (!startTask) {
        return text({ task, started: false, warning: 'Task queued. No runner is attached to this MCP server; start it through POST /api/tasks/:id/run.' });
      }
      await startTask(task.id);
      return text({ task: store.getTask(task.id) ?? task, started: true });
    }
    return text({ task, started: false });
  });

  server.registerTool('shipyard_approve_task', {
    title: 'Approve Shipyard task gate',
    description: 'Record approval for a pending plan or delivery gate. This does not itself resume execution unless a runner is attached.',
    inputSchema: { taskId: z.string(), kind: z.enum(['plan', 'delivery']), by: z.string().optional() },
  }, async ({ taskId, kind, by }) => {
    const task = store.getTask(taskId);
    if (!task) return { ...text(`Task not found: ${taskId}`), isError: true };
    const now = nowIso();
    const updated = store.updateTask(taskId, kind === 'plan'
      ? { plan: task.plan ? { ...task.plan, approvedAt: now, approvedBy: by ?? 'mcp-client' } : null, metadata: { ...task.metadata, pendingApproval: null } }
      : { metadata: { ...task.metadata, deliveryApprovedBy: by ?? 'mcp-client' } });
    if (startTask) {
      await startTask(taskId, { [kind === 'plan' ? 'approvePlan' : 'approveDelivery']: true });
    }
    return text({ task: store.getTask(taskId) ?? updated, resumed: Boolean(startTask) });
  });

  server.registerTool('shipyard_list_repositories', {
    title: 'List Shipyard repositories',
    description: 'List registered repositories with their deterministic profile and configuration.',
    inputSchema: { limit: z.number().int().min(1).max(200).optional() },
    annotations: { readOnlyHint: true },
  }, async ({ limit }) => {
    const repositories = store.listRepositories().slice(0, limit ?? 200);
    return text({ count: repositories.length, repositories });
  });

  server.registerTool('shipyard_repository_profile', {
    title: 'Render repository profile',
    description: 'Return the stored repository profile as Markdown, optionally with the effective test commands.',
    inputSchema: { repositoryId: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ repositoryId }) => {
    const repository = store.getRepository(repositoryId);
    if (!repository) return { ...text(`Repository not found: ${repositoryId}`), isError: true };
    if (!repository.profile) return { ...text('Repository has not been analyzed yet. POST /api/repositories/:id/analyze.'), isError: true };
    return text({ markdown: renderRepoProfile(repository.profile), config: repository.config ?? defaultRepositoryConfig() });
  });

  if (skills) {
    server.registerTool('shipyard_list_skills', {
      title: 'List Agent Skills',
      description: 'Search installed Agent Skills by keyword, category or task type.',
      inputSchema: { query: z.string().optional(), category: z.string().optional(), taskType: z.string().optional(), limit: z.number().int().min(1).max(100).optional() },
      annotations: { readOnlyHint: true },
    }, async (input) => {
      const found = skills.search({ ...input, includeDisabled: true, limit: input.limit ?? 50 });
      return text({ count: found.length, skills: found.map(({ body, ...skill }) => ({ ...skill, bodyPreview: body.slice(0, 400) })) });
    });

    server.registerTool('shipyard_get_skill', {
      title: 'Read Agent Skill',
      description: 'Read the full SKILL.md instructions for one installed skill.',
      inputSchema: { name: z.string(), maxChars: z.number().int().min(100).max(60_000).optional() },
      annotations: { readOnlyHint: true },
    }, async ({ name, maxChars }) => {
      const skill = skills.get(name);
      if (!skill) return { ...text(`Skill not found: ${name}`), isError: true };
      return text({ name: skill.name, description: skill.description, category: skill.category, instructions: skill.body.slice(0, maxChars ?? 20_000), truncated: skill.body.length > (maxChars ?? 20_000) });
    });
  }

  server.registerTool('shipyard_list_proposals', {
    title: 'List proactive proposals',
    description: 'List deterministic maintenance proposals discovered from repository evidence.',
    inputSchema: { repositoryId: z.string().optional(), status: z.enum(['proposed', 'accepted', 'dismissed', 'executed']).optional() },
    annotations: { readOnlyHint: true },
  }, async (input) => {
    const proposals = store.listProposals(input);
    return text({ count: proposals.length, proposals });
  });

  server.registerTool('shipyard_task_events', {
    title: 'Read task events',
    description: 'Read persisted execution events for a task after a sequence number.',
    inputSchema: { taskId: z.string(), after: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(1000).optional() },
    annotations: { readOnlyHint: true },
  }, async ({ taskId, after, limit }) => {
    if (!store.getTask(taskId)) return { ...text(`Task not found: ${taskId}`), isError: true };
    return text({ events: store.listEvents(taskId, after ?? 0, limit ?? 200) });
  });

  server.registerTool('shipyard_stats', {
    title: 'Shipyard dashboard stats',
    description: 'Return aggregate task, repository, proposal and delivery counters.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => text(store.stats()));

  server.registerResource('task', new ResourceTemplate('shipyard://tasks/{taskId}', { list: undefined }), {
    title: 'Shipyard task',
    description: 'A task record with plan and recent events.',
    mimeType: 'application/json',
  }, async (uri, variables) => {
    const taskId = decodeURIComponent(String(variables.taskId ?? String(uri).split('/').pop() ?? ''));
    const task = store.getTask(taskId);
    return {
      contents: [{
        uri: String(uri),
        mimeType: 'application/json',
        text: task ? JSON.stringify({ task, events: store.listEvents(taskId, 0, 100) }, null, 2) : JSON.stringify({ error: 'task not found' }),
      }],
    };
  });

  server.registerPrompt('implement_issue', {
    title: 'Implement an issue with Shipyard',
    description: 'Create a Shipyard task from an issue description or URL and optionally start it.',
    argsSchema: { title: z.string().optional(), description: z.string().optional(), issueUrl: z.string().optional(), repositoryId: z.string().optional() },
  }, ({ title, description, issueUrl, repositoryId }) => {
    const target = issueUrl
      ? `issueUrl: ${issueUrl}`
      : `Title: ${title ?? ''}\n\nDescription:\n${description ?? ''}`;
    return {
      messages: [{
        role: 'user',
        content: { type: 'text', text: `Use shipyard_create_task to queue this issue${repositoryId ? ` for repository ${repositoryId}` : ''}, then report the task id and any approval gate.\n\n${target}` },
      }],
    };
  });

  return server;
}
