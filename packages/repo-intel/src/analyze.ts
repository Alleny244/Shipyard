import fs from 'node:fs';
import path from 'node:path';
import type { DetectedCommand, RepoProfile } from '@shipyard/shared';
import type { LocalGit } from '@shipyard/git';

export const IGNORED_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'bower_components',
  'dist',
  'build',
  'out',
  'target',
  'vendor',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.idea',
  '.vscode',
  '.gradle',
  '.terraform',
  '.serverless',
  'Pods',
  'DerivedData',
]);

const LANGUAGE_BY_EXT: Record<string, string> = {
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.py': 'Python',
  '.go': 'Go',
  '.rs': 'Rust',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.kts': 'Kotlin',
  '.scala': 'Scala',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.cs': 'C#',
  '.fs': 'F#',
  '.c': 'C',
  '.h': 'C/C++',
  '.cc': 'C++',
  '.cpp': 'C++',
  '.hpp': 'C++',
  '.swift': 'Swift',
  '.m': 'Objective-C',
  '.dart': 'Dart',
  '.ex': 'Elixir',
  '.exs': 'Elixir',
  '.erl': 'Erlang',
  '.hs': 'Haskell',
  '.lua': 'Lua',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.ps1': 'PowerShell',
  '.sql': 'SQL',
  '.vue': 'Vue',
  '.svelte': 'Svelte',
  '.html': 'HTML',
  '.css': 'CSS',
  '.scss': 'SCSS',
  '.sass': 'Sass',
  '.less': 'Less',
  '.md': 'Markdown',
  '.mdx': 'Markdown',
  '.json': 'JSON',
  '.yaml': 'YAML',
  '.yml': 'YAML',
  '.toml': 'TOML',
  '.tf': 'HCL',
  '.proto': 'Protocol Buffers',
};

const MANIFEST_NAMES = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'package-lock.json',
  'bun.lockb',
  'pyproject.toml',
  'requirements.txt',
  'Pipfile',
  'poetry.lock',
  'setup.py',
  'setup.cfg',
  'go.mod',
  'go.sum',
  'Cargo.toml',
  'Cargo.lock',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'settings.gradle',
  'Gemfile',
  'Gemfile.lock',
  'composer.json',
  'mix.exs',
  'pubspec.yaml',
  'Makefile',
  'CMakeLists.txt',
  'Dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
]);

const TEST_DIR_NAMES = new Set(['test', 'tests', '__tests__', 'spec', 'specs', 'e2e', 'integration-tests', 'testdata', 'fixtures']);
const SOURCE_DIR_NAMES = new Set(['src', 'lib', 'app', 'packages', 'internal', 'cmd', 'pkg', 'source', 'server', 'client', 'api', 'services']);

export interface RepositoryAnalysisOptions {
  git?: LocalGit;
  repoName?: string;
  maxFiles?: number;
  timeoutMs?: number;
}

interface WalkResult {
  files: { relative: string; size: number; ext: string }[];
  dirs: Set<string>;
  topLevel: Set<string>;
  truncated: boolean;
}

/**
 * Filesystem-first repository intelligence. Everything here is deterministic
 * and offline: it never calls a model, so discovery works before any provider
 * is configured. A model may later add narrative on top of this evidence.
 */
