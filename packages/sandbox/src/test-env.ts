import fs from 'node:fs';
import path from 'node:path';
import { parseTestCounts } from '@shipyard/shared';

export interface TestCounts {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
}
import { commandSummary, writeCommandLog, type RunCommandResult, type SandboxDriver } from './drivers.js';

export interface TestCommand {
  command: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

export interface TestPlan {
  install?: TestCommand | null;
  test?: TestCommand | null;
  lint?: TestCommand | null;
  typecheck?: TestCommand | null;
  build?: TestCommand | null;
}

export type SuiteStatus = 'passed' | 'failed' | 'environment_error' | 'blocked' | 'skipped';

export interface SuiteResult {
  name: keyof TestPlan;
  status: SuiteStatus;
  command: string | null;
  exitCode: number | null;
  durationMs: number;
  output: string;
  counts: TestCounts;
  artifacts: { stdoutPath: string; stderrPath: string } | null;
  reason?: string;
}

export interface TestRunReport {
  status: SuiteStatus;
  suites: SuiteResult[];
  counts: TestCounts;
  failureSummary: string;
}

const ENVIRONMENT_SIGNALS = [
  /ENOENT/,
  /EACCES/,
  /ECONNREFUSED/,
  /EAI_AGAIN/,
  /ETIMEDOUT/,
  /Could not resolve host/i,
  /network (?:is )?unreachable/i,
  /command not found/i,
  /Cannot find module ['"]?(?:jest|vitest|mocha|pytest|tsc)/,
  /No such file or directory/i,
  /npm ERR! code (?:E404|EAI_AGAIN|ECONNREFUSED|ENOTFOUND)/,
  /error: failed to (?:download|fetch)/i,
  /docker: (?:Error|Cannot connect)/i,
];

/**
 * Runs install/test/lint/typecheck/build in order, captures evidence, and
 * separates real test failures from environment problems. A failed install
 * prevents later suites from producing misleading results.
 */
export class TestRunner {
  constructor(
    private readonly sandbox: SandboxDriver,
    private readonly workspaceRoot: string,
    private readonly artifactsDir: string,
  ) {}

  async run(plan: TestPlan, options: { signal?: AbortSignal; names?: (keyof TestPlan)[] } = {}): Promise<TestRunReport> {
    fs.mkdirSync(this.artifactsDir, { recursive: true });
    const names = options.names ?? (['install', 'test', 'lint', 'typecheck', 'build'] as (keyof TestPlan)[]);
    const suites: SuiteResult[] = [];
    let installFailed = false;

    for (const name of names) {
      const config = plan[name];
      if (!config) {
        suites.push(skipped(name, 'not configured'));
        continue;
      }
      if (installFailed && name !== 'install') {
        suites.push(skipped(name, 'skipped because dependency installation failed'));
        continue;
      }
      const result = await this.sandbox.run(config.command, {
        cwd: this.workspaceRoot,
        timeoutMs: config.timeoutMs ?? (name === 'install' ? 1_200_000 : 900_000),
        env: config.env,
        signal: options.signal,
      });
      const status = classify(result);
      const artifacts = writeCommandLog(this.artifactsDir, `${String(name)}-${Date.now()}`, result);
      const suite: SuiteResult = {
        name,
        status,
        command: config.command,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        output: commandSummary(result, 80),
        counts: parseCounts(result.stdout, result.stderr),
        artifacts,
        reason: result.blocked ? result.blockReason ?? undefined : result.timedOut ? result.blockReason ?? 'timed out' : undefined,
      };
      suites.push(suite);
      if (name === 'install' && (status === 'failed' || status === 'environment_error')) installFailed = true;
    }

    const status = overallStatus(suites);
    return {
      status,
      suites,
      counts: sumCounts(suites.map((suite) => suite.counts)),
      failureSummary: buildFailureSummary(suites),
    };
  }
}

export function classify(result: RunCommandResult): SuiteStatus {
  if (result.blocked) return 'blocked';
  if (result.timedOut) return 'environment_error';
  if (result.exitCode === 0) return 'passed';
  const text = `${result.stdout}\n${result.stderr}`;
  if (result.exitCode === 126 || result.exitCode === 127) return 'environment_error';
  if (ENVIRONMENT_SIGNALS.some((pattern) => pattern.test(text))) return 'environment_error';
  return 'failed';
}

function parseCounts(stdout: string, stderr: string): TestCounts {
  const parsed = parseTestCounts(`${stdout}\n${stderr}`);
  return { total: parsed.total, passed: parsed.passed, failed: parsed.failed, skipped: 0 };
}

function overallStatus(suites: SuiteResult[]): SuiteStatus {
  if (suites.some((suite) => suite.status === 'failed')) return 'failed';
  if (suites.some((suite) => suite.status === 'blocked')) return 'blocked';
  if (suites.some((suite) => suite.status === 'environment_error')) return 'environment_error';
  if (suites.some((suite) => suite.status === 'passed')) return 'passed';
  return 'skipped';
}

function sumCounts(counts: TestCounts[]): TestCounts {
  return counts.reduce<TestCounts>(
    (total, item) => ({
      total: total.total + item.total,
      passed: total.passed + item.passed,
      failed: total.failed + item.failed,
      skipped: total.skipped + item.skipped,
    }),
    { total: 0, passed: 0, failed: 0, skipped: 0 },
  );
}

function buildFailureSummary(suites: SuiteResult[]): string {
  const failed = suites.filter((suite) => suite.status === 'failed' || suite.status === 'environment_error' || suite.status === 'blocked');
  if (failed.length === 0) return '';
  return failed
    .map((suite) => {
      const countText = suite.counts.failed > 0 ? ` (${suite.counts.failed} failing test${suite.counts.failed === 1 ? '' : 's'})` : '';
      return `${String(suite.name)} ${suite.status}${countText}: ${suite.output.split('\n').slice(-12).join('\n')}`;
    })
    .join('\n\n');
}

function skipped(name: keyof TestPlan, reason: string): SuiteResult {
  return {
    name,
    status: 'skipped',
    command: null,
    exitCode: null,
    durationMs: 0,
    output: '',
    counts: { total: 0, passed: 0, failed: 0, skipped: 0 },
    artifacts: null,
    reason,
  };
}

/** Store a human-readable report next to the raw stdout/stderr logs. */
export function writeTestReport(artifactsDir: string, report: TestRunReport): string {
  fs.mkdirSync(artifactsDir, { recursive: true });
  const file = path.join(artifactsDir, 'test-report.json');
  fs.writeFileSync(file, JSON.stringify(report, null, 2));
  return file;
}
