/**
 * Core domain model shared by every Shipyard package.
 * Everything persisted is JSON-serialisable so the store can evolve independently.
 */

export const TASK_TYPES = [
  'bug_fix',
  'feature',
  'enhancement',
  'refactor',
  'tech_debt',
  'test',
  'ci_failure',
  'dependency',
  'security',
  'documentation',
  'performance',
  'cross_repo',
  'release',
  'unknown',
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export const TASK_STATUSES = [
  'queued',
  'running',
  'awaiting_approval',
  'blocked',
  'completed',
  'failed',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PHASES = [
  'queued',
  'classifying',
  'exploring',
  'requirements',
  'planning',
  'implementing',
  'testing',
  'reviewing',
  'resolving',
  'validating',
  'delivering',
  'review_loop',
  'done',
] as const;
export type TaskPhase = (typeof TASK_PHASES)[number];

export const AGENT_ROLES = [
  'product',
  'architect',
  'developer',
  'qe',
  'reviewer',
  'ci',
  'documentation',
  'release',
] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export type AutonomyLevel = 'assisted' | 'supervised' | 'autonomous';
export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type SandboxDriverKind = 'local' | 'container';
export type GitHostKind = 'github' | 'gitlab' | 'local';

export interface TaskMetrics {
  stepsTotal: number;
  stepsCompleted: number;
  agentRuns: number;
  toolCalls: number;
  commands: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  testsRun: number;
  testsPassed: number;
  testsFailed: number;
}

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  type: TaskType;
  typeConfidence: number;
  status: TaskStatus;
  phase: TaskPhase;
  repositoryId: string | null;
  providerId: string;
  model: string;
  autonomy: AutonomyLevel;
  baseBranch: string;
  branch: string | null;
  workspacePath: string | null;
  plan: ExecutionPlan | null;
  acceptanceCriteria: string[];
  skillNames: string[];
  findings: ReviewFinding[];
  summary: string | null;
  error: string | null;
  pr: PullRequestInfo | null;
  reviewIterations: number;
  maxReviewIterations: number;
  autoPush: boolean;
  autoCreatePr: boolean;
  metrics: TaskMetrics;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PlanStep {
  id: string;
  index: number;
  title: string;
  description: string;
  agentRole: AgentRole;
  skills: string[];
  dependsOn: string[];
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  attempts: number;
  maxAttempts: number;
  output: string | null;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ExecutionPlan {
  id: string;
  objective: string;
  taskType: TaskType;
  summary: string;
  steps: PlanStep[];
  risks: string[];
  validation: {
    commands: string[];
    criteria: string[];
  };
  approvedAt: string | null;
  approvedBy: string | null;
  createdAt: string;
}

export interface AgentDefinition {
  role: AgentRole;
  id: string;
  name: string;
  description: string;
  skills: string[];
  systemPrompt: string;
  allowedTools: string[];
  maxTurns: number;
  temperature: number;
}

export interface AgentRunRecord {
  id: string;
  taskId: string;
  stepId: string | null;
  role: AgentRole;
  providerId: string;
  model: string;
  status: 'running' | 'completed' | 'failed';
  inputSummary: string;
  output: string | null;
  iterations: number;
  toolCallCount: number;
  inputTokens: number;
  outputTokens: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface ToolInvocationRecord {
  id: string;
  taskId: string;
  agentRunId: string | null;
  tool: string;
  args: Record<string, unknown>;
  resultSummary: string;
  isError: boolean;
  durationMs: number;
  createdAt: string;
}

export interface CommandRecord {
  id: string;
  taskId: string;
  command: string;
  cwd: string;
  exitCode: number | null;
  durationMs: number;
  stdoutTail: string;
  stderrTail: string;
  blocked: boolean;
  blockReason: string | null;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  ts: string;
  actor: 'user' | 'agent' | 'system';
  action: string;
  taskId: string | null;
  repositoryId: string | null;
  severity: 'info' | 'warning' | 'critical';
  detail: string;
  metadata: Record<string, unknown>;
}

export interface ReviewFinding {
  id: string;
  severity: Severity;
  category: string;
  title: string;
  detail: string;
  file: string | null;
  line: number | null;
  suggestion: string | null;
  status: 'open' | 'fixed' | 'dismissed';
  source: 'reviewer' | 'human' | 'ci' | 'qe' | 'security';
  createdAt: string;
}

export interface PullRequestInfo {
  provider: GitHostKind;
  number: number;
  url: string;
  title: string;
  branch: string;
  base: string;
  state: 'open' | 'closed' | 'merged';
  createdAt: string;
  draft?: boolean;
}

export interface ReviewComment {
  id: string;
  author: string;
  body: string;
  path: string | null;
  line: number | null;
  createdAt: string;
  inReplyToId: string | null;
  resolved: boolean;
  actionable?: boolean;
}

export interface CiCheck {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
  details: string | null;
}

export interface CiStatus {
  state: 'success' | 'failure' | 'pending' | 'unknown';
  checks: CiCheck[];
}

export interface RepositoryConfig {
  instructions: string;
  installCommand: string | null;
  buildCommand: string | null;
  testCommand: string | null;
  lintCommand: string | null;
  typecheckCommand: string | null;
  securityCommand: string | null;
  containerImage: string | null;
  sandbox: SandboxDriverKind | 'auto';
  autoPush: boolean;
  autoCreatePr: boolean;
  env: Record<string, string>;
  testTimeoutSeconds: number;
}

export interface RepositoryRecord {
  id: string;
  provider: GitHostKind;
  fullName: string;
  url: string;
  defaultBranch: string;
  cloneUrl: string | null;
  localPath: string | null;
  description: string;
  private: boolean;
  config: RepositoryConfig;
  profile: RepoProfile | null;
  createdAt: string;
  updatedAt: string;
  lastAnalyzedAt: string | null;
}

export interface DetectedCommand {
  command: string;
  source: string;
  confidence: number;
}

export interface RepoProfile {
  root: string;
  repoName: string;
  fileCount: number;
  sizeBytes: number;
  languages: { name: string; files: number; bytes: number; pct: number }[];
  frameworks: string[];
  packageManagers: string[];
  buildSystems: string[];
  testFrameworks: string[];
  manifests: string[];
  ciProviders: string[];
  ciFiles: string[];
  sourceDirs: string[];
  testDirs: string[];
  docs: string[];
  contributionGuidelines: string[];
  commands: {
    install: DetectedCommand | null;
    build: DetectedCommand | null;
    test: DetectedCommand | null;
    lint: DetectedCommand | null;
    typecheck: DetectedCommand | null;
    security: DetectedCommand | null;
  };
  conventions: {
    branchPrefixes: string[];
    commitStyles: string[];
    formatters: string[];
    linters: string[];
    naming: string[];
    notes: string[];
  };
  git: {
    branch: string;
    commitCount: number;
    recentCommits: { sha: string; subject: string; author: string; date: string }[];
    topAuthors: { name: string; commits: number }[];
    relatedBranches: string[];
  };
  patterns: string[];
  riskAreas: string[];
  architectureSummary: string;
  analyzedAt: string;
}

export interface SkillCompatibility {
  shipyard: string;
  agents: string[];
}

export interface SkillInfo {
  name: string;
  description: string;
  version: string;
  category: string;
  tags: string[];
  license: string;
  compatibility: SkillCompatibility;
  inputs: string[];
  outputs: string[];
  prerequisites: string[];
  allowedTools: string[];
  dependencies: string[];
  files: string[];
  dir: string;
  enabled: boolean;
  source: 'builtin' | 'external';
  checksum: string;
  body: string;
}

export interface SkillCatalogEntry {
  name: string;
  description: string;
  version: string;
  category: string;
  tags: string[];
  license: string;
  compatibility: SkillCompatibility;
  inputs: string[];
  outputs: string[];
  prerequisites: string[];
  allowedTools: string[];
  dependencies: string[];
  path: string;
  checksum: string;
}

export interface ProactiveProposal {
  id: string;
  repositoryId: string;
  detector: string;
  title: string;
  description: string;
  taskType: TaskType;
  priority: Severity;
  evidence: string;
  status: 'proposed' | 'accepted' | 'dismissed' | 'executed';
  taskId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderConfigRecord {
  id: string;
  kind: 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'openai-compatible' | 'replay';
  label: string;
  baseUrl: string | null;
  defaultModel: string;
  apiKeySecret: string | null;
  enabled: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SchedulerSettings {
  enabled: boolean;
  intervalMinutes: number;
  detectors: string[];
  autoExecute: boolean;
  autonomy: AutonomyLevel;
}

export interface SettingsRecord {
  defaultProviderId: string;
  defaultModel: string;
  defaults: {
    autonomy: AutonomyLevel;
    autoPush: boolean;
    autoCreatePr: boolean;
    maxReviewIterations: number;
  };
  autonomy: {
    requirePlanApproval: boolean;
    allowPush: boolean;
    allowMerge: boolean;
    allowDeploy: boolean;
  };
  reviewLoop: {
    enabled: boolean;
    maxIterations: number;
  };
  scheduler: SchedulerSettings;
  sandbox: {
    defaultDriver: SandboxDriverKind;
    containerRuntime: 'auto' | 'podman' | 'docker';
    networkInContainer: boolean;
    commandTimeoutSeconds: number;
  };
  llm: {
    temperature: number;
    maxTokens: number;
    requestTimeoutMs: number;
  };
  skills: {
    allowExternal: boolean;
    compatibilityRange: string;
  };
  updatedAt: string;
}

export interface DeploymentInfo {
  version: string;
  dataDir: string;
  startedAt: string;
  sandboxDrivers: { local: boolean; container: boolean; runtime: string | null };
  features: Record<string, boolean>;
}

// ---------------------------------------------------------------------------
// LLM abstraction
// ---------------------------------------------------------------------------

export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  rawArguments?: string;
}

export interface LlmMessage {
  role: LlmRole;
  content: string;
  toolCalls?: LlmToolCall[];
  toolCallId?: string;
  name?: string;
}

export interface JsonSchema {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export type JsonSchemaProperty =
  | { type: 'string'; description?: string; enum?: string[] }
  | { type: 'number'; description?: string }
  | { type: 'integer'; description?: string }
  | { type: 'boolean'; description?: string }
  | { type: 'array'; description?: string; items?: JsonSchemaProperty }
  | { type: 'object'; description?: string; properties?: Record<string, JsonSchemaProperty> };

export interface LlmTool {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export type LlmStopReason = 'stop' | 'tool_calls' | 'length' | 'error';

export interface LlmRequest {
  model: string;
  system?: string;
  messages: LlmMessage[];
  tools?: LlmTool[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface LlmResponse {
  providerId: string;
  model: string;
  content: string;
  toolCalls: LlmToolCall[];
  usage: LlmUsage;
  stopReason: LlmStopReason;
  raw?: unknown;
}

export interface LlmProvider {
  id: string;
  label: string;
  kind: ProviderConfigRecord['kind'];
  supportsTools: boolean;
  chat(request: LlmRequest): Promise<LlmResponse>;
  listModels(): Promise<string[]>;
  healthCheck(): Promise<{ ok: boolean; detail: string }>;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

export interface ToolResult {
  content: string;
  isError?: boolean;
  data?: unknown;
  artifacts?: { name: string; path: string; kind: string; sizeBytes?: number }[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
  /** Tool may mutate the workspace or external systems. */
  mutating?: boolean;
  /** Requires explicit human approval even in autonomous mode. */
  sensitive?: boolean;
  handler?: (args: Record<string, unknown>, ctx: unknown) => Promise<ToolResult>;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export type ShipyardEventType =
  | 'task.created'
  | 'task.status'
  | 'task.phase'
  | 'task.completed'
  | 'task.failed'
  | 'task.cancelled'
  | 'task.log'
  | 'plan.created'
  | 'plan.approved'
  | 'plan.rejected'
  | 'skills.discovered'
  | 'repo.profiled'
  | 'step.started'
  | 'step.finished'
  | 'step.failed'
  | 'agent.started'
  | 'agent.message'
  | 'agent.finished'
  | 'agent.failed'
  | 'tool.invoked'
  | 'tool.result'
  | 'command.started'
  | 'command.finished'
  | 'artifact.created'
  | 'review.finding'
  | 'review.iteration'
  | 'review.comment'
  | 'validation.result'
  | 'pr.created'
  | 'pr.updated'
  | 'audit'
  | 'proactive.proposal'
  | 'skill.enabled'
  | 'skill.disabled'
  | 'skill.imported'
  | 'notification';

export interface ShipyardEvent {
  id: string;
  seq: number;
  type: ShipyardEventType;
  ts: string;
  taskId: string | null;
  repositoryId: string | null;
  level: 'debug' | 'info' | 'warning' | 'error';
  message: string;
  data: Record<string, unknown>;
}