export async function analyzeRepository(root: string, options: RepositoryAnalysisOptions = {}): Promise<RepoProfile> {
  const walk = walkRepository(root, options.maxFiles ?? 40_000);
  const languages = detectLanguages(walk.files);
  const manifests = walk.files.map((file) => file.relative).filter((file) => MANIFEST_NAMES.has(path.basename(file)));
  const packageJson = readPackageJson(root);
  const dependencies = { ...(packageJson?.dependencies ?? {}), ...(packageJson?.devDependencies ?? {}), ...(packageJson?.peerDependencies ?? {}) };
  const packageManagers = detectPackageManagers(manifests);
  const buildSystems = detectBuildSystems(manifests);
  const frameworks = detectFrameworks(dependencies, manifests);
  const testFrameworks = detectTestFrameworks(dependencies, walk.files.map((file) => file.relative), manifests);
  const ciFiles = walk.files.map((file) => file.relative).filter((file) => isCiFile(file));
  const ciProviders = detectCiProviders(ciFiles);
  const sourceDirs = topLevelSourceDirs(walk, languages);
  const testDirs = [...walk.topLevel].filter((dir) => TEST_DIR_NAMES.has(dir.toLowerCase()));
  const docs = walk.files
    .map((file) => file.relative)
    .filter((file) => /(?:^|\/)(?:README|CONTRIBUTING|ARCHITECTURE|SECURITY|CHANGELOG|CODE_OF_CONDUCT|AGENTS|CLAUDE)(?:\.[a-z]+)?$/i.test(file))
    .slice(0, 50);
  const contributionGuidelines = [
    ...walk.files.map((file) => file.relative).filter((file) => /^(?:CONTRIBUTING|CODE_OF_CONDUCT|GOVERNANCE)/i.test(file)),
    ...walk.files.map((file) => file.relative).filter((file) => /(?:^|\/)\.github\/(?:CONTRIBUTING|PULL_REQUEST_TEMPLATE|ISSUE_TEMPLATE)/i.test(file)),
    ...walk.files.map((file) => file.relative).filter((file) => /(?:^|\/)\.github\/(?:CODEOWNERS)$/i.test(file)),
  ].slice(0, 20);

  const commands = detectCommands({ root, manifests, packageJson, packageManagers, testFrameworks, files: walk.files.map((file) => file.relative) });
  const conventions = detectConventions({ root, packageJson, dependencies, files: walk.files.map((file) => file.relative) });
  const git = options.git ? await analyzeGit(options.git, conventions) : emptyGit();
  if (git.recentCommits.length > 0) {
    conventions.commitStyles = detectCommitStyles(git.recentCommits.map((commit) => commit.subject));
  }
  const riskAreas = detectRiskAreas(walk.files.map((file) => file.relative), testDirs, ciFiles);
  const patterns = detectPatterns(sourceDirs, testDirs, frameworks, docs, ciProviders, packageManagers);

  const architectureSummary = buildArchitectureSummary({
    languages,
    frameworks,
    packageManagers,
    sourceDirs,
    testDirs,
    entrypoints: detectEntrypoints(root, packageJson, manifests),
    docs,
    ciProviders,
  });

  return {
    root,
    repoName: options.repoName ?? path.basename(root),
    fileCount: walk.files.length,
    sizeBytes: walk.files.reduce((total, file) => total + file.size, 0),
    languages,
    frameworks,
    packageManagers,
    buildSystems,
    testFrameworks,
    manifests,
    ciProviders,
    ciFiles,
    sourceDirs,
    testDirs,
    docs,
    contributionGuidelines,
    commands,
    conventions,
    git,
    patterns,
    riskAreas,
    architectureSummary,
    analyzedAt: new Date().toISOString(),
  };
}

function walkRepository(root: string, maxFiles: number): WalkResult {
  const files: WalkResult['files'] = [];
  const dirs = new Set<string>();
  const topLevel = new Set<string>();
  let truncated = false;

  const visit = (absolute: string, relative: string, depth: number) => {
    if (files.length >= maxFiles) {
      truncated = true;
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absolute, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        // Hidden tooling directories are not source; .github/.circleci/.buildkite hold CI config.
        if (entry.name.startsWith('.') && !['.github', '.circleci', '.buildkite'].includes(entry.name)) continue;
        dirs.add(entry.name);
        if (depth === 0) topLevel.add(entry.name);
        visit(path.join(absolute, entry.name), relative ? `${relative}/${entry.name}` : entry.name, depth + 1);
      } else if (entry.isFile()) {
        const rel = relative ? `${relative}/${entry.name}` : entry.name;
        let size = 0;
        try {
          size = fs.statSync(path.join(absolute, entry.name)).size;
        } catch {
          continue;
        }
        files.push({ relative: rel, size, ext: path.extname(entry.name).toLowerCase() });
      }
    }
  };
  visit(root, '', 0);
  return { files, dirs, topLevel, truncated };
}

function detectLanguages(files: WalkResult['files']): RepoProfile['languages'] {
  const totals = new Map<string, { files: number; bytes: number }>();
  for (const file of files) {
    const language = LANGUAGE_BY_EXT[file.ext];
    if (!language) continue;
    const current = totals.get(language) ?? { files: 0, bytes: 0 };
    current.files += 1;
    current.bytes += file.size;
    totals.set(language, current);
  }
  const totalBytes = [...totals.values()].reduce((sum, item) => sum + item.bytes, 0) || 1;
  return [...totals.entries()]
    .map(([name, item]) => ({ name, files: item.files, bytes: item.bytes, pct: Math.round((item.bytes / totalBytes) * 1000) / 10 }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 12);
}

function readPackageJson(root: string): any | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
}

