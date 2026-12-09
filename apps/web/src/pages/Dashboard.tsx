import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatDate, formatNumber } from '../api';
import { Badge, Empty, Icon, PageHeader, Panel, Progress, Spinner, Stat, statusTone } from '../components/ui';

export function Dashboard() {
  const [stats, setStats] = useState<any>(null);
  const [tasks, setTasks] = useState<any[]>([]);
  const [proposals, setProposals] = useState<any[]>([]);
  const [health, setHealth] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [statsValue, taskValue, proposalValue, healthValue] = await Promise.all([
          api('/stats'),
          api('/tasks?limit=6'),
          api('/proposals?status=proposed&limit=6'),
          api('/health'),
        ]);
        if (cancelled) return;
        setStats(statsValue);
        setTasks(taskValue);
        setProposals(proposalValue);
        setHealth(healthValue);
        setError(null);
      } catch (value) {
        if (!cancelled) setError((value as Error).message);
      }
    };
    void load();
    const timer = setInterval(load, 8000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  if (!stats) return <Spinner label="Loading control plane…" />;

  const successRate = Math.round((stats.successRate ?? 0) * 100);
  return (
    <>
      <PageHeader
        title="Overview"
        subtitle="Autonomous delivery across your repositories — plan, implement, test, review, ship."
        actions={<Link className="btn btn-primary" to="/tasks?new=1"><Icon name="plus" size={16} />New task</Link>}
      />

      {error && <div className="error-banner"><Icon name="warning" size={18} />{error}</div>}

      <div className="stats-grid">
        <Stat label="Tasks" value={formatNumber(stats.tasks.total)} hint={`${stats.tasks.running} running · ${stats.tasks.awaitingApproval} awaiting approval`} icon="tasks" />
        <Stat label="Success rate" value={`${successRate}%`} hint={`${formatNumber(stats.tasks.completed)} completed · ${formatNumber(stats.tasks.failed)} failed`} tone={successRate >= 70 ? 'success' : 'warning'} icon="check" />
        <Stat label="Autonomous runs" value={formatNumber(stats.agentRuns)} hint={`${formatNumber(stats.toolCalls)} tool calls`} icon="code" />
        <Stat label="Repositories" value={formatNumber(stats.repositories)} hint={`${formatNumber(stats.proposals.open)} open proposals`} icon="repos" />
      </div>

      <div className="grid-2">
        <Panel
          title="Recent tasks"
          subtitle="Latest activity across all repositories"
          actions={<Link className="btn btn-ghost btn-sm" to="/tasks">View all<Icon name="chevron" size={14} /></Link>}
        >
          {tasks.length === 0 ? (
            <Empty title="No tasks yet" icon="tasks" action={<Link to="/tasks?new=1" className="btn btn-primary btn-sm">Create the first task</Link>}>
              Describe an issue or feature and Shipyard will plan, implement and validate it.
            </Empty>
          ) : (
            <div className="task-list">
              {tasks.map((task) => (
                <Link key={task.id} to={`/tasks/${task.id}`} className="task-row">
                  <div className={`task-glyph glyph-${statusTone(task.status)}`}><Icon name={task.status === 'completed' ? 'check' : task.status === 'failed' ? 'x' : 'code'} size={15} /></div>
                  <div className="task-row-main">
                    <strong>{task.title}</strong>
                    <span>{task.repositoryName ?? task.repositoryId ?? 'no repository'} · {formatDate(task.updatedAt)}</span>
                  </div>
                  <Badge tone={statusTone(task.status)} dot>{task.status.replace(/_/g, ' ')}</Badge>
                </Link>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          title="Proactive proposals"
          subtitle="Deterministic findings that deserve a task"
          actions={<Link className="btn btn-ghost btn-sm" to="/proposals">Review<Icon name="chevron" size={14} /></Link>}
        >
          {proposals.length === 0 ? (
            <Empty title="No proposals" icon="proposals">Analyze a repository to surface TODOs, security findings and test-health gaps.</Empty>
          ) : (
            <div className="proposal-list">
              {proposals.map((proposal) => (
                <Link key={proposal.id} to="/proposals" className="proposal-row">
                  <Badge tone={proposal.priority === 'critical' || proposal.priority === 'high' ? 'warning' : 'info'}>{proposal.priority}</Badge>
                  <div><strong>{proposal.title}</strong><span>{proposal.detector.replace(/-/g, ' ')} · {formatDate(proposal.createdAt)}</span></div>
                </Link>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <div className="grid-2 lower">
        <Panel title="Delivery health" subtitle="Last 30 days of pipeline outcomes">
          <div className="outcomes">
            <div>
              <span className="outcome-label">Completion</span>
              <Progress value={stats.tasks.completed} total={Math.max(stats.tasks.total, 1)} tone="success" />
            </div>
            <div>
              <span className="outcome-label">Autonomous share</span>
              <Progress value={stats.tasks.autonomous ?? 0} total={Math.max(stats.tasks.total, 1)} tone="info" />
            </div>
            <div className="outcome-grid">
              <div><strong>{formatNumber(stats.tests?.passed)}</strong><span>tests passed</span></div>
              <div><strong>{formatNumber(stats.tests?.failed)}</strong><span>tests failed</span></div>
              <div><strong>{formatNumber(stats.deliveries?.pullRequests)}</strong><span>pull requests</span></div>
            </div>
          </div>
        </Panel>
        <Panel title="Deployment" subtitle="Local control plane capabilities">
          <div className="deployment">
            <div><span>API</span><Badge tone={health?.ok ? 'success' : 'danger'} dot>{health?.ok ? 'healthy' : 'offline'}</Badge></div>
            <div><span>Version</span><code>{health?.version ?? '—'}</code></div>
            <div><span>Container runtime</span><Badge tone={health?.sandbox?.container ? 'success' : 'warning'}>{health?.sandbox?.container ? health.sandbox.runtime : 'not detected'}</Badge></div>
            <div><span>Data directory</span><code className="truncate">{health?.dataDir ?? '—'}</code></div>
            <div><span>Providers</span><code>{health?.providers?.filter((provider: any) => provider.enabled).length ?? 0} enabled</code></div>
            <div><span>Skills loaded</span><code>{health?.skills ?? 0}</code></div>
          </div>
        </Panel>
      </div>
    </>
  );
}
