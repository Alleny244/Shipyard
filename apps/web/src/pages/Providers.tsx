import { useEffect, useState } from 'react';
import { api } from '../api';
import { useToast } from '../App';
import { Badge, Empty, ErrorBanner, Field, Icon, Modal, PageHeader, Panel, Spinner } from '../components/ui';

export function Providers() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<any | 'new'>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const { toast } = useToast();

  const load = async () => {
    try { setData(await api('/providers')); setError(null); } catch (value) { setError((value as Error).message); }
  };
  useEffect(() => { void load(); }, []);

  const setDefault = async (provider: any) => {
    try { await api(`/providers/${provider.id}/default`, { method: 'POST', body: '{}' }); toast(`${provider.label} is now the default provider`, 'success'); await load(); } catch (value) { setError((value as Error).message); }
  };

  const test = async (provider: any) => {
    setTesting(provider.id);
    try {
      const result = await api(`/providers/${provider.id}/test`, { method: 'POST', body: '{}' });
      toast(result.ok ? `${provider.label} healthy · ${result.models?.length ?? 0} models` : `${provider.label}: ${result.detail ?? result.error}`, result.ok ? 'success' : 'error');
    } catch (value) { toast((value as Error).message, 'error'); } finally { setTesting(null); }
  };

  const remove = async (provider: any) => {
    if (!window.confirm(`Delete provider ${provider.label}? Tasks using it will fall back to the default.`)) return;
    try { await api(`/providers/${provider.id}`, { method: 'DELETE' }); toast('Provider deleted'); await load(); } catch (value) { setError((value as Error).message); }
  };

  return (
    <>
      <PageHeader title="Model providers" subtitle="Bring any model. Keys are encrypted at rest and never returned to the browser." actions={<button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={16} />Add provider</button>} />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {!data ? <Spinner label="Loading providers…" /> : (
        <>
          <div className="provider-grid">
            {data.providers.map((provider: any) => {
              const capability = data.capabilities.find((entry: any) => entry.kind === provider.kind);
              return (
                <Panel key={provider.id} className={`provider-card ${provider.enabled ? '' : 'disabled'}`} title={<span className="provider-title"><span className="provider-logo">{provider.kind.slice(0, 2).toUpperCase()}</span>{provider.label}</span>} subtitle={capability?.notes} actions={<div className="provider-badges">{provider.isDefault && <Badge tone="success">default</Badge>}<Badge tone={provider.enabled ? 'info' : 'muted'}>{provider.enabled ? 'enabled' : 'disabled'}</Badge></div>}>
                  <dl className="meta-list compact">
                    <div><dt>Adapter</dt><dd><code>{provider.kind}</code></dd></div>
                    <div><dt>Model</dt><dd><code>{provider.defaultModel}</code></dd></div>
                    <div><dt>Endpoint</dt><dd className="truncate">{provider.baseUrl ?? 'provider default'}</dd></div>
                    <div><dt>API key</dt><dd><Badge tone={provider.hasApiKey ? 'success' : capability?.requiresApiKey ? 'danger' : 'neutral'}>{provider.hasApiKey ? 'stored (encrypted)' : capability?.requiresApiKey ? 'missing' : 'not required'}</Badge></dd></div>
                    <div><dt>Tool calling</dt><dd>{capability?.supportsTools ? 'supported' : 'text-only fallback'}</dd></div>
                    <div><dt>Execution</dt><dd>{capability?.local ? 'local / private' : 'remote API'}</dd></div>
                  </dl>
                  <div className="repo-actions">
                    <button className="btn btn-ghost btn-sm" disabled={testing === provider.id} onClick={() => test(provider)}>{testing === provider.id ? 'Testing…' : 'Test connection'}</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setEditing(provider)}>Configure</button>
                    {!provider.isDefault && provider.enabled && <button className="btn btn-ghost btn-sm" onClick={() => setDefault(provider)}>Make default</button>}
                    <button className="btn btn-ghost btn-sm danger-text" onClick={() => remove(provider)}>Delete</button>
                  </div>
                </Panel>
              );
            })}
          </div>
          <Panel title="Provider catalog" subtitle="Adapters compiled into this Shipyard build">
            <div className="catalog-list">
              {data.capabilities.map((capability: any) => (
                <div key={capability.kind}><div><strong>{capability.label}</strong><code>{capability.kind}</code></div><span>{capability.notes}</span><Badge tone={capability.local ? 'success' : 'neutral'}>{capability.local ? 'local' : 'hosted'}</Badge></div>
              ))}
            </div>
          </Panel>
        </>
      )}
      {editing && <ProviderForm provider={editing === 'new' ? null : editing} capabilities={data?.capabilities ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast('Provider saved', 'success'); void load(); }} />}
    </>
  );
}

