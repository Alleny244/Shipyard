export * from './types.js';
export * from './util.js';
export * from './events.js';
export * from './redact.js';
export * from './logger.js';
export * from './schemas.js';

export const SHIPYARD_VERSION = '0.1.0';

/** Skills that make up each agent's default toolkit (mirrors agents package). */
export const AGENT_SKILL_DEFAULTS: Record<string, string[]> = {
  product: ['issue-analysis', 'requirements-analysis'],
  architect: ['repository-exploration', 'implementation-planning', 'cross-repository-development'],
  developer: ['feature-development', 'bug-fixing', 'code-refactoring', 'dependency-management', 'documentation-development'],
  qe: ['test-strategy', 'test-development', 'test-execution', 'environment-provisioning', 'failure-investigation', 'regression-analysis', 'quality-assessment'],
  reviewer: ['code-review', 'security-review', 'regression-analysis', 'quality-assessment'],
  ci: ['ci-investigation', 'failure-investigation'],
  documentation: ['documentation-development'],
  release: ['release-preparation', 'documentation-development'],
};

/** Skills suggested by task type; the registry ranks further by keywords. */
export const TASK_TYPE_SKILLS: Record<string, string[]> = {
  bug_fix: ['issue-analysis', 'repository-exploration', 'bug-fixing', 'test-strategy', 'test-development', 'test-execution', 'regression-analysis', 'code-review'],
  feature: ['issue-analysis', 'requirements-analysis', 'repository-exploration', 'implementation-planning', 'feature-development', 'test-development', 'test-execution', 'code-review'],
  enhancement: ['issue-analysis', 'requirements-analysis', 'repository-exploration', 'implementation-planning', 'feature-development', 'test-development', 'quality-assessment', 'code-review'],
  refactor: ['issue-analysis', 'repository-exploration', 'implementation-planning', 'code-refactoring', 'test-development', 'regression-analysis', 'quality-assessment', 'code-review'],
  tech_debt: ['repository-exploration', 'code-refactoring', 'test-development', 'quality-assessment', 'code-review'],
  test: ['test-strategy', 'test-development', 'test-execution', 'quality-assessment'],
  ci_failure: ['ci-investigation', 'failure-investigation', 'test-execution', 'bug-fixing'],
  dependency: ['dependency-management', 'repository-exploration', 'test-strategy', 'test-execution', 'regression-analysis', 'release-preparation'],
  security: ['security-review', 'issue-analysis', 'bug-fixing', 'test-development', 'code-review'],
  documentation: ['documentation-development', 'repository-exploration', 'requirements-analysis'],
  performance: ['issue-analysis', 'repository-exploration', 'test-strategy', 'test-execution', 'quality-assessment', 'code-review'],
  cross_repo: ['cross-repository-development', 'repository-exploration', 'requirements-analysis', 'implementation-planning', 'pr-management'],
  release: ['release-preparation', 'test-execution', 'quality-assessment', 'documentation-development', 'pr-management'],
  unknown: ['issue-analysis', 'repository-exploration', 'implementation-planning'],
};
