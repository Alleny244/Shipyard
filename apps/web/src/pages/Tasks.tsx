import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, formatDate } from '../api';
import { useToast } from '../App';
import { Badge, Empty, ErrorBanner, Field, Icon, Modal, PageHeader, Panel, Spinner, statusTone } from '../components/ui';

const TYPES = ['auto', 'bug_fix', 'feature', 'enhancement', 'refactor', 'tech_debt', 'test', 'ci_failure', 'dependency', 'security', 'documentation', 'performance', 'cross_repo', 'release'];
const STATUSES = ['queued', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled'];

export function Tasks() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [tasks, setTasks] = useState<any[] | null>(null);
  const [repositories, setRepositories] = useState<any[]>([]);
  const [status, setStatus] = useState(searchParams.get('status') ?? '');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const showNew = searchParams.get('new') === '1';
  const navigate = useNavigate();
  const { toast } = useToast();

  const load = async () => {
    try {
      const query = new URLSearchParams({ limit: '200' });
      if (status) query.set('status', status);
      if (search) query.set('search', search);
      setTasks(await api(`/tasks?${query}`));
      setError(null);
    } catch (value) {
      setError((value as Error).message);
    }
  };

  useEffect(() => { void load(); }, [status, search]);
  useEffect(() => { api('/repositories').then(setRepositories).catch(() => undefined); }, []);

  const closeNew = () => { const next = new URLSearchParams(searchParams); next.delete('new'); setSearchParams(next); };

  return (
    <>
      <PageHeader
        title="Tasks"
        subtitle="Every unit of autonomous work, from classification through delivery."
        actions={<button className="btn btn-primary" onClick={() => setSearchParams({ new: '1' })}><Icon name="plus" size={16} />New task</button>}
      />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="toolbar">
        <div className="search-box"><Icon name="search" size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title or description…" /></div>
        <div className="filter-chips">
          <button className={`chip ${!status ? 'active' : ''}`} onClick={() => setStatus('')}>All</button>
          {STATUSES.map((value) => <button key={value} className={`chip ${status === value ? 'active' : ''}`} onClick={() => setStatus(value)}>{value.replace(/_/g, ' ')}</button>)}
        </div>
      </div>

      {!tasks ? <Spinner label="Loading tasks…" /> : tasks.length === 0 ? (
        <Empty title="No tasks match" icon="tasks" action={<button className="btn btn-primary btn-sm" onClick={() => setSearchParams({ new: '1' })}>Create a task</button>}>
          Shipyard works best with a concrete issue, expected behavior and validation criteria.
        </Empty>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Task</th><th>Repository</th><th>Type</th><th>Status</th><th>Phase</th><th>Updated</th><th /></tr></thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.id} onClick={() => navigate(`/tasks/${task.id}`)} className="clickable">
                  <td><Link to={`/tasks/${task.id}`} className="cell-title" onClick={(event) => event.stopPropagation()}>{task.title}</Link><small>{task.id}</small></td>
                  <td>{repositories.find((repo) => repo.id === task.repositoryId)?.fullName ?? task.repositoryId ?? '—'}</td>
                  <td><code>{task.type}</code></td>
                  <td><Badge tone={statusTone(task.status)} dot>{task.status.replace(/_/g, ' ')}</Badge></td>
                  <td className="muted">{task.phase}</td>
                  <td className="muted">{formatDate(task.updatedAt)}</td>
                  <td><Icon name="chevron" size={16} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showNew && <NewTask repositories={repositories} onClose={closeNew} onCreated={(task) => { toast('Task created', 'success'); closeNew(); navigate(`/tasks/${task.id}`); }} />}
    </>
  );
}

function NewTask({ repositories, onClose, onCreated }: { repositories: any[]; onClose: () => void; onCreated: (task: any) => void }) {
  const [form, setForm] = useState({ repositoryId: '', title: '', description: '', issueUrl: '', type: 'auto', autonomy: 'supervised', baseBranch: '', autoPush: false, autoCreatePr: false, run: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = (key: string, value: unknown) => setForm((current) => ({ ...current, [key]: value }));
  const selected = repositories.find((repo) => repo.id === form.repositoryId);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!form.issueUrl && (!form.title.trim() || !form.description.trim())) {
        throw new Error('Provide a title and description, or an issue URL to read them from.');
      }
      const task = await api('/tasks', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          issueUrl: form.issueUrl.trim() || undefined,
          type: form.type === 'auto' ? undefined : form.type,
          baseBranch: form.baseBranch || selected?.defaultBranch || 'main',
        }),
      });
      onCreated(task);
    } catch (value) {
      setError((value as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title="New task" subtitle="Describe the outcome; Shipyard classifies, plans and executes it." onClose={onClose} wide>
      <form onSubmit={submit} className="form">
        <Field label="Repository">
          <select value={form.repositoryId} onChange={(event) => update('repositoryId', event.target.value)}>
            <option value="">No repository (analysis only)</option>
            {repositories.map((repo) => <option key={repo.id} value={repo.id}>{repo.fullName}</option>)}
          </select>
        </Field>
        <Field label="Issue or pull request URL" hint="Optional. Shipyard fetches the issue body and comments (GitHub, GitLab, or any public page) and uses them as the task context.">
          <input value={form.issueUrl} onChange={(event) => update('issueUrl', event.target.value)} placeholder="https://github.com/theforeman/foreman/issues/1234" />
        </Field>
        <Field label="Title" hint={form.issueUrl ? 'Optional — the fetched issue title is used when empty.' : undefined}>
          <input required={!form.issueUrl} minLength={3} value={form.title} onChange={(event) => update('title', event.target.value)} placeholder="Fix empty cart total returning NaN" />
        </Field>
        <Field label="Description" hint={form.issueUrl ? 'Optional — appended after the fetched issue context.' : 'Include observed behavior, expected behavior and how to verify.'}>
          <textarea required={!form.issueUrl} rows={7} value={form.description} onChange={(event) => update('description', event.target.value)} placeholder={'An empty cart crashes with...\n\nExpected: total([]) returns 0.\nValidation: add a regression test.'} />
        </Field>
        <div className="form-grid">
          <Field label="Task type" hint="Auto uses deterministic classification from the title and description.">
            <select value={form.type} onChange={(event) => update('type', event.target.value)}>{TYPES.map((type) => <option key={type} value={type}>{type.replace(/_/g, ' ')}</option>)}</select>
          </Field>
          <Field label="Autonomy">
            <select value={form.autonomy} onChange={(event) => update('autonomy', event.target.value)}>
              <option value="assisted">Assisted — approve plan and delivery</option>
              <option value="supervised">Supervised — approve plan and delivery</option>
              <option value="autonomous">Autonomous — only policy gates</option>
            </select>
          </Field>
          <Field label="Base branch">
            <input value={form.baseBranch} onChange={(event) => update('baseBranch', event.target.value)} placeholder={selected?.defaultBranch ?? 'main'} />
          </Field>
        </div>
        <div className="check-row">
          <label><input type="checkbox" checked={form.autoPush} onChange={(event) => update('autoPush', event.target.checked)} />Push branch after validation</label>
          <label><input type="checkbox" checked={form.autoCreatePr} onChange={(event) => update('autoCreatePr', event.target.checked)} />Open pull request</label>
          <label><input type="checkbox" checked={form.run} onChange={(event) => update('run', event.target.checked)} />Start immediately</label>
        </div>
        <ErrorBanner error={error} />
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : form.run ? 'Create & start' : 'Create task'}</button>
        </div>
      </form>
    </Modal>
  );
}