function ProviderForm({ provider, capabilities, onClose, onSaved }: { provider: any | null; capabilities: any[]; onClose: () => void; onSaved: () => void }) {
  const initial = provider ?? { kind: 'openai', id: '', label: '', baseUrl: '', defaultModel: '', enabled: true };
  const [form, setForm] = useState<any>(initial);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const datalistId = `provider-models-${provider ? provider.id : 'new'}`;
  const loadModels = async () => {
    setLoadingModels(true); setModelsError(null);
    try {
      const result = await api('/providers/models', { method: 'POST', body: JSON.stringify({ kind: form.kind, baseUrl: form.baseUrl || null, defaultModel: form.defaultModel || undefined, providerId: provider?.id, apiKey: apiKey || undefined }) });
      setModels(result.models ?? []);
      if (!result.models?.length) setModelsError('No models returned. You can still type a model ID manually.');
    } catch (value) { setModelsError(`Could not load models: ${(value as Error).message}`); } finally { setLoadingModels(false); }
  };
  const capability = capabilities.find((entry) => entry.kind === form.kind);
  const update = (key: string, value: unknown) => setForm((current: any) => ({ ...current, [key]: value }));
  const changeKind = (kind: string) => {
    const next = capabilities.find((entry) => entry.kind === kind);
    setForm((current: any) => ({ ...current, kind, id: provider ? current.id : kind, label: provider ? current.label : next?.label ?? kind, baseUrl: next?.defaultBaseUrl ?? '', defaultModel: next?.defaultModel ?? '' }));
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      const body = { ...form, apiKey: apiKey || undefined };
      if (provider) await api(`/providers/${provider.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await api('/providers', { method: 'POST', body: JSON.stringify(body) });
      onSaved();
    } catch (value) { setError((value as Error).message); setBusy(false); }
  };
  return (
    <Modal title={provider ? `Configure ${provider.label}` : 'Add provider'} subtitle="Secrets are encrypted with AES-256-GCM before storage." onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Adapter"><select value={form.kind} disabled={Boolean(provider)} onChange={(event) => changeKind(event.target.value)}>{capabilities.map((entry) => <option key={entry.kind} value={entry.kind}>{entry.label}</option>)}</select></Field>
          <Field label="Provider ID" hint="Unique, stable identifier used by tasks."><input required disabled={Boolean(provider)} value={form.id} onChange={(event) => update('id', event.target.value)} placeholder="openai" /></Field>
          <Field label="Label"><input required value={form.label} onChange={(event) => update('label', event.target.value)} /></Field>
          <Field label="Default model" hint={modelsError ?? (models.length ? `${models.length} models loaded` : undefined)}><div className="model-field"><input required list={datalistId} value={form.defaultModel} onChange={(event) => update('defaultModel', event.target.value)} placeholder={capability?.defaultModel} /><datalist id={datalistId}>{models.map((model) => <option key={model} value={model} />)}</datalist><button type="button" className="btn btn-ghost btn-sm" disabled={loadingModels} onClick={() => void loadModels()}>{loadingModels ? 'Loading…' : 'Load models'}</button></div></Field>
          <Field label="Base URL" hint={capability?.requiresBaseUrl ? 'Required for this adapter.' : 'Leave empty to use the adapter default.'}><input value={form.baseUrl ?? ''} onChange={(event) => update('baseUrl', event.target.value || null)} placeholder={capability?.defaultBaseUrl ?? ''} /></Field>
          <Field label="API key" hint={provider?.hasApiKey ? 'A key is stored. Leave blank to keep it.' : capability?.requiresApiKey ? 'Required.' : 'Not required for this adapter.'}><input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={provider?.hasApiKey ? '•••••••• (unchanged)' : ''} /></Field>
        </div>
        {capability && <div className="adapter-note"><Icon name="shield" size={15} /><span>{capability.notes}{capability.requiresBaseUrl ? ' A base URL is required.' : ''}</span></div>}
        <label className="check-inline"><input type="checkbox" checked={Boolean(form.enabled)} onChange={(event) => update('enabled', event.target.checked)} />Enabled for task execution</label>
        <ErrorBanner error={error} />
        <div className="modal-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save provider'}</button></div>
      </form>
    </Modal>
  );
}
