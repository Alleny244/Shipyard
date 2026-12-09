import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatDate } from '../api';
import { useToast } from '../App';
import { Badge, Empty, ErrorBanner, Field, Icon, Modal, PageHeader, Panel, Spinner } from '../components/ui';

export function Repositories() {
  const [repositories, setRepositories] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [configuring, setConfiguring] = useState<any>(null);
  const { toast } = useToast();

  const load = async () => {
    try { setRepositories(await api('/repositories')); setError(null); } catch (value) { setError((value as Error).message); }
  };
  useEffect(() => { void load(); }, []);

  const run = async (repository: any, action: 'analyze' | 'discover') => {
    setBusy(`${repository.id}:${action}`);
    setError(null);
    try {
      const result = await api(`/repositories/${repository.id}/${action}`, { method: 'POST', body: '{}' });
      await load();
      if (action === 'analyze') toast(`Analyzed ${result.repository.profile?.fileCount ?? 0} files`, 'success');
      else toast(`${result.proposals.length} proposal(s) discovered`, 'success');
    } catch (value) {
      setError((value as Error).message);
      toast((value as Error).message, 'error');
    } finally { setBusy(null); }
  };

  return (
    <>
      <PageHeader
        title="Repositories"
        subtitle="Deterministic analysis drives plans, test commands and proactive proposals."
        actions={<button className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} />Add repository</button>}
      />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {!repositories ? <Spinner label="Loading repositories…" /> : repositories.length === 0 ? (
        <Empty title="No repositories registered" icon="repos" action={<button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>Add your first repository</button>}>
          Use a local checkout for fully offline operation, or connect GitHub/GitLab with a token.
        </Empty>
      ) : (
        <div className="repo-grid">
          {repositories.map((repository) => (
            <Panel key={repository.id} className="repo-card" title={<span className="repo-title"><Icon name="repos" size={18} />{repository.fullName}</span>} subtitle={<span>{repository.provider} · base <code>{repository.defaultBranch}</code></span>} actions={<Badge tone={repository.profile ? 'success' : 'warning'}>{repository.profile ? 'analyzed' : 'not analyzed'}</Badge>}>
              <p className="repo-path"><code>{repository.localPath ?? repository.cloneUrl ?? repository.url}</code></p>
              {repository.description && <p className="muted">{repository.description}</p>}
              {repository.profile ? (
                <div className="profile">
                  <div className="profile-langs">{repository.profile.languages?.slice(0, 6).map((language: any) => <span key={language.name}>{language.name} {language.pct}%</span>)}{repository.profile.languages?.length === 0 && <span>unknown language</span>}</div>
                  <dl className="profile-meta">
                    <div><dt>Files</dt><dd>{repository.profile.fileCount}</dd></div>
                    <div><dt>Package manager</dt><dd>{repository.profile.packageManagers?.join(', ') || '—'}</dd></div>
                    <div><dt>Test</dt><dd><code>{repository.config?.testCommand || repository.profile.commands?.test?.command || 'not detected'}</code></dd></div>
                    <div><dt>CI</dt><dd>{repository.profile.ciProviders?.join(', ') || 'none detected'}</dd></div>
                    <div><dt>Analyzed</dt><dd>{formatDate(repository.lastAnalyzedAt)}</dd></div>
                  </dl>
                </div>
              ) : <div className="repo-unanalyzed"><p>Run analysis to detect languages, package manager, test commands and CI.</p></div>}
              <div className="repo-actions">
                <button className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => run(repository, 'analyze')}>{busy === `${repository.id}:analyze` ? 'Analyzing…' : repository.profile ? 'Re-analyze' : 'Analyze'}</button>
                <button className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => run(repository, 'discover')}><Icon name="search" size={14} />Discover</button>
                <button className="btn btn-ghost btn-sm" onClick={() => setConfiguring(repository)}><Icon name="settings" size={14} />Configure</button>
                <Link className="btn btn-ghost btn-sm" to="/proposals">Proposals</Link>
              </div>
            </Panel>
          ))}
        </div>
      )}
      {adding && <AddRepository onClose={() => setAdding(false)} onCreated={() => { setAdding(false); toast('Repository registered', 'success'); void load(); }} />}
      {configuring && <ConfigureRepository repository={configuring} onClose={() => setConfiguring(null)} onSaved={() => { setConfiguring(null); toast('Repository configuration saved', 'success'); void load(); }} />}
    </>
  );
}

