import { z } from 'zod';
import { AGENT_ROLES, TASK_TYPES } from './types.js';

export const autonomySchema = z.enum(['assisted', 'supervised', 'autonomous']);
export const taskTypeSchema = z.enum(TASK_TYPES);
export const agentRoleSchema = z.enum(AGENT_ROLES);
export const severitySchema = z.enum(['critical', 'high', 'medium', 'low']);

export const createTaskSchema = z
  .object({
    title: z.string().trim().min(3).max(300).optional(),
    description: z.string().trim().min(1).max(60_000).optional(),
    /** Fetch an issue, pull request or page and use it as task context. */
    issueUrl: z.string().trim().max(2000).optional(),
    repositoryId: z.string().min(1).nullable().optional(),
    type: taskTypeSchema.optional(),
    providerId: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    baseBranch: z.string().min(1).max(200).optional(),
    autonomy: autonomySchema.optional(),
    autoPush: z.boolean().optional(),
    autoCreatePr: z.boolean().optional(),
    skillNames: z.array(z.string()).max(40).optional(),
    acceptanceCriteria: z.array(z.string()).max(40).optional(),
    maxReviewIterations: z.number().int().min(0).max(10).optional(),
    issueNumber: z.number().int().positive().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    /** Demo/test only: scripted tool calls for the replay provider. */
    demoScript: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .refine((value) => Boolean(value.title || value.issueUrl), { message: 'title or issueUrl is required', path: ['title'] })
  .refine((value) => Boolean(value.description || value.issueUrl), { message: 'description or issueUrl is required', path: ['description'] });
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const approvePlanSchema = z.object({
  approved: z.boolean(),
  note: z.string().max(2000).optional(),
});

export const repositoryConfigSchema = z
  .object({
    instructions: z.string().max(20_000),
    installCommand: z.string().max(500).nullable(),
    buildCommand: z.string().max(500).nullable(),
    testCommand: z.string().max(500).nullable(),
    lintCommand: z.string().max(500).nullable(),
    typecheckCommand: z.string().max(500).nullable(),
    securityCommand: z.string().max(500).nullable(),
    containerImage: z.string().max(300).nullable(),
    sandbox: z.enum(['local', 'container', 'auto']),
    autoPush: z.boolean(),
    autoCreatePr: z.boolean(),
    env: z.record(z.string(), z.string()),
    testTimeoutSeconds: z.number().int().min(10).max(3600),
  })
  .partial();

export const createRepositorySchema = z.object({
  provider: z.enum(['github', 'gitlab', 'local']),
  fullName: z.string().trim().min(1).max(300),
  url: z.string().max(1000).optional(),
  defaultBranch: z.string().min(1).max(200).default('main'),
  cloneUrl: z.string().max(1000).nullable().optional(),
  localPath: z.string().max(1000).nullable().optional(),
  description: z.string().max(2000).optional(),
  private: z.boolean().optional(),
  config: repositoryConfigSchema.optional(),
});
export type CreateRepositoryInput = z.infer<typeof createRepositorySchema>;

export const updateRepositorySchema = createRepositorySchema.partial().omit({ provider: true });

export const providerConfigSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
  kind: z.enum(['openai', 'anthropic', 'gemini', 'ollama', 'openai-compatible', 'replay']),
  label: z.string().min(1).max(100),
  baseUrl: z.string().max(1000).nullable().optional(),
  defaultModel: z.string().min(1).max(200),
  apiKey: z.string().max(500).nullable().optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});
export type ProviderConfigInput = z.infer<typeof providerConfigSchema>;

export const settingsUpdateSchema = z
  .object({
    defaultProviderId: z.string().min(1),
    defaultModel: z.string().min(1),
    defaults: z
      .object({
        autonomy: autonomySchema,
        autoPush: z.boolean(),
        autoCreatePr: z.boolean(),
        maxReviewIterations: z.number().int().min(0).max(10),
      })
      .partial(),
    autonomy: z
      .object({
        requirePlanApproval: z.boolean(),
        allowPush: z.boolean(),
        allowMerge: z.boolean(),
        allowDeploy: z.boolean(),
      })
      .partial(),
    reviewLoop: z
      .object({
        enabled: z.boolean(),
        maxIterations: z.number().int().min(0).max(10),
      })
      .partial(),
    scheduler: z
      .object({
        enabled: z.boolean(),
        intervalMinutes: z.number().int().min(1).max(10_080),
        detectors: z.array(z.string()),
        autoExecute: z.boolean(),
        autonomy: autonomySchema,
      })
      .partial(),
    sandbox: z
      .object({
        defaultDriver: z.enum(['local', 'container']),
        containerRuntime: z.enum(['auto', 'podman', 'docker']),
        networkInContainer: z.boolean(),
        commandTimeoutSeconds: z.number().int().min(10).max(3600),
      })
      .partial(),
    llm: z
      .object({
        temperature: z.number().min(0).max(2),
        maxTokens: z.number().int().min(256).max(200_000),
        requestTimeoutMs: z.number().int().min(1000).max(600_000),
      })
      .partial(),
    skills: z
      .object({
        allowExternal: z.boolean(),
        compatibilityRange: z.string().max(100),
      })
      .partial(),
  })
  .partial();
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;

export const importSkillSchema = z.object({
  content: z.string().min(20).max(200_000),
  files: z
    .array(z.object({ path: z.string().max(300), content: z.string().max(200_000) }))
    .max(50)
    .optional(),
});

export const proactiveScanSchema = z.object({
  repositoryId: z.string().min(1).optional(),
  detectors: z.array(z.string()).optional(),
  autoExecute: z.boolean().optional(),
});

export const reviewLoopSchema = z.object({
  maxIterations: z.number().int().min(1).max(10).optional(),
});

export const testToolSchema = z.object({
  command: z.string().min(1).max(500).optional(),
  timeoutSeconds: z.number().int().min(5).max(3600).optional(),
});

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.string().optional(),
  type: z.string().optional(),
  repositoryId: z.string().optional(),
});

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}

export class ShipyardError extends Error {
  constructor(
    message: string,
    readonly code = 'internal_error',
    readonly statusCode = 500,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ShipyardError';
  }
}

export function errorBody(error: unknown): ApiError {
  if (error instanceof ShipyardError) {
    return { error: { code: error.code, message: error.message, details: error.details } };
  }
  const message = error instanceof Error ? error.message : 'Unknown error';
  return { error: { code: 'internal_error', message } };
}