function detectPackageManagers(manifests: string[]): string[] {
  const lower = manifests.map((manifest) => path.basename(manifest).toLowerCase());
  const managers: string[] = [];
  if (lower.includes('pnpm-lock.yaml')) managers.push('pnpm');
  if (lower.includes('yarn.lock')) managers.push('yarn');
  if (lower.includes('bun.lockb')) managers.push('bun');
  if (lower.includes('package-lock.json') || lower.includes('package.json')) managers.push('npm');
  if (lower.includes('poetry.lock') || lower.includes('pyproject.toml')) managers.push('poetry/pip');
  if (lower.includes('pipfile')) managers.push('pipenv');
  if (lower.includes('go.mod')) managers.push('go modules');
  if (lower.includes('cargo.toml')) managers.push('cargo');
  if (lower.includes('pom.xml')) managers.push('maven');
  if (lower.some((manifest) => manifest.startsWith('build.gradle'))) managers.push('gradle');
  if (lower.includes('gemfile')) managers.push('bundler');
  if (lower.includes('composer.json')) managers.push('composer');
  return [...new Set(managers)];
}

function detectBuildSystems(manifests: string[]): string[] {
  const names = manifests.map((manifest) => path.basename(manifest).toLowerCase());
  const systems: string[] = [];
  if (names.includes('makefile')) systems.push('make');
  if (names.includes('cmakelists.txt')) systems.push('cmake');
  if (names.includes('dockerfile')) systems.push('docker');
  if (names.some((name) => name.startsWith('docker-compose') || name.startsWith('compose.'))) systems.push('docker compose');
  if (names.includes('pom.xml')) systems.push('maven');
  if (names.some((name) => name.startsWith('build.gradle'))) systems.push('gradle');
  if (names.includes('package.json')) systems.push('node');
  return systems;
}

function detectFrameworks(dependencies: Record<string, string>, manifests: string[]): string[] {
  const frameworks: string[] = [];
  const deps = new Set(Object.keys(dependencies).map((name) => name.toLowerCase()));
  const known: [string, string[]][] = [
    ['React', ['react']],
    ['Next.js', ['next']],
    ['Vue', ['vue', 'nuxt']],
    ['Angular', ['@angular/core']],
    ['Svelte', ['svelte', '@sveltejs/kit']],
    ['Express', ['express']],
    ['Fastify', ['fastify']],
    ['NestJS', ['@nestjs/core']],
    ['Koa', ['koa']],
    ['Hono', ['hono']],
    ['Django', ['django']],
    ['Flask', ['flask']],
    ['FastAPI', ['fastapi']],
    ['Rails', ['rails']],
    ['Spring', ['spring-boot', 'spring-webmvc']],
    ['Laravel', ['laravel/framework']],
    ['Gin', ['github.com/gin-gonic/gin']],
    ['Actix', ['actix-web']],
    ['Axum', ['axum']],
    ['React Native', ['react-native']],
    ['Electron', ['electron']],
  ];
  for (const [framework, keys] of known) {
    if (keys.some((key) => deps.has(key))) frameworks.push(framework);
  }
  return [...new Set(frameworks)];
}

function detectTestFrameworks(dependencies: Record<string, string>, files: string[], manifests: string[]): string[] {
  const frameworks: string[] = [];
  const deps = new Set(Object.keys(dependencies).map((name) => name.toLowerCase()));
  if (deps.has('vitest')) frameworks.push('vitest');
  if (deps.has('jest')) frameworks.push('jest');
  if (deps.has('mocha')) frameworks.push('mocha');
  if (deps.has('ava')) frameworks.push('ava');
  if (deps.has('@playwright/test')) frameworks.push('playwright');
  if (deps.has('cypress')) frameworks.push('cypress');
  if (deps.has('@testing-library/react')) frameworks.push('testing-library');
  if (deps.has('pytest') || manifests.some((manifest) => /pyproject|requirements/i.test(manifest))) {
    if (files.some((file) => /(?:^|\/)test_.*\.py$/.test(file)) || files.some((file) => /conftest\.py$/.test(file))) frameworks.push('pytest');
  }
  if (manifests.some((manifest) => manifest.endsWith('go.mod'))) frameworks.push('go test');
  if (manifests.some((manifest) => manifest.endsWith('Cargo.toml'))) frameworks.push('cargo test');
  if (manifests.some((manifest) => manifest.endsWith('Gemfile'))) frameworks.push('rspec');
  if (manifests.some((manifest) => manifest.endsWith('pom.xml'))) frameworks.push('junit');
  return [...new Set(frameworks)];
}

