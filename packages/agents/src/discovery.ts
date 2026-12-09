import fs from 'node:fs';
import path from 'node:path';
import type { ProactiveProposal, RepoProfile, RepositoryRecord, Severity } from '@shipyard/shared';
import { newId, nowIso } from '@shipyard/shared';
import { scanSecurity } from '@shipyard/repo-intel';

export interface DiscoveryInput {
  repository: RepositoryRecord;
  workspace: string;
  profile: RepoProfile;
  detectors?: string[];
  maxProposals?: number;
}

const IGNORED = new Set(['.git', 'node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', '.next', '.turbo', '__pycache__', '.venv', 'venv']);
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.kt', '.rb', '.php', '.cs', '.swift', '.c', '.cc', '.cpp', '.h', '.hpp']);

/**
 * Deterministic proactive discovery. These detectors only report evidence they
 * can see locally; they never claim a dependency is outdated or a CI job failed
 * without a real signal. The scheduler can turn accepted proposals into tasks.
 */
export async function discoverProposals(input: DiscoveryInput): Promise<ProactiveProposal[]> {
  const enabled = new Set(input.detectors ?? ['todos', 'security', 'test-health', 'documentation', 'ci', 'dependencies']);
  const proposals: ProactiveProposal[] = [];
  const add = (proposal: Omit<ProactiveProposal, 'id' | 'repositoryId' | 'status' | 'taskId' | 'createdAt' | 'updatedAt'>) => {
    const now = nowIso();
    proposals.push({ ...proposal, id: newId('proposal'), repositoryId: input.repository.id, status: 'proposed', taskId: null, createdAt: now, updatedAt: now });
  };
  const files = walk(input.workspace).slice(0, 5000);

  if (enabled.has('todos')) {
    const todos = files
      .filter((file) => SOURCE_EXTENSIONS.has(path.extname(file)))
      .flatMap((file) => readTodoLines(input.workspace, file))
      .slice(0, 10);
    for (const todo of todos) {
      add({
        detector: 'todos',
        title: `Resolve ${todo.kind} in ${todo.file}:${todo.line}`,
        description: `The repository contains an unresolved ${todo.kind} marker:\n\n${todo.text}\n\nDecide whether it is still relevant, then either fix it or remove/replace the marker with an explicit issue reference.`,
        taskType: 'tech_debt',
        priority: 'low',
        evidence: `${todo.file}:${todo.line}: ${todo.text}`,
      });
    }
  }

  if (enabled.has('security')) {
    const report = await scanSecurity(input.workspace);
    const serious = report.findings.filter((finding) => finding.severity === 'critical' || finding.severity === 'high').slice(0, 5);
    for (const finding of serious) {
      add({
        detector: 'security',
        title: `${finding.severity} security finding: ${finding.rule} in ${finding.path}`,
        description: `Pattern \`${finding.rule}\` matched:\n${finding.excerpt}\n\nRemediation: ${finding.remediation}\n\nEvidence:\n${finding.excerpt}`,
        taskType: 'security',
        priority: finding.severity,
        evidence: `${finding.path}:${finding.line} (${finding.rule})`,
      });
    }
  }

  if (enabled.has('test-health')) {
    const sourceFiles = files.filter((file) => SOURCE_EXTENSIONS.has(path.extname(file)) && !isTestPath(file));
    if (!input.profile.commands.test && sourceFiles.length > 0) {
      add({
        detector: 'test-health',
        title: 'Add an automated test command',
        description: `${input.profile.fileCount} files were detected but no runnable test command was found. Add a test framework and a \`test\` script so changes can be validated automatically.`,
        taskType: 'test',
        priority: 'high',
        evidence: `test frameworks: ${input.profile.testFrameworks.join(', ') || 'none'}; test dirs: ${input.profile.testDirs.join(', ') || 'none'}`,
      });
    } else if (sourceFiles.length >= 10 && input.profile.testDirs.length === 0) {
      add({
        detector: 'test-health',
        title: 'Introduce a test directory',
        description: `The repository has ${sourceFiles.length} source files but no dedicated test directory. Add focused tests around the highest-risk modules.`,
        taskType: 'test',
        priority: 'medium',
        evidence: `source files: ${sourceFiles.length}; test dirs: none`,
      });
    }
  }

  if (enabled.has('documentation')) {
    if (!input.profile.docs.some((doc) => /readme/i.test(doc)) && files.some((file) => SOURCE_EXTENSIONS.has(path.extname(file)))) {
      add({
        detector: 'documentation',
        title: 'Add a README',
        description: 'The repository has source code but no README. Add a short README covering purpose, setup, test commands, and contribution expectations.',
        taskType: 'documentation',
        priority: 'medium',
        evidence: `docs: ${input.profile.docs.join(', ') || 'none'}`,
      });
    }
  }

  if (enabled.has('ci')) {
    if (input.profile.ciFiles.length === 0) {
      add({
        detector: 'ci',
        title: 'Add continuous integration',
        description: 'No CI configuration was detected. Add a workflow that installs dependencies, runs tests, and reports failures on pull requests.',
        taskType: 'ci_failure',
        priority: 'medium',
        evidence: `CI providers: ${input.profile.ciProviders.join(', ') || 'none'}; manifests: ${input.profile.manifests.join(', ') || 'none'}`,
      });
    }
  }

  if (enabled.has('dependencies')) {
    for (const manifest of input.profile.manifests.slice(0, 5)) {
      if (!/(package\.json|requirements\.txt|pyproject\.toml|go\.mod|Cargo\.toml|Gemfile|pom\.xml|build\.gradle)$/.test(manifest)) continue;
      const stale = findPinnedStaleDependency(path.join(input.workspace, manifest));
      if (stale) {
        add({
          detector: 'dependencies',
          title: `Review suspicious dependency pin in ${manifest}`,
          description: `A dependency uses a version range or placeholder that deserves review:\n\n${stale}\n\nCheck the current supported version before changing it; this detector does not query a registry.`,
          taskType: 'dependency',
          priority: 'low',
          evidence: `${manifest}: ${stale}`,
        });
      }
    }
  }

  return dedupe(proposals).sort(prioritySort).slice(0, input.maxProposals ?? 25);
}

