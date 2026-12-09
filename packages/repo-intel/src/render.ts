import type { RepoProfile } from '@shipyard/shared';
import type { TestPlan } from '@shipyard/sandbox';

/** Prompt-friendly markdown so agents receive repository facts, not guesses. */
export function renderRepoProfile(profile: RepoProfile): string {
  const lines: string[] = [];
  lines.push(`# Repository profile: ${profile.repoName}`);
  lines.push(profile.architectureSummary);
  lines.push('');
  lines.push('## Languages');
  if (profile.languages.length === 0) lines.push('- none detected');
  for (const language of profile.languages.slice(0, 8)) lines.push(`- ${language.name}: ${language.files} files, ${language.pct}% of code bytes`);
  lines.push('');
  lines.push('## Commands (detected, verify before use)');
  for (const [name, command] of Object.entries(profile.commands)) {
    if (command) lines.push(`- ${name}: \`${command.command}\` (${command.source}, confidence ${command.confidence})`);
  }
  lines.push('');
  lines.push('## Structure');
  if (profile.sourceDirs.length) lines.push(`- source: ${profile.sourceDirs.join(', ')}`);
  if (profile.testDirs.length) lines.push(`- tests: ${profile.testDirs.join(', ')}`);
  if (profile.manifests.length) lines.push(`- manifests: ${profile.manifests.slice(0, 15).join(', ')}`);
  if (profile.ciFiles.length) lines.push(`- CI: ${profile.ciFiles.join(', ')}`);
  if (profile.docs.length) lines.push(`- docs: ${profile.docs.slice(0, 10).join(', ')}`);
  lines.push('');
  lines.push('## Frameworks and tooling');
  lines.push(`- frameworks: ${profile.frameworks.join(', ') || 'none detected'}`);
  lines.push(`- test frameworks: ${profile.testFrameworks.join(', ') || 'none detected'}`);
  lines.push(`- package managers: ${profile.packageManagers.join(', ') || 'none detected'}`);
  lines.push('');
  lines.push('## Conventions');
  if (profile.conventions.commitStyles.length) lines.push(`- commits: ${profile.conventions.commitStyles.join(', ')}`);
  if (profile.conventions.branchPrefixes.length) lines.push(`- branch prefixes: ${profile.conventions.branchPrefixes.join(', ')}`);
  if (profile.conventions.formatters.length) lines.push(`- formatters: ${profile.conventions.formatters.join(', ')}`);
  if (profile.conventions.linters.length) lines.push(`- linters: ${profile.conventions.linters.join(', ')}`);
  if (profile.conventions.naming.length) lines.push(`- naming: ${profile.conventions.naming.join(', ')}`);
  if (profile.conventions.notes.length) lines.push(`- notes: ${profile.conventions.notes.join(', ')}`);
  if (profile.git.recentCommits.length) {
    lines.push(`- recent commit subjects: ${profile.git.recentCommits.slice(0, 8).map((commit) => commit.subject).join(' | ')}`);
  }
  lines.push('');
  lines.push('## Risks');
  if (profile.riskAreas.length === 0) lines.push('- none identified');
  for (const risk of profile.riskAreas) lines.push(`- ${risk}`);
  lines.push('');
  lines.push('## Patterns');
  for (const pattern of profile.patterns) lines.push(`- ${pattern}`);
  return lines.join('\n');
}

/** Convert detected commands into an executable plan with repository overrides. */
export function profileTestPlan(profile: RepoProfile | null, overrides: { install?: string | null; test?: string | null; lint?: string | null; typecheck?: string | null; build?: string | null }, timeoutSeconds = 900): TestPlan {
  const pick = (override: string | null | undefined, detected: { command: string } | null) => {
    const command = override === undefined ? detected?.command : override;
    return command ? { command, timeoutMs: timeoutSeconds * 1000 } : null;
  };
  return {
    install: pick(overrides.install, profile?.commands.install ?? null),
    test: pick(overrides.test, profile?.commands.test ?? null),
    lint: pick(overrides.lint, profile?.commands.lint ?? null),
    typecheck: pick(overrides.typecheck, profile?.commands.typecheck ?? null),
    build: pick(overrides.build, profile?.commands.build ?? null),
  };
}