function detectCommands(input: {
  root: string;
  manifests: string[];
  packageJson: any | null;
  packageManagers: string[];
  testFrameworks: string[];
  files: string[];
}): RepoProfile['commands'] {
  const scripts: Record<string, string> = input.packageJson?.scripts ?? {};
  const has = (name: string) => typeof scripts[name] === 'string';
  const pm = input.packageManagers.includes('pnpm') ? 'pnpm' : input.packageManagers.includes('yarn') ? 'yarn' : input.packageManagers.includes('bun') ? 'bun' : 'npm';
  const run = (script: string) => (pm === 'npm' ? `npm run ${script}` : `${pm} run ${script}`);
  const basenames = input.manifests.map((manifest) => path.basename(manifest).toLowerCase());
  const files = input.files;

  let install: DetectedCommand | null = null;
  if (basenames.includes('pnpm-lock.yaml')) install = { command: 'pnpm install --frozen-lockfile', source: 'pnpm-lock.yaml', confidence: 0.95 };
  else if (basenames.includes('yarn.lock')) install = { command: 'yarn install --immutable', source: 'yarn.lock', confidence: 0.9 };
  else if (basenames.includes('bun.lockb')) install = { command: 'bun install --frozen-lockfile', source: 'bun.lockb', confidence: 0.9 };
  else if (basenames.includes('package-lock.json')) install = { command: 'npm ci', source: 'package-lock.json', confidence: 0.95 };
  else if (basenames.includes('package.json')) install = { command: 'npm install', source: 'package.json', confidence: 0.7 };
  else if (basenames.includes('pyproject.toml') || basenames.includes('poetry.lock')) install = { command: 'pip install -e .', source: 'pyproject.toml', confidence: 0.7 };
  else if (basenames.includes('requirements.txt')) install = { command: 'pip install -r requirements.txt', source: 'requirements.txt', confidence: 0.85 };
  else if (basenames.includes('go.mod')) install = { command: 'go mod download', source: 'go.mod', confidence: 0.9 };
  else if (basenames.includes('cargo.toml')) install = { command: 'cargo fetch', source: 'Cargo.toml', confidence: 0.9 };
  else if (basenames.includes('gemfile')) install = { command: 'bundle install', source: 'Gemfile', confidence: 0.85 };

  let test: DetectedCommand | null = null;
  if (has('test')) test = { command: run('test'), source: 'package.json scripts.test', confidence: 0.98 };
  else if (basenames.includes('go.mod')) test = { command: 'go test ./...', source: 'go.mod', confidence: 0.9 };
  else if (basenames.includes('cargo.toml')) test = { command: 'cargo test --all', source: 'Cargo.toml', confidence: 0.9 };
  else if (basenames.includes('pom.xml')) test = { command: 'mvn -B test', source: 'pom.xml', confidence: 0.85 };
  else if (basenames.some((name) => name.startsWith('build.gradle'))) test = { command: './gradlew test', source: 'build.gradle', confidence: 0.8 };
  else if (input.testFrameworks.includes('pytest')) test = { command: 'pytest -q', source: 'pytest files', confidence: 0.8 };
  else if (basenames.includes('gemfile')) test = { command: 'bundle exec rspec', source: 'Gemfile', confidence: 0.7 };
  else if (basenames.includes('makefile') && files.some((file) => file === 'Makefile')) test = { command: 'make test', source: 'Makefile', confidence: 0.5 };

  const build = has('build')
    ? { command: run('build'), source: 'package.json scripts.build', confidence: 0.95 }
    : basenames.includes('go.mod')
      ? { command: 'go build ./...', source: 'go.mod', confidence: 0.85 }
      : basenames.includes('cargo.toml')
        ? { command: 'cargo build --all', source: 'Cargo.toml', confidence: 0.85 }
        : basenames.includes('pom.xml')
          ? { command: 'mvn -B -DskipTests package', source: 'pom.xml', confidence: 0.8 }
          : null;

  const lint = has('lint')
    ? { command: run('lint'), source: 'package.json scripts.lint', confidence: 0.95 }
    : files.some((file) => /(?:^|\/)\.eslintrc|eslint\.config\./.test(file))
      ? { command: `npx eslint .`, source: 'eslint config', confidence: 0.7 }
      : basenames.includes('pyproject.toml')
        ? { command: 'ruff check .', source: 'pyproject.toml', confidence: 0.55 }
        : files.some((file) => file === '.golangci.yml' || file === '.golangci.yaml')
          ? { command: 'golangci-lint run', source: '.golangci.yml', confidence: 0.8 }
          : basenames.includes('cargo.toml')
            ? { command: 'cargo clippy --all-targets -- -D warnings', source: 'Cargo.toml', confidence: 0.6 }
            : null;

  const typecheck = has('typecheck')
    ? { command: run('typecheck'), source: 'package.json scripts.typecheck', confidence: 0.95 }
    : has('type-check')
      ? { command: run('type-check'), source: 'package.json scripts.type-check', confidence: 0.95 }
      : files.includes('tsconfig.json')
        ? { command: 'npx tsc --noEmit', source: 'tsconfig.json', confidence: 0.7 }
        : null;

  const security = has('security')
    ? { command: run('security'), source: 'package.json scripts.security', confidence: 0.9 }
    : files.some((file) => file.endsWith('Cargo.toml'))
      ? { command: 'cargo audit', source: 'Cargo.toml', confidence: 0.5 }
      : basenames.includes('go.mod')
        ? { command: 'govulncheck ./...', source: 'go.mod', confidence: 0.4 }
        : null;

  return { install, build, test, lint, typecheck, security };
}

