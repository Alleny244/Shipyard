import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useToast } from '../App';
import { Badge, Empty, ErrorBanner, Field, Icon, Modal, PageHeader, Panel, Spinner } from '../components/ui';
import { Markdown } from '../components/Markdown';

export function Skills() {
  const [catalog, setCatalog] = useState<any>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<any>(null);
  const [importing, setImporting] = useState(false);
  const [validation, setValidation] = useState<any>(null);
  const { toast } = useToast();

  const load = async () => {
    try { setCatalog(await api('/skills')); setError(null); } catch (value) { setError((value as Error).message); }
  };
  useEffect(() => { void load(); }, []);

  const skills = useMemo(() => {
    if (!catalog) return [];
    const token = query.toLowerCase();
    return catalog.skills.filter((skill: any) => (!category || skill.category === category) && (!token || `${skill.name} ${skill.description} ${skill.tags?.join(' ')}`.toLowerCase().includes(token)));
  }, [catalog, query, category]);

  const toggle = async (skill: any) => {
    setBusy(skill.name);
    try {
      await api(`/skills/${skill.name}/${skill.enabled ? 'disable' : 'enable'}`, { method: 'POST', body: '{}' });
      toast(`${skill.enabled ? 'Disabled' : 'Enabled'} ${skill.name}`, 'success');
      await load();
      if (selected?.name === skill.name) setSelected(await api(`/skills/${skill.name}`));
    } catch (value) { setError((value as Error).message); } finally { setBusy(null); }
  };

  const validate = async () => {
    try { setValidation(await api('/skills/validate', { method: 'POST', body: '{}' })); } catch (value) { setError((value as Error).message); }
  };

  return (
    <>
      <PageHeader
        title="Agent Skills"
        subtitle="Portable SKILL.md playbooks selected per task, step and role."
        actions={<><button className="btn btn-ghost" onClick={validate}><Icon name="check" size={15} />Validate</button><button className="btn btn-primary" onClick={() => setImporting(true)}><Icon name="plus" size={16} />Import skill</button></>}
      />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {!catalog ? <Spinner label="Loading skills…" /> : (
        <>
          <div className="toolbar">
            <div className="search-box"><Icon name="search" size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search skills, tags, capabilities…" /></div>
            <div className="filter-chips">
              <button className={`chip ${!category ? 'active' : ''}`} onClick={() => setCategory('')}>All {catalog.skills.length}</button>
              {catalog.categories.map((entry: any) => <button key={entry.category} className={`chip ${category === entry.category ? 'active' : ''}`} onClick={() => setCategory(entry.category)}>{entry.category} {entry.count}</button>)}
            </div>
          </div>
          {validation && (
            <Panel title="Validation" subtitle={`${validation.results.filter((entry: any) => entry.valid).length}/${validation.results.length} valid`} actions={<button className="icon-btn" onClick={() => setValidation(null)}><Icon name="x" size={16} /></button>}>
              <div className="validation-results">
                {validation.results.map((entry: any) => <div key={entry.path}><Badge tone={entry.valid ? 'success' : 'danger'}>{entry.valid ? 'valid' : 'invalid'}</Badge><code>{entry.path}</code>{entry.errors?.map((message: string, index: number) => <span key={index} className="validation-error">{message}</span>)}</div>)}
              </div>
            </Panel>
          )}
          {skills.length === 0 ? <Empty title="No skills match" icon="skills">Adjust the search or import your own skill directory.</Empty> : (
            <div className="skill-grid">
              {skills.map((skill: any) => (
                <div key={skill.name} className={`skill-card ${skill.enabled ? '' : 'disabled'}`}>
                  <div className="skill-top"><span className="skill-icon"><Icon name="skills" size={18} /></span><div className="skill-badges"><Badge>{skill.category}</Badge><Badge tone={skill.source === 'builtin' ? 'info' : 'success'}>{skill.source}</Badge></div></div>
                  <button className="skill-name" onClick={async () => setSelected(await api(`/skills/${skill.name}`))}><strong>{skill.name}</strong><span>v{skill.version}</span></button>
                  <p>{skill.description}</p>
                  <div className="skill-tags">{skill.tags?.slice(0, 4).map((tag: string) => <span key={tag}>{tag}</span>)}</div>
                  <div className="skill-foot">
                    <span className="muted">{skill.allowedTools?.length ?? 0} tools</span>
                    <button className={`switch ${skill.enabled ? 'on' : ''}`} disabled={busy === skill.name} onClick={() => toggle(skill)} aria-label={`${skill.enabled ? 'Disable' : 'Enable'} ${skill.name}`}><span /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {selected && <Modal title={selected.name} subtitle={`${selected.category} · v${selected.version} · ${selected.source}`} onClose={() => setSelected(null)} wide><div className="skill-detail"><Markdown text={selected.body} /></div></Modal>}
      {importing && <ImportSkill onClose={() => setImporting(false)} onImported={() => { setImporting(false); toast('Skill imported', 'success'); void load(); }} />}
    </>
  );
}

function ImportSkill({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [mode, setMode] = useState<'path' | 'content'>('path');
  const [path, setPath] = useState('');
  const [content, setContent] = useState('---\nname: my-skill\ndescription: Short description of when to use this skill.\nversion: 1.0.0\ncategory: development\ntags: [custom]\n---\n\n# My skill\n\nInstructions for the agent.\n');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null);
    try { await api('/skills/import', { method: 'POST', body: JSON.stringify(mode === 'path' ? { path, overwrite } : { content, files: [], overwrite }) }); onImported(); } catch (value) { setError((value as Error).message); setBusy(false); }
  };
  return (
    <Modal title="Import Agent Skill" subtitle="Skills are validated against the Agent Skills specification before installation." onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        <div className="segmented"><button type="button" className={mode === 'path' ? 'active' : ''} onClick={() => setMode('path')}>From server path</button><button type="button" className={mode === 'content' ? 'active' : ''} onClick={() => setMode('content')}>Paste SKILL.md</button></div>
        {mode === 'path' ? <Field label="Skill directory or SKILL.md path" hint="Read on the Shipyard host; imported into the external skills directory."><input required value={path} onChange={(event) => setPath(event.target.value)} placeholder="/home/me/skills/my-skill" /></Field> : <Field label="SKILL.md"><textarea rows={16} className="mono" value={content} onChange={(event) => setContent(event.target.value)} /></Field>}
        <label className="check-inline"><input type="checkbox" checked={overwrite} onChange={(event) => setOverwrite(event.target.checked)} />Overwrite an existing skill with the same name</label>
        <ErrorBanner error={error} />
        <div className="modal-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>{busy ? 'Importing…' : 'Import skill'}</button></div>
      </form>
    </Modal>
  );
}
