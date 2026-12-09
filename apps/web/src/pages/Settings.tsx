import { useEffect, useState } from 'react';
import { api } from '../api';
import { useToast } from '../App';
import { Badge, ErrorBanner, Field, Icon, PageHeader, Panel, Spinner, Toggle } from '../components/ui';

export function Settings() {
  const [settings, setSettings] = useState<any>(null);
  const [providers, setProviders] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    Promise.all([api('/settings'), api('/providers')])
      .then(([settingsValue, providersValue]) => { setSettings(settingsValue); setProviders(providersValue.providers); })
      .catch((value) => setError((value as Error).message));
  }, []);

  const update = (path: string, value: unknown) => {
    setSettings((current: any) => {
      const next = structuredClone(current);
      const parts = path.split('.');
      let cursor = next;
      for (const part of parts.slice(0, -1)) cursor = cursor[part];
      cursor[parts.at(-1)!] = value;
      return next;
    });
    setDirty(true);
  };

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const saved = await api('/settings', { method: 'PATCH', body: JSON.stringify(settings) });
      setSettings(saved); setDirty(false); toast('Settings saved', 'success');
    } catch (value) { setError((value as Error).message); } finally { setBusy(false); }
  };

  if (!settings) return error ? <ErrorBanner error={error} /> : <Spinner label="Loading settings…" />;

  return (
    <>
      <PageHeader title="Settings" subtitle="Platform policy applies to every task and cannot be bypassed by an agent." actions={<button className="btn btn-primary" disabled={busy || !dirty} onClick={save}>{busy ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}</button>} />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      <div className="settings-grid">
        <div>
          <Panel title="Autonomy & approvals" subtitle="Hard gates enforced by the task runner.">
            <div className="toggle-stack">
              <Toggle label="Require plan approval" hint="Pause after the architect produces a plan. Autonomous tasks may self-approve." checked={settings.autonomy.requirePlanApproval} onChange={(value) => update('autonomy.requirePlanApproval', value)} />
              <Toggle label="Allow pushing branches" hint="When disabled, no task can push even if it requests delivery." checked={settings.autonomy.allowPush} onChange={(value) => update('autonomy.allowPush', value)} />
              <Toggle label="Allow merging" hint="Merging is not automated; this reserves the capability for future adapters." checked={settings.autonomy.allowMerge} onChange={(value) => update('autonomy.allowMerge', value)} />
              <Toggle label="Allow deployment" hint="Deployment is never performed by default." checked={settings.autonomy.allowDeploy} onChange={(value) => update('autonomy.allowDeploy', value)} />
            </div>
            {!settings.autonomy.allowPush && <div className="notice"><Icon name="warning" size={15} />Push and pull-request delivery are currently disabled. Tasks will stop after validation.</div>}
          </Panel>

          <Panel title="Task defaults" subtitle="Applied when a task does not override them.">
            <div className="form-grid">
              <Field label="Default autonomy"><select value={settings.defaults.autonomy} onChange={(event) => update('defaults.autonomy', event.target.value)}><option value="assisted">Assisted</option><option value="supervised">Supervised</option><option value="autonomous">Autonomous</option></select></Field>
              <Field label="Max review iterations"><input type="number" min={0} max={10} value={settings.defaults.maxReviewIterations} onChange={(event) => update('defaults.maxReviewIterations', Number(event.target.value))} /></Field>
              <Field label="Default provider"><select value={settings.defaultProviderId} onChange={(event) => { update('defaultProviderId', event.target.value); const provider = providers.find((entry) => entry.id === event.target.value); if (provider) update('defaultModel', provider.defaultModel); }}>{providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.label} ({provider.defaultModel})</option>)}</select></Field>
              <Field label="Default model"><input value={settings.defaultModel} onChange={(event) => update('defaultModel', event.target.value)} /></Field>
            </div>
            <div className="toggle-stack">
              <Toggle label="Auto-push completed tasks" checked={settings.defaults.autoPush} onChange={(value) => update('defaults.autoPush', value)} />
              <Toggle label="Auto-create pull requests" checked={settings.defaults.autoCreatePr} onChange={(value) => update('defaults.autoCreatePr', value)} />
            </div>
          </Panel>

          <Panel title="Review loop" subtitle="Blocking findings trigger a developer repair pass, then tests run again.">
            <Toggle label="Enable review repair loop" checked={settings.reviewLoop.enabled} onChange={(value) => update('reviewLoop.enabled', value)} />
            <div className="form-grid narrow">
              <Field label="Maximum iterations"><input type="number" min={0} max={10} value={settings.reviewLoop.maxIterations} onChange={(event) => update('reviewLoop.maxIterations', Number(event.target.value))} /></Field>
            </div>
          </Panel>

          <Panel title="Sandbox" subtitle="Defaults for newly registered repositories. Existing repositories keep their per-repository sandbox configuration.">
            <div className="form-grid">
              <Field label="Default driver"><select value={settings.sandbox.defaultDriver} onChange={(event) => update('sandbox.defaultDriver', event.target.value)}><option value="local">Local process</option><option value="container">Container</option></select></Field>
              <Field label="Container runtime"><select value={settings.sandbox.containerRuntime} onChange={(event) => update('sandbox.containerRuntime', event.target.value)}><option value="auto">Auto-detect</option><option value="podman">Podman</option><option value="docker">Docker</option></select></Field>
              <Field label="Default command timeout (seconds)"><input type="number" min={10} max={3600} value={settings.sandbox.commandTimeoutSeconds} onChange={(event) => update('sandbox.commandTimeoutSeconds', Number(event.target.value))} /></Field>
            </div>
            <Toggle label="Allow network inside containers" hint="Off by default. Enabling may leak credentials if commands are untrusted." checked={settings.sandbox.networkInContainer} onChange={(value) => update('sandbox.networkInContainer', value)} />
          </Panel>
        </div>

        <div>
          <Panel title="Model runtime" subtitle="Applied to every agent request across all providers.">
            <div className="form-grid narrow">
              <Field label="Temperature"><input type="number" step="0.1" min={0} max={2} value={settings.llm.temperature} onChange={(event) => update('llm.temperature', Number(event.target.value))} /></Field>
              <Field label="Max output tokens"><input type="number" min={256} max={200000} value={settings.llm.maxTokens} onChange={(event) => update('llm.maxTokens', Number(event.target.value))} /></Field>
              <Field label="Request timeout (ms)"><input type="number" min={5000} step={1000} value={settings.llm.requestTimeoutMs} onChange={(event) => update('llm.requestTimeoutMs', Number(event.target.value))} /></Field>
            </div>
          </Panel>

          <Panel title="Agent Skills" subtitle="Validation and installation policy.">
            <Toggle label="Allow external skills" hint="Required for importing skills through the API or UI." checked={settings.skills.allowExternal} onChange={(value) => update('skills.allowExternal', value)} />
            <div className="form-grid narrow"><Field label="Compatibility range"><input value={settings.skills.compatibilityRange} onChange={(event) => update('skills.compatibilityRange', event.target.value)} /></Field></div>
          </Panel>

          <Panel title="Proactive scheduler" subtitle="Discovery currently runs on demand; scheduling is available for future workers." actions={<Badge tone={settings.scheduler.enabled ? 'success' : 'muted'}>{settings.scheduler.enabled ? 'enabled' : 'off'}</Badge>}>
            <Toggle label="Enable scheduler" checked={settings.scheduler.enabled} onChange={(value) => update('scheduler.enabled', value)} />
            <div className="form-grid narrow">
              <Field label="Interval (minutes)"><input type="number" min={5} value={settings.scheduler.intervalMinutes} onChange={(event) => update('scheduler.intervalMinutes', Number(event.target.value))} /></Field>
              <Field label="Default autonomy"><select value={settings.scheduler.autonomy} onChange={(event) => update('scheduler.autonomy', event.target.value)}><option value="assisted">Assisted</option><option value="supervised">Supervised</option><option value="autonomous">Autonomous</option></select></Field>
            </div>
            <div className="detector-list">{settings.scheduler.detectors.map((detector: string) => <span key={detector}>{detector}</span>)}</div>
            <Toggle label="Auto-execute accepted proposals" hint="Off by default; proposals remain human-reviewed." checked={settings.scheduler.autoExecute} onChange={(value) => update('scheduler.autoExecute', value)} />
          </Panel>

          <Panel title="Security posture">
            <ul className="posture">
              <li><Icon name="check" size={14} />API keys encrypted at rest (AES-256-GCM)</li>
              <li><Icon name="check" size={14} />Sanitized environment for every command</li>
              <li><Icon name="check" size={14} />Tokens injected per git command, never persisted in remotes</li>
              <li><Icon name="check" size={14} />Deny-list blocks destructive and delivery commands</li>
              <li><Icon name="check" size={14} />Workspace-scoped writes with path traversal protection</li>
              <li><Icon name="check" size={14} />Failures and environment errors reported honestly</li>
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}
