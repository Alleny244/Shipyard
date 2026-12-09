import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, formatDate } from '../api';
import { useToast } from '../App';
import { Badge, Empty, ErrorBanner, Icon, PageHeader, Panel, Spinner, priorityTone } from '../components/ui';
import { Markdown } from '../components/Markdown';

export function Proposals() {
  const [proposals, setProposals] = useState<any[] | null>(null);
  const [status, setStatus] = useState('proposed');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const navigate = useNavigate();
  const { toast } = useToast();

  const load = async () => {
    try { setProposals(await api(`/proposals${status ? `?status=${status}` : ''}`)); setError(null); } catch (value) { setError((value as Error).message); }
  };
  useEffect(() => { setProposals(null); void load(); }, [status]);

  const act = async (proposal: any, action: 'accept' | 'dismiss') => {
    setBusy(proposal.id);
    try {
      if (action === 'accept') {
        const result = await api(`/proposals/${proposal.id}/accept`, { method: 'POST', body: '{}' });
        toast('Proposal accepted — task queued', 'success');
        navigate(`/tasks/${result.task.id}`);
      } else {
        await api(`/proposals/${proposal.id}/dismiss`, { method: 'POST', body: '{}' });
        toast('Proposal dismissed');
        await load();
      }
    } catch (value) { setError((value as Error).message); } finally { setBusy(null); }
  };

  return (
    <>
      <PageHeader title="Proposals" subtitle="Proactive, evidence-backed work discovered without a model or network call." actions={<div className="filter-chips">{[['proposed', 'Open'], ['accepted', 'Accepted'], ['dismissed', 'Dismissed'], ['', 'All']].map(([value, label]) => <button key={value || 'all'} className={`chip ${status === value ? 'active' : ''}`} onClick={() => setStatus(value)}>{label}</button>)}</div>} />
      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {!proposals ? <Spinner label="Loading proposals…" /> : proposals.length === 0 ? (
        <Empty title="No proposals" icon="proposals">Run “Discover” on a repository to scan for TODOs, security hotspots, missing tests, documentation gaps and risky dependency pins.</Empty>
      ) : (
        <div className="proposal-cards">
          {proposals.map((proposal) => (
            <Panel key={proposal.id} className="proposal-card">
              <div className="proposal-head">
                <Badge tone={priorityTone(proposal.priority)} dot>{proposal.priority}</Badge>
                <Badge>{proposal.detector}</Badge>
                <Badge tone={proposal.status === 'accepted' ? 'success' : proposal.status === 'dismissed' ? 'muted' : 'info'}>{proposal.status}</Badge>
                <span className="muted">{formatDate(proposal.createdAt)}</span>
              </div>
              <h3>{proposal.title}</h3>
              <Markdown text={proposal.description} />
              <details className="evidence"><summary><Icon name="terminal" size={14} />Evidence</summary><pre>{proposal.evidence}</pre></details>
              <div className="proposal-actions">
                <span className="muted">Suggested task type: <code>{proposal.taskType.replace(/_/g, ' ')}</code></span>
                {proposal.status === 'proposed' && <>
                  <button className="btn btn-ghost btn-sm" disabled={Boolean(busy)} onClick={() => act(proposal, 'dismiss')}>Dismiss</button>
                  <button className="btn btn-primary btn-sm" disabled={Boolean(busy)} onClick={() => act(proposal, 'accept')}><Icon name="plus" size={14} />{busy === proposal.id ? 'Creating…' : 'Accept as task'}</button>
                </>}
                {proposal.taskId && <button className="btn btn-ghost btn-sm" onClick={() => navigate(`/tasks/${proposal.taskId}`)}>View task<Icon name="chevron" size={14} /></button>}
              </div>
            </Panel>
          ))}
        </div>
      )}
    </>
  );
}