function walk(root: string, relative = '', depth = 0): string[] {
  if (depth > 6) return [];
  const absolute = path.join(root, relative);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(absolute, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.github' && entry.name !== '.gitlab') continue;
    if (IGNORED.has(entry.name)) continue;
    const next = path.join(relative, entry.name);
    if (entry.isDirectory()) files.push(...walk(root, next, depth + 1));
    else if (entry.isFile()) files.push(next);
    if (files.length > 5000) break;
  }
  return files;
}

function readTodoLines(root: string, relative: string): { kind: string; file: string; line: number; text: string }[] {
  try {
    const stat = fs.statSync(path.join(root, relative));
    if (stat.size > 512_000) return [];
    const lines = fs.readFileSync(path.join(root, relative), 'utf8').split('\n');
    const output: { kind: string; file: string; line: number; text: string }[] = [];
    for (const [index, line] of lines.entries()) {
      const match = /\b(TODO|FIXME|HACK|XXX)\b[:\s-]*(.*)/.exec(line);
      if (!match) continue;
      output.push({ kind: match[1], file: relative, line: index + 1, text: line.trim().slice(0, 300) });
      if (output.length >= 3) break;
    }
    return output;
  } catch {
    return [];
  }
}

function isTestPath(file: string): boolean {
  return /(^|\/)(test|tests|__tests__|spec)(\/|$)/.test(file) || /\.(test|spec)\.[a-z0-9]+$/i.test(file);
}

function findPinnedStaleDependency(file: string): string | null {
  try {
    if (!fs.existsSync(file)) return null;
    const content = fs.readFileSync(file, 'utf8').slice(0, 200_000);
    if (file.endsWith('package.json')) {
      const parsed = JSON.parse(content) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      const all = { ...parsed.dependencies, ...parsed.devDependencies };
      for (const [name, version] of Object.entries(all)) {
        if (version === '*' || version === 'latest' || /^file:/.test(version)) return `${name}@${version}`;
      }
    }
    const placeholder = /(?:^|\n)\s*([A-Za-z0-9_.-]+)\s*[=<>~!]=?\s*(?:0\.0\.0|latest|\*)\s*(?:\n|$)/.exec(content);
    return placeholder ? placeholder[0].trim() : null;
  } catch {
    return null;
  }
}

function dedupe(proposals: ProactiveProposal[]): ProactiveProposal[] {
  const seen = new Set<string>();
  return proposals.filter((proposal) => {
    const key = `${proposal.detector}:${proposal.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const PRIORITY: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
function prioritySort(a: ProactiveProposal, b: ProactiveProposal): number {
  return PRIORITY[a.priority] - PRIORITY[b.priority] || a.title.localeCompare(b.title);
}
