import type { RepositoryRecord } from '@shipyard/shared';
import { GitHubHost } from './github.js';
import { GitLabHost } from './gitlab.js';
import type { GitHost } from './types.js';
import { GitHostError } from './types.js';
import { withToken } from './local.js';

export interface GitHostOptions {
  provider: RepositoryRecord['provider'];
  fullName: string;
  token?: string | null;
  baseUrl?: string | null;
  timeoutMs?: number;
}

/** Create a host adapter from explicit options (used by tests and the API). */
export function createGitHost(options: GitHostOptions): GitHost {
  if (options.provider === 'github') {
    return new GitHubHost({ fullName: options.fullName, token: options.token ?? null, baseUrl: options.baseUrl ?? undefined, timeoutMs: options.timeoutMs });
  }
  if (options.provider === 'gitlab') {
    return new GitLabHost({ fullName: options.fullName, token: options.token ?? null, baseUrl: options.baseUrl ?? undefined, timeoutMs: options.timeoutMs });
  }
  throw new GitHostError('local', 'local repositories have no API host; use the local git driver');
}

export function envTokenFor(provider: RepositoryRecord['provider']): string | null {
  if (provider === 'github') return process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? null;
  if (provider === 'gitlab') return process.env.GITLAB_TOKEN ?? process.env.GL_TOKEN ?? null;
  return null;
}

export function envBaseUrlFor(provider: RepositoryRecord['provider']): string | null {
  if (provider === 'github') return process.env.GITHUB_API_URL ?? null;
  if (provider === 'gitlab') return process.env.GITLAB_API_URL ?? null;
  return null;
}

export function createGitHostForRepository(repository: RepositoryRecord, overrides: Partial<GitHostOptions> = {}): GitHost {
  const provider = overrides.provider ?? repository.provider;
  return createGitHost({
    provider,
    fullName: repository.fullName,
    token: overrides.token ?? envTokenFor(provider),
    baseUrl: overrides.baseUrl ?? (repository.config.env.GIT_HOST_API_URL || envBaseUrlFor(provider)),
    timeoutMs: overrides.timeoutMs,
  });
}

/**
 * Resolve the URL to push to without persisting credentials. Local paths are
 * pushed directly; HTTPS remotes receive the token only for that command.
 */
export function resolvePushTarget(repository: RepositoryRecord): { url: string; token: string | null } {
  const url = repository.cloneUrl ?? repository.url ?? repository.localPath ?? '';
  if (!url) throw new GitHostError(repository.provider, `repository ${repository.fullName} has no remote URL`);
  if (/^https?:\/\//i.test(url) && repository.provider !== 'local') {
    const token = repository.config.env.GIT_TOKEN || envTokenFor(repository.provider);
    return { url: token ? withToken(url, token) : url, token };
  }
  return { url, token: null };
}

export function isLocalRemote(url: string): boolean {
  return url.startsWith('/') || url.startsWith('.') || url.startsWith('file://');
}
