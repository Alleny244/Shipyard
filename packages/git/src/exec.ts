import { execFile } from 'node:child_process';
import type { GitExecResult } from './types.js';

export interface ExecOptions {
  cwd: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  maxBuffer?: number;
}

/**
 * Run a binary without a shell (arguments are passed as an array, so untrusted
 * values cannot inject commands). Non-zero exits are returned, not thrown, so
 * callers can decide whether a failure is expected (e.g. `git diff --quiet`).
 */
export function execFileResult(file: string, args: string[], options: ExecOptions): Promise<GitExecResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeoutMs ?? 120_000,
        maxBuffer: options.maxBuffer ?? 10 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo', ...(options.env ?? {}) },
      },
      (error, stdout, stderr) => {
        const code = error && typeof (error as { code?: unknown }).code === 'number' ? ((error as { code: number }).code) : error ? 1 : 0;
        resolve({
          code,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? '') + (error && code !== 0 && !stderr ? String(error.message) : ''),
          durationMs: Date.now() - started,
        });
      },
    );
  });
}

/** Redact credentials that may appear in clone/push URLs inside git output. */
export function redactGitOutput(text: string, secrets: string[] = []): string {
  let output = text;
  for (const secret of secrets) {
    if (secret.length >= 6) output = output.split(secret).join('***');
  }
  return output
    .replace(/(https?:\/\/)[^/@\s]+@/g, '$1***@')
    .replace(/(x-access-token|oauth2|gitlab-ci-token):[^@\s]+/g, '$1:***');
}
