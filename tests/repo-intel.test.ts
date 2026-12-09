import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalGit } from '../packages/git/src/index.js';
import { analyzeRepository, profileTestPlan, renderRepoProfile, scanSecurity } from '../packages/repo-intel/src/index.js';

const temps: string[] = [];

function tmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function fixture(): Promise<string> {
  const root = tmp('shipyard-repo-');
  const write = (relative: string, content: string) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  write(
    'package.json',
    JSON.stringify({
      name: 'widgets',
      type: 'module',
      scripts: { build: 'tsc', test: 'vitest run', lint: 'eslint .', typecheck: 'tsc --noEmit' },
      dependencies: { react: '^19.0.0' },
      devDependencies: { vitest: '^2.0.0', typescript: '^5.0.0', eslint: '^9.0.0' },
    }),
  );
  write('package-lock.json', '{}');
  write('tsconfig.json', '{}');
  write('README.md', '# Widgets\n');
  write('CONTRIBUTING.md', 'Please write tests.\n');
  write('.prettierrc', '{}');
  write('.eslintrc.json', '{}');
  write('.github/workflows/ci.yml', 'name: CI\n');
  write('.github/CODEOWNERS', '* @acme/core\n');
  write('src/index.ts', 'export function sum(a: number, b: number) { return a + b; }\n');
  write('src/auth/login.ts', 'export function login(user: string) { return user; }\n');
  write('tests/index.test.ts', "import { sum } from '../src/index.js';\n");
  write('.env', 'API_KEY=super-secret-value\n');
  write('src/unsafe.ts', 'const code = "eval";\neval(code);\nconst aws = "AKIAIOSFODNN7EXAMPLE";\nconst key = "-----BEGIN RSA PRIVATE KEY-----";\nfetch("http://api.example.com/data");\n');

  const git = await LocalGit.init(root);
  await git.commitAll('feat: add widget code');
  write('src/auth/login.ts', 'export function login(user: string) { return user.trim(); }\n');
  await git.commitAll('fix(auth): trim user input');
  return root;
}

describe('analyzeRepository', () => {
  it('detects languages, frameworks, commands, CI and conventions', async () => {
    const root = await fixture();
    const git = new LocalGit(root);
    const profile = await analyzeRepository(root, { git, repoName: 'acme/widgets' });
    expect(profile.repoName).toBe('acme/widgets');
    expect(profile.languages[0].name).toBe('TypeScript');
    expect(profile.frameworks).toContain('React');
    expect(profile.packageManagers).toContain('npm');
    expect(profile.testFrameworks).toContain('vitest');
    expect(profile.commands.test?.command).toBe('npm run test');
    expect(profile.commands.install?.command).toBe('npm ci');
    expect(profile.commands.typecheck?.command).toBe('npm run typecheck');
    expect(profile.ciProviders).toContain('github-actions');
    expect(profile.sourceDirs).toContain('src');
    expect(profile.testDirs).toContain('tests');
    expect(profile.docs).toContain('README.md');
    expect(profile.contributionGuidelines).toContain('CONTRIBUTING.md');
    expect(profile.riskAreas.some((risk) => /authentication/.test(risk))).toBe(true);
    expect(profile.git.recentCommits[0].subject).toBe('fix(auth): trim user input');
    expect(profile.conventions.commitStyles).toContain('conventional commits');
    expect(profile.conventions.formatters).toContain('prettier');
    expect(profile.conventions.linters).toContain('eslint');
    const rendered = renderRepoProfile(profile);
    expect(rendered).toContain('## Commands');
    expect(rendered).toContain('npm run test');

    const plan = profileTestPlan(profile, {}, 60);
    expect(plan.test?.command).toBe('npm run test');
    expect(plan.test?.timeoutMs).toBe(60_000);
    expect(profileTestPlan(profile, { test: 'npm run test:unit' }).test?.command).toBe('npm run test:unit');
    expect(profileTestPlan(profile, { test: null }).test).toBeNull();
  });

  it('handles an empty directory without throwing', async () => {
    const root = tmp('shipyard-empty-repo-');
    const profile = await analyzeRepository(root);
    expect(profile.fileCount).toBe(0);
    expect(profile.commands.test).toBeNull();
    expect(profile.riskAreas).toContain('no test directories were detected');
  });
});

describe('scanSecurity', () => {
  it('finds secrets and dangerous APIs with file and line evidence', async () => {
    const root = await fixture();
    const result = await scanSecurity(root);
    const rules = result.findings.map((finding) => finding.rule);
    expect(rules).toContain('private-key');
    expect(rules).toContain('aws-access-key');
    expect(rules).toContain('env-secret');
    expect(rules).toContain('dynamic-code-eval');
    expect(result.findings.find((finding) => finding.rule === 'aws-access-key')?.path).toBe('src/unsafe.ts');
    expect(result.counts.critical).toBeGreaterThan(0);
    expect(result.riskScore).toBeGreaterThan(0);
  });

  it('does not flag placeholders in example env files', async () => {
    const root = tmp('shipyard-safe-repo-');
    fs.writeFileSync(path.join(root, '.env.example'), 'API_KEY=your_api_key_here\n');
    fs.writeFileSync(path.join(root, 'src.ts'), 'const value = process.env.API_KEY;\n');
    const result = await scanSecurity(root);
    expect(result.findings.filter((finding) => finding.rule === 'env-secret')).toHaveLength(0);
  });
});