function detectConventions(input: { root: string; packageJson: any | null; dependencies: Record<string, string>; files: string[] }): RepoProfile['conventions'] {
  const formatters: string[] = [];
  const linters: string[] = [];
  const deps = new Set(Object.keys(input.dependencies).map((name) => name.toLowerCase()));
  const files = input.files;
  if (files.some((file) => /(?:^|\/)\.prettierrc|prettier\.config\./.test(file))) formatters.push('prettier');
  if (files.includes('biome.json') || files.includes('biome.jsonc')) formatters.push('biome');
  if (files.some((file) => /(?:^|\/)\.editorconfig$/.test(file))) formatters.push('editorconfig');
  if (files.some((file) => /(?:^|\/)\.rustfmt\.toml$/.test(file))) formatters.push('rustfmt');
  if (files.includes('.black') || (files.some((file) => /pyproject\.toml$/.test(file)) && /black/.test(fsReadMaybe(path.join(input.root, 'pyproject.toml')) ?? ''))) formatters.push('black');
  if (deps.has('eslint') || files.some((file) => /eslint\.config\.|\.eslintrc/.test(file))) linters.push('eslint');
  if (files.some((file) => /(?:^|\/)ruff\.toml$/.test(file))) linters.push('ruff');
  if (files.includes('.golangci.yml') || files.includes('.golangci.yaml')) linters.push('golangci-lint');
  if (files.some((file) => /(?:^|\/)\.clippy\.toml$/.test(file))) linters.push('clippy');

  const notes: string[] = [];
  if (input.packageJson?.type === 'module') notes.push('ES modules');
  if (input.packageJson?.workspaces) notes.push('monorepo workspaces');
  const naming: string[] = [];
  if (files.some((file) => /\.tsx?$/.test(file))) naming.push('TypeScript source files');
  if (files.some((file) => /\.test\.[jt]sx?$/.test(file))) naming.push('co-located *.test.ts files');
  if (files.some((file) => /(?:^|\/)__tests__\//.test(file))) naming.push('__tests__ directories');

  const branchPrefixes: string[] = [];
  return { branchPrefixes, commitStyles: [], formatters, linters, naming, notes };
}

async function analyzeGit(git: LocalGit, conventions: RepoProfile['conventions']): Promise<RepoProfile['git']> {
  const status = await git.status().catch(() => ({ branch: '', clean: true, files: [] }));
  const commits = (await git.log(null, 100).catch(() => [])) as { sha: string; subject: string; author: string; date: string }[];
  const authors = new Map<string, number>();
  for (const commit of commits) authors.set(commit.author, (authors.get(commit.author) ?? 0) + 1);
  const branches = (await git.listBranches(true).catch(() => [])) as string[];
  const related = branches.filter((branch) => branch !== status.branch).slice(0, 30);
  const prefixes = new Map<string, number>();
  for (const branch of branches) {
    const prefix = branch.split('/')[0];
    if (prefix && prefix !== branch) prefixes.set(prefix, (prefixes.get(prefix) ?? 0) + 1);
  }
  conventions.branchPrefixes = [...prefixes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([prefix]) => prefix);
  return {
    branch: status.branch,
    commitCount: commits.length,
    recentCommits: commits.slice(0, 20),
    topAuthors: [...authors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, count]) => ({ name, commits: count })),
    relatedBranches: related,
  };
}

