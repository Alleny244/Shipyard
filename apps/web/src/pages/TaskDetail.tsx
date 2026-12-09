import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, eventUrl, formatDate, formatDuration, formatNumber } from '../api';
import { useToast } from '../App';
import { Badge, Empty, ErrorBanner, Icon, Modal, Panel, Progress, Spinner, statusTone } from '../components/ui';
import { Markdown } from '../components/Markdown';

const PHASES = ['queued', 'classifying', 'exploring', 'requirements', 'planning', 'implementing', 'testing', 'reviewing', 'resolving', 'validating', 'delivering', 'done'];
const ACTIVE = new Set(['queued', 'running']);

export function TaskDetail() {
  const { id } = useParams();
  const [task, setTask] = useState<any>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [artifact, setArtifact] = useState<any>(null);
  const [testReport, setTestReport] = useState<any>(null);
  const [fileChanges, setFileChanges] = useState<{ baseBranch: string; files: { path: string; additions: number; deletions: number }[] } | null>(null);
  const [fileDiffs, setFileDiffs] = useState<Record<string, string | null>>({});
  const seen = useRef(new Set<number>());
  const { toast } = useToast();

  const load = async () => {
    try {
      const value = await api(`/tasks/${id}`);
      setTask(value);
      setEvents((current) => mergeEvents(current, value.events ?? []));
      setError(null);
    } catch (value) {
      setError((value as Error).message);
    }
  };

  useEffect(() => { setTask(null); setEvents([]); seen.current.clear(); void load(); }, [id]);

  useEffect(() => {
    if (!task || !ACTIVE.has(task.status)) return;
    const timer = setInterval(load, 2500);
    return () => clearInterval(timer);
  }, [task?.status, id]);

  useEffect(() => {
    if (!task || !ACTIVE.has(task.status)) return;
    const source = new EventSource(eventUrl(`/tasks/${id}/stream?after=0`));
    source.addEventListener('shipyard', (message) => {
      const event = JSON.parse((message as MessageEvent).data);
      if (event.type === 'stream.ready') return;
      setEvents((current) => mergeEvents(current, [event]));
      if (['task.completed', 'task.failed', 'task.cancelled', 'plan.created', 'task.status'].includes(event.type)) void load();
    });
    return () => source.close();
  }, [task?.status, id]);

  useEffect(() => {
    const testArtifact = task?.artifacts?.find((item: any) => item.kind === 'test');
    if (!testArtifact) { setTestReport(null); return; }
    api(`/tasks/${id}/artifacts/${testArtifact.id}`).then((value) => setTestReport(JSON.parse(value.content))).catch(() => setTestReport(null));
  }, [task?.artifacts?.length, id]);

  // File changes vs. the base branch. Loaded once a workspace+branch exists; refreshed on completion.
  const hasBranch = Boolean(task?.workspacePath && task?.branch);
  useEffect(() => {
    if (!hasBranch) { setFileChanges(null); return; }
    api(`/tasks/${id}/diff`).then(setFileChanges).catch(() => setFileChanges(null));
  }, [hasBranch, task?.status, id]);

  const loadFileDiff = async (path: string) => {
    if (path in fileDiffs) return;
    setFileDiffs((current) => ({ ...current, [path]: null }));
    try {
      const value = await api(`/tasks/${id}/diff?file=${encodeURIComponent(path)}`);
      setFileDiffs((current) => ({ ...current, [path]: value.diff || '(no diff content)' }));
    } catch {
      setFileDiffs((current) => ({ ...current, [path]: '(failed to load diff)' }));
    }
  };

  const action = async (path: string, body: unknown, label: string) => {
    setBusy(label);
    setError(null);
    try {
      await api(`/tasks/${id}/${path}`, { method: 'POST', body: JSON.stringify(body) });
      toast(`${label} requested`, 'success');
      await load();
    } catch (value) {
      setError((value as Error).message);
      toast((value as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const openArtifact = async (item: any) => {
    try { setArtifact(await api(`/tasks/${id}/artifacts/${item.id}`)); } catch (value) { toast((value as Error).message, 'error'); }
  };

  const metrics = task?.metrics ?? {};
  const pending = task?.metadata?.pendingApproval;
  const phaseIndex = PHASES.indexOf(task?.phase);
  const orderedEvents = useMemo(() => [...events].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)).slice(-250), [events]);

  if (!task) return error ? <ErrorBanner error={error} /> : <Spinner label="Loading task…" />;

  return (
    <>
      <Link to="/tasks" className="back-link"><Icon name="chevron" size={14} className="flip" />All tasks</Link>
      <div className="page-head task-head">
        <div>
          <div className="head-badges"><Badge tone={statusTone(task.status)} dot>{task.status.replace(/_/g, ' ')}</Badge><Badge>{task.type.replace(/_/g, ' ')}</Badge><span className="task-id">{task.id}</span></div>
          <h1>{task.title}</h1>
          <p>{task.repositoryFullName ?? task.repositoryId ?? 'No repository'} · created {formatDate(task.createdAt)}</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => void load()}><Icon name="refresh" size={15} />Refresh</button>
          {task.status === 'queued' && <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => action('run', {}, 'Start')}><Icon name="play" size={15} />Start</button>}
          {pending && <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => action('approve', { kind: pending, by: 'web' }, `Approve ${pending}`)}><Icon name="check" size={15} />Approve {pending}</button>}
          {ACTIVE.has(task.status) && <button className="btn btn-danger btn-sm" disabled={Boolean(busy)} onClick={() => action('cancel', {}, 'Cancel')}><Icon name="x" size={15} />Cancel</button>}
          {task.status === 'failed' && <button className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => action('run', {}, 'Retry')}><Icon name="refresh" size={15} />Retry</button>}
        </div>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError(null)} />
      {pending && (
        <div className="approval-banner">
          <div className="approval-icon"><Icon name={pending === 'delivery' ? 'external' : 'check'} size={20} /></div>
          <div>
            <strong>{pending === 'plan' ? 'Plan awaiting your approval' : 'Delivery awaiting your approval'}</strong>
            <p>{pending === 'plan' ? 'Review the steps, risks and validation plan below. Execution starts after approval.' : 'Validation passed. Approve to push the branch' + (task.autoCreatePr ? ' and open a pull request.' : '.')}</p>
          </div>
          <button className="btn btn-primary" disabled={Boolean(busy)} onClick={() => action('approve', { kind: pending, by: 'web' }, `Approve ${pending}`)}>{busy ? 'Approving…' : 'Approve'}</button>
        </div>
      )}

      <div className="phase-strip">
        {PHASES.map((phase, index) => {
          const done = phaseIndex > index || task.status === 'completed';
          const current = phaseIndex === index && task.status !== 'completed';
          return <div key={phase} className={`phase ${done ? 'done' : ''} ${current ? 'current' : ''}`}><span>{done ? <Icon name="check" size={11} /> : index + 1}</span><small>{phase}</small></div>;
        })}
      </div>

      <div className="detail-grid">
        <div className="detail-main">
          <Panel title="Summary" subtitle={task.summary ? undefined : 'The final report appears after the pipeline completes.'}>
            {task.summary ? <Markdown text={task.summary} /> : <p className="muted">No summary yet. Progress: {task.phase}.</p>}
            {task.error && <div className="task-error"><Icon name="warning" size={17} /><div><strong>Task failed</strong><pre>{task.error}</pre></div></div>}
          </Panel>

          <Panel title="Execution plan" subtitle={task.plan ? task.plan.summary : 'The architect will produce a plan after exploration.'} actions={task.plan?.approvedAt ? <Badge tone="success">approved</Badge> : task.plan ? <Badge tone="warning">pending approval</Badge> : null}>
            {!task.plan ? <Empty title="No plan yet" icon="code">The plan is generated deterministically from repository context and model output.</Empty> : (
              <>
                <Markdown text={task.plan.summary} />
                <div className="steps">
                  {task.plan.steps.map((step: any) => (
                    <div key={step.index} className={`step step-${step.status ?? 'pending'}`}>
                      <div className="step-index">{step.status === 'completed' ? <Icon name="check" size={13} /> : step.index + 1}</div>
                      <div className="step-body">
                        <div className="step-title"><strong>{step.title}</strong><Badge tone="neutral">{step.agentRole}</Badge>{step.status && <Badge tone={statusTone(step.status === 'completed' ? 'completed' : step.status === 'failed' ? 'failed' : 'running')}>{step.status}</Badge>}</div>
                        <p>{step.description}</p>
                        {step.skills?.length > 0 && <div className="skill-tags">{step.skills.map((skill: string) => <span key={skill}>{skill}</span>)}</div>}
                        {step.result && <details><summary>Result</summary><pre>{step.result}</pre></details>}
                      </div>
                    </div>
                  ))}
                </div>
                {task.plan.risks?.length > 0 && <div className="risk-list"><h4>Risks</h4>{task.plan.risks.map((risk: string, index: number) => <p key={index}><Icon name="warning" size={14} />{risk}</p>)}</div>}
                {task.plan.validation && (
                  <div className="validation-box">
                    <h4>Validation</h4>
                    <code>{task.plan.validation.commands?.join(' && ') || 'No commands detected'}</code>
                    <ul>{task.plan.validation.criteria?.map((criterion: string, index: number) => <li key={index}>{criterion}</li>)}</ul>
                  </div>
                )}
              </>
            )}
          </Panel>

          {testReport && (
            <Panel title="Validation results" subtitle={`${testReport.suites?.filter((suite: any) => suite.status !== 'skipped').length ?? 0} executed · ${testReport.suites?.filter((suite: any) => suite.status === 'skipped').length ?? 0} skipped`} actions={<Badge tone={testReport.status === 'passed' ? 'success' : testReport.status === 'failed' ? 'danger' : 'warning'}>{testReport.status}</Badge>}>
              <div className="suite-list">
                {testReport.suites?.map((suite: any, index: number) => (
                  <div key={index} className={`suite ${suite.status === 'passed' ? 'ok' : 'bad'}`}>
                    <div><code>{suite.command}</code><span>{suite.status} · {formatDuration(suite.durationMs)} · {suite.counts?.passed ?? 0} passed, {suite.counts?.failed ?? 0} failed</span></div>
                    <Badge tone={suite.status === 'passed' ? 'success' : suite.status === 'failed' ? 'danger' : 'warning'}>{suite.exitCode ?? suite.status}</Badge>
                    {suite.status !== 'passed' && suite.output && <pre>{suite.output.slice(-4000)}</pre>}
                  </div>
                ))}
              </div>
            </Panel>
          )}

          <Panel title="Review findings" subtitle="Deterministic security scan plus reviewer analysis" actions={task.findings?.length ? <Badge tone={task.findings.some((finding: any) => finding.severity === 'critical' || finding.severity === 'high') ? 'warning' : 'success'}>{task.findings.length}</Badge> : null}>
            {!task.findings?.length ? <Empty title="No findings recorded" icon="shield">Findings appear after the review phase.</Empty> : (
              <div className="findings">
                {task.findings.map((finding: any, index: number) => (
                  <div key={finding.id ?? index} className="finding">
                    <Badge tone={finding.severity === 'critical' || finding.severity === 'high' ? 'danger' : finding.severity === 'medium' ? 'warning' : 'info'}>{finding.severity}</Badge>
                    <div><strong>{finding.title}</strong><p>{finding.description}</p>{finding.file && <code>{finding.file}{finding.line ? `:${finding.line}` : ''}</code>}<span>Source: {finding.source ?? 'reviewer'} · {finding.status ?? 'open'}</span></div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="File changes" subtitle={fileChanges ? `vs ${fileChanges.baseBranch}` : 'Changes appear once the task branch exists'} actions={fileChanges ? <span className="log-count">{fileChanges.files.length} file{fileChanges.files.length === 1 ? '' : 's'}</span> : null}>
            {!fileChanges ? <p className="muted">No branch yet — file changes will appear once implementation starts.</p>
              : fileChanges.files.length === 0 ? <p className="muted">No changes yet.</p>
              : (
                <div className="diff-files">
                  {fileChanges.files.map((file) => (
                    <div key={file.path} className="diff-file">
                      <button className="diff-file-header" onClick={() => void loadFileDiff(file.path)}>
                        <Icon name="chevron" size={14} />
                        <code>{file.path}</code>
                        <span className="diff-stat">
                          <span className="diff-add">+{file.additions}</span>
                          <span className="diff-del">−{file.deletions}</span>
                        </span>
                      </button>
                      {fileDiffs[file.path] !== undefined && (
                        <pre className="diff-content">{fileDiffs[file.path] ?? 'Loading diff…'}</pre>
                      )}
                    </div>
                  ))}
                </div>
              )}
          </Panel>

          <Panel title="Execution log" subtitle="Persisted events, newest last" actions={<span className="log-count">{orderedEvents.length} events</span>}>
            <div className="event-log">
              {orderedEvents.length === 0 ? <p className="muted">No events yet.</p> : orderedEvents.map((event, index) => (
                <div key={`${event.seq ?? index}-${event.ts}`} className={`event event-${event.level ?? 'info'}`}>
                  <span className="event-time">{new Date(event.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                  <span className="event-type">{event.type}</span>
                  <span className="event-message">{event.message}</span>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        <aside className="detail-side">
          <Panel title="Delivery">
            <dl className="meta-list">
              <div><dt>Repository</dt><dd>{task.repositoryId ? <Link to="/repositories">{task.repositoryFullName ?? task.repositoryId}</Link> : '—'}</dd></div>
              <div><dt>Base branch</dt><dd><code>{task.baseBranch}</code></dd></div>
              <div><dt>Work branch</dt><dd>{task.branch ? <code>{task.branch}</code> : '—'}</dd></div>
              <div><dt>Autonomy</dt><dd><Badge tone={task.autonomy === 'autonomous' ? 'info' : 'neutral'}>{task.autonomy}</Badge></dd></div>
              <div><dt>Provider</dt><dd><code>{task.providerId}/{task.model}</code></dd></div>
              <div><dt>Approvals</dt><dd>{task.plan?.approvedAt ? 'plan ✓' : 'plan pending'} · {task.metadata?.deliveryApprovedBy ? 'delivery ✓' : 'delivery pending'}</dd></div>
            </dl>
            {task.pr && <a className="pr-card" href={task.pr.url} target="_blank" rel="noreferrer"><Icon name="external" size={17} /><div><strong>#{task.pr.number} {task.pr.title}</strong><span>{task.pr.draft ? 'Draft pull request' : 'Pull request'}</span></div></a>}
          </Panel>

          <Panel title="Metrics">
            <div className="metric-grid">
              <div><strong>{formatNumber(metrics.agentRuns)}</strong><span>agent runs</span></div>
              <div><strong>{formatNumber(metrics.toolCalls)}</strong><span>tool calls</span></div>
              <div><strong>{formatNumber(metrics.commands)}</strong><span>commands</span></div>
              <div><strong>{formatDuration(metrics.durationMs)}</strong><span>duration</span></div>
              <div><strong>{formatNumber(metrics.inputTokens)}</strong><span>input tokens</span></div>
              <div><strong>{formatNumber(metrics.outputTokens)}</strong><span>output tokens</span></div>
            </div>
            <div className="metric-progress"><span>Steps</span><Progress value={metrics.stepsCompleted} total={Math.max(metrics.stepsTotal, 1)} tone="success" /></div>
            <div className="metric-progress"><span>Tests</span><Progress value={metrics.testsPassed} total={Math.max(metrics.testsPassed + metrics.testsFailed, 1)} tone="success" /></div>
            <div className="test-counts"><span className="pass">{metrics.testsPassed} passed</span><span className="fail">{metrics.testsFailed} failed</span></div>
          </Panel>

          <Panel title="Artifacts" actions={<span className="log-count">{task.artifacts?.length ?? 0}</span>}>
            {!task.artifacts?.length ? <p className="muted">No artifacts yet.</p> : (
              <div className="artifact-list">
                {task.artifacts.map((item: any) => (
                  <button key={item.id} onClick={() => openArtifact(item)}>
                    <Icon name={item.kind === 'test' ? 'terminal' : item.kind === 'security' ? 'shield' : 'code'} size={15} />
                    <span><strong>{item.name}</strong><small>{item.kind} · {formatNumber(item.size)} bytes</small></span>
                    <Icon name="chevron" size={14} />
                  </button>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Agent runs" actions={<span className="log-count">{task.runs?.length ?? 0}</span>}>
            {!task.runs?.length ? <p className="muted">No agent runs yet.</p> : (
              <div className="run-list">
                {task.runs.map((run: any) => (
                  <div key={run.id}><Badge tone={run.status === 'completed' ? 'success' : run.status === 'failed' ? 'danger' : 'info'}>{run.role}</Badge><span>{run.iterations ?? 0} turns · {formatDuration(run.finishedAt ? new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime() : null)}</span></div>
                ))}
              </div>
            )}
          </Panel>
        </aside>
      </div>

      {artifact && <Modal title={artifact.name} subtitle={artifact.kind} onClose={() => setArtifact(null)} wide><pre className="artifact-content">{artifact.content}</pre></Modal>}
    </>
  );
}

function mergeEvents(current: any[], incoming: any[]): any[] {
  const bySeq = new Map<number, any>();
  for (const event of current) if (typeof event.seq === 'number') bySeq.set(event.seq, event);
  for (const event of incoming) if (typeof event.seq === 'number') bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}