function AddRepository({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({ provider: 'local', fullName: '', localPath: '', cloneUrl: '', defaultBranch: 'main' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      await api('/repositories', { method: 'POST', body: JSON.stringify(form) });
      onCreated();
    } catch (value) { setError((value as Error).message); setBusy(false); }
  };
  return (
    <Modal title="Add repository" subtitle="Local checkouts work without any network or provider access." onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Field label="Provider">
          <select value={form.provider} onChange={(event) => update('provider', event.target.value)}><option value="local">Local checkout</option><option value="github">GitHub</option><option value="gitlab">GitLab</option></select>
        </Field>
        <Field label="Full name" hint="owner/repository, or any stable identifier for local repositories."><input required value={form.fullName} onChange={(event) => update('fullName', event.target.value)} placeholder="acme/storefront" /></Field>
        {form.provider === 'local' ? (
          <Field label="Local path" hint="Absolute path to an existing git checkout."><input required value={form.localPath} onChange={(event) => update('localPath', event.target.value)} placeholder="/home/me/src/storefront" /></Field>
        ) : (
          <Field label="Clone URL" hint="Leave empty to use the provider default."><input value={form.cloneUrl} onChange={(event) => update('cloneUrl', event.target.value)} placeholder="https://github.com/acme/storefront.git" /></Field>
        )}
        <Field label="Default branch"><input value={form.defaultBranch} onChange={(event) => update('defaultBranch', event.target.value)} /></Field>
        <ErrorBanner error={error} />
        <div className="modal-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add repository'}</button></div>
      </form>
    </Modal>
  );
}

function ConfigureRepository({ repository, onClose, onSaved }: { repository: any; onClose: () => void; onSaved: () => void }) {
  const [config, setConfig] = useState<any>({ sandbox: 'auto', autoPush: false, autoCreatePr: false, testTimeoutSeconds: 900, ...(repository.config ?? {}) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = (key: string, value: unknown) => setConfig((current: any) => ({ ...current, [key]: value }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null);
    try { await api(`/repositories/${repository.id}`, { method: 'PATCH', body: JSON.stringify({ config }) }); onSaved(); } catch (value) { setError((value as Error).message); setBusy(false); }
  };
  return (
    <Modal title={`Configure ${repository.fullName}`} subtitle="Empty values fall back to detected commands; they do not disable a suite." onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          {[['installCommand', 'Install command'], ['testCommand', 'Test command'], ['lintCommand', 'Lint command'], ['typecheckCommand', 'Typecheck command'], ['buildCommand', 'Build command']].map(([key, label]) => (
            <Field key={key} label={label}><input value={config[key] ?? ''} onChange={(event) => update(key, event.target.value || null)} placeholder="detected automatically" /></Field>
          ))}
          <Field label="Sandbox"><select value={config.sandbox} onChange={(event) => update('sandbox', event.target.value)}><option value="auto">Auto (container if available)</option><option value="local">Local process</option><option value="container">Container (require runtime)</option></select></Field>
          <Field label="Test timeout (seconds)"><input type="number" min={30} value={config.testTimeoutSeconds} onChange={(event) => update('testTimeoutSeconds', Number(event.target.value))} /></Field>
        </div>
        <div className="check-row">
          <label><input type="checkbox" checked={Boolean(config.autoPush)} onChange={(event) => update('autoPush', event.target.checked)} />Auto-push completed branches</label>
          <label><input type="checkbox" checked={Boolean(config.autoCreatePr)} onChange={(event) => update('autoCreatePr', event.target.checked)} />Auto-create pull requests</label>
        </div>
        <ErrorBanner error={error} />
        <div className="modal-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save configuration'}</button></div>
      </form>
    </Modal>
  );
}
