import path from 'node:path';

export interface PolicyDecision {
  allowed: boolean;
  reason?: string;
  rule?: string;
}

const DENY_RULES: { rule: string; pattern: RegExp; reason: string }[] = [
  { rule: 'privilege-escalation', pattern: /\b(?:sudo|doas|su)\s+/i, reason: 'privilege escalation is not permitted' },
  { rule: 'filesystem-format', pattern: /\bmkfs(?:\.\w+)?\b|\bwipefs\b/i, reason: 'filesystem formatting is not permitted' },
  { rule: 'raw-disk-write', pattern: /\bdd\s+[^|;]*\bof=\/dev\//i, reason: 'writing to block devices is not permitted' },
  { rule: 'host-power', pattern: /\b(?:shutdown|reboot|halt|poweroff|init\s+0)\b/i, reason: 'host power management is not permitted' },
  { rule: 'fork-bomb', pattern: /:\s*\(\s*\)\s*\{[^}]*:\s*\|\s*:/, reason: 'fork bombs are not permitted' },
  { rule: 'recursive-root-delete', pattern: /\brm\s+(?:-[a-zA-Z]*[rf][a-zA-Z]*\s+)+(?:\/|~|\$HOME)(?:\s|$)/, reason: 'recursive deletion of root or home is not permitted' },
  { rule: 'pipe-to-shell', pattern: /\b(?:curl|wget)\b[^|;\n]*\|\s*(?:ba|z|k|da)?sh\b/i, reason: 'piping remote content to a shell is not permitted' },
  { rule: 'remote-push', pattern: /\bgit\s+push\b/i, reason: 'pushes are performed by the delivery stage, not by shell commands' },
  { rule: 'publish', pattern: /\b(?:npm|yarn|pnpm)\s+publish\b|\btwine\s+upload\b/i, reason: 'publishing packages is not permitted inside a task sandbox' },
  { rule: 'nested-container', pattern: /\b(?:docker|podman|nerdctl)\s+(?:run|rm|kill|exec)\b/i, reason: 'container management is not permitted inside a sandbox' },
  { rule: 'service-manager', pattern: /\bsystemctl\b|\bservice\s+\w+\s+(?:start|stop|restart)\b/i, reason: 'service management is not permitted' },
  // Matches output redirection into system paths (e.g. `> /etc/passwd`) but deliberately
  // excludes the ubiquitous `2>/dev/null` / `>/dev/null` stderr-suppression idioms, which
  // are reads of nothing and must not block legitimate test/exploration commands.
  { rule: 'system-path-write', pattern: /(?<![0-9])>\s*\/(?:etc|usr|bin|sbin|boot|dev)\/(?!null\b)/i, reason: 'writing outside the workspace is not permitted' },
  { rule: 'ssh-key-access', pattern: /(?:~|\$HOME|\/root|\/home\/[^/\s]+)\/\.ssh\b/, reason: 'accessing SSH keys is not permitted' },
  { rule: 'cloud-credentials', pattern: /(?:~|\$HOME)\/\.(?:aws|azure|config\/gcloud)\b/, reason: 'accessing cloud credentials is not permitted' },
  { rule: 'env-dump', pattern: /\b(?:printenv|env)\s*$/i, reason: 'dumping the environment is not permitted' },
];

/**
 * Command policy applied to every shell execution. It is deliberately a
 * deny-list plus path containment: tests need broad command coverage, so an
 * allow-list would break real projects. Destructive, privileged, and
 * delivery-related commands are always blocked.
 */
export class CommandPolicy {
  constructor(
    private readonly workspaceRoot: string,
    private readonly extraDeny: { rule: string; pattern: RegExp; reason: string }[] = [],
  ) {}

  check(command: string, cwd: string = this.workspaceRoot): PolicyDecision {
    const trimmed = command.trim();
    if (!trimmed) return { allowed: false, reason: 'empty command' };
    if (trimmed.length > 4000) return { allowed: false, reason: 'command is too long' };

    for (const rule of [...DENY_RULES, ...this.extraDeny]) {
      if (rule.pattern.test(trimmed)) return { allowed: false, reason: rule.reason, rule: rule.rule };
    }

    const resolved = path.resolve(this.workspaceRoot, cwd);
    const relative = path.relative(path.resolve(this.workspaceRoot), resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      return { allowed: false, reason: `working directory escapes the workspace: ${resolved}`, rule: 'cwd-escape' };
    }
    return { allowed: true };
  }

  /** Commands that are safe to expose in the dashboard as "blocked by policy". */
  rules(): { rule: string; reason: string }[] {
    return [...DENY_RULES, ...this.extraDeny].map(({ rule, reason }) => ({ rule, reason }));
  }
}