function emptyGit(): RepoProfile['git'] {
  return { branch: '', commitCount: 0, recentCommits: [], topAuthors: [], relatedBranches: [] };
}

function detectCommitStyles(subjects: string[]): string[] {
  const conventional = subjects.filter((subject) => /^(?:feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\([^)]+\))?!?:/.test(subject)).length;
  const styles: string[] = [];
  if (conventional / Math.max(1, subjects.length) > 0.4) styles.push('conventional commits');
  if (subjects.some((subject) => /^[A-Z][a-z]+/.test(subject))) styles.push('sentence case subjects');
  return styles;
}

function detectCiProviders(files: string[]): string[] {
  const providers: string[] = [];
  if (files.some((file) => file.startsWith('.github/workflows/'))) providers.push('github-actions');
  if (files.includes('.gitlab-ci.yml')) providers.push('gitlab-ci');
  if (files.some((file) => file.startsWith('.circleci/'))) providers.push('circleci');
  if (files.includes('Jenkinsfile')) providers.push('jenkins');
  if (files.some((file) => file.startsWith('azure-pipelines') || file === '.azure-pipelines.yml')) providers.push('azure-pipelines');
  if (files.some((file) => file.startsWith('.buildkite/'))) providers.push('buildkite');
  if (files.some((file) => file === '.travis.yml')) providers.push('travis');
  return [...new Set(files.length ? providers : [])];
}

function isCiFile(file: string): boolean {
  return /(?:^|\/)\.github\/workflows\/|(?:^|\/)\.gitlab-ci\.yml$|(?:^|\/)Jenkinsfile$|(?:^|\/)\.circleci\/|(?:^|\/)azure-pipelines|(?:^|\/)\.buildkite\/|(?:^|\/)\.travis\.yml$/.test(file);
}

function topLevelSourceDirs(walk: WalkResult, languages: RepoProfile['languages']): string[] {
  const sourceLanguages = new Set(languages.filter((language) => !['Markdown', 'JSON', 'YAML', 'TOML', 'HTML', 'CSS', 'SCSS'].includes(language.name)).map((language) => language.name));
  const dirs = new Map<string, number>();
  for (const file of walk.files) {
    if (!LANGUAGE_BY_EXT[file.ext] || !sourceLanguages.has(LANGUAGE_BY_EXT[file.ext])) continue;
    const top = file.relative.split('/')[0];
    if (!file.relative.includes('/')) continue;
    dirs.set(top, (dirs.get(top) ?? 0) + 1);
  }
  return [...dirs.entries()]
    .filter(([dir]) => !IGNORED_DIRS.has(dir))
    .sort((a, b) => b[1] - a[1])
    .map(([dir]) => dir)
    .filter((dir) => SOURCE_DIR_NAMES.has(dir) || dirs.get(dir)! >= 3)
    .slice(0, 12);
}

function detectEntrypoints(root: string, packageJson: any | null, manifests: string[]): string[] {
  const entries: string[] = [];
  if (packageJson?.main) entries.push(String(packageJson.main));
  if (packageJson?.bin) {
    if (typeof packageJson.bin === 'string') entries.push(packageJson.bin);
    else entries.push(...Object.values(packageJson.bin).map(String));
  }
  for (const candidate of ['src/index.ts', 'src/index.js', 'src/main.ts', 'src/main.js', 'src/app.ts', 'main.go', 'cmd', 'src/main.rs', 'app.py', 'manage.py', 'index.php']) {
    if (fs.existsSync(`${root}/${candidate}`)) entries.push(candidate);
  }
  if (manifests.some((manifest) => manifest.endsWith('go.mod')) && fs.existsSync(`${root}/cmd`)) entries.push('cmd/');
  return [...new Set(entries)].slice(0, 20);
}

function detectRiskAreas(files: string[], testDirs: string[], ciFiles: string[]): string[] {
  const risks: string[] = [];
  const matches = (pattern: RegExp) => files.filter((file) => pattern.test(file)).slice(0, 5);
  const auth = matches(/(?:^|\/)(?:auth|authn|authz|oauth|sso|login|session|permissions?)(?:\/|\.|$)/i);
  if (auth.length) risks.push(`authentication/authorization code (${auth.join(', ')})`);
  const payments = matches(/(?:^|\/)(?:payment|billing|stripe|checkout|invoice)(?:\/|\.|$)/i);
  if (payments.length) risks.push(`payment/billing code (${payments.join(', ')})`);
  const migrations = matches(/(?:^|\/)(?:migrations?|schema|alembic|flyway|liquibase)(?:\/|\.|$)/i);
  if (migrations.length) risks.push(`database migrations/schema (${migrations.join(', ')})`);
  const infra = matches(/(?:^|\/)(?:terraform|k8s|kubernetes|helm|deploy|infra)(?:\/|\.|$)/i);
  if (infra.length) risks.push(`infrastructure/deployment (${infra.join(', ')})`);
  if (testDirs.length === 0) risks.push('no test directories were detected');
  if (ciFiles.length === 0) risks.push('no CI configuration was detected');
  if (files.some((file) => /(?:^|\/)Dockerfile$/.test(file))) risks.push('Docker builds are part of the change surface');
  return risks;
}

function detectPatterns(sourceDirs: string[], testDirs: string[], frameworks: string[], docs: string[], ciProviders: string[], packageManagers: string[]): string[] {
  const patterns: string[] = [];
  if (sourceDirs.length) patterns.push(`source is organized under ${sourceDirs.slice(0, 4).join(', ')}`);
  if (testDirs.length) patterns.push(`tests live in ${testDirs.slice(0, 4).join(', ')}`);
  if (frameworks.length) patterns.push(`frameworks: ${frameworks.slice(0, 5).join(', ')}`);
  if (docs.length) patterns.push(`project documentation: ${docs.slice(0, 4).join(', ')}`);
  if (ciProviders.length) patterns.push(`CI is configured with ${ciProviders.join(', ')}`);
  if (packageManagers.length) patterns.push(`dependency management uses ${packageManagers.join(', ')}`);
  return patterns;
}

function buildArchitectureSummary(input: {
  languages: RepoProfile['languages'];
  frameworks: string[];
  packageManagers: string[];
  sourceDirs: string[];
  testDirs: string[];
  entrypoints: string[];
  docs: string[];
  ciProviders: string[];
}): string {
  const parts: string[] = [];
  const topLanguages = input.languages.slice(0, 3).map((language) => `${language.name} (${language.pct}%)`);
  parts.push(topLanguages.length ? `Primary languages: ${topLanguages.join(', ')}.` : 'No source language was detected.');
  if (input.frameworks.length) parts.push(`Frameworks: ${input.frameworks.join(', ')}.`);
  if (input.packageManagers.length) parts.push(`Package management: ${input.packageManagers.join(', ')}.`);
  if (input.sourceDirs.length) parts.push(`Source directories: ${input.sourceDirs.join(', ')}.`);
  if (input.entrypoints.length) parts.push(`Likely entrypoints: ${input.entrypoints.join(', ')}.`);
  parts.push(input.testDirs.length ? `Tests: ${input.testDirs.join(', ')}.` : 'No dedicated test directories were found.');
  if (input.ciProviders.length) parts.push(`CI: ${input.ciProviders.join(', ')}.`);
  if (input.docs.length) parts.push(`Docs: ${input.docs.slice(0, 5).join(', ')}.`);
  return parts.join(' ');
}

function fsReadMaybe(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}
