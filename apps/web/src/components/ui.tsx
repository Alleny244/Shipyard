import type { ReactNode } from 'react';

const ICONS: Record<string, string> = {
  dashboard: 'M3 13h8V3H3v10Zm10 8h8V11h-8v10ZM3 21h8v-6H3v6Zm10-12h8V3h-8v6Z',
  tasks: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  repos: 'M6 3h12a2 2 0 0 1 2 2v14l-4-2-4 2-4-2-4 2V5a2 2 0 0 1 2-2Z',
  skills: 'M12 2 4 6v6c0 5 3.4 8.4 8 10 4.6-1.6 8-5 8-10V6l-8-4Zm-1 13-3-3 1.4-1.4L11 12.2l4.6-4.6L17 9l-6 6Z',
  providers: 'M4 7h16M4 12h16M4 17h10M17 14l3 3-3 3',
  proposals: 'M12 2a7 7 0 0 0-4 12.7V19h8v-4.3A7 7 0 0 0 12 2ZM9 22h6',
  settings: 'M12 15.5A3.5 3.5 0 1 0 12 8.5a3.5 3.5 0 0 0 0 7Zm8-3.5 1.7 1.3-1.5 2.6-2-.8a7 7 0 0 1-1.6 1l-.3 2.1h-3l-.3-2.1a7 7 0 0 1-1.6-1l-2 .8-1.5-2.6L4 12l-1.7-1.3 1.5-2.6 2 .8a7 7 0 0 1 1.6-1l.3-2.1h3l.3 2.1a7 7 0 0 1 1.6 1l2-.8 1.5 2.6L20 12Z',
  play: 'M8 5v14l11-7L8 5Z',
  refresh: 'M20 11a8 8 0 1 0-2.3 6.1M20 4v7h-7',
  check: 'M20 6 9 17l-5-5',
  x: 'M18 6 6 18M6 6l12 12',
  warning: 'M12 3 2 21h20L12 3Zm0 6v5m0 4h.01',
  plus: 'M12 5v14M5 12h14',
  search: 'M21 21l-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  chevron: 'm9 18 6-6-6-6',
  external: 'M14 3h7v7M21 3l-9 9M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5',
  branch: 'M6 3v12M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 0v3a4 4 0 0 1-4 4H6',
  clock: 'M12 7v5l3 3M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  shield: 'M12 2 4 6v6c0 5 3.4 8.4 8 10 4.6-1.6 8-5 8-10V6l-8-4Z',
  terminal: 'm4 7 5 5-5 5M11 19h9',
  code: 'm8 6-6 6 6 6M16 6l6 6-6 6',
};

export function Icon({ name, size = 18, className = '' }: { name: string; size?: number; className?: string }) {
  const path = ICONS[name] ?? ICONS.code;
  return (
    <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export function Badge({ children, tone = 'neutral', dot = false }: { children: ReactNode; tone?: string; dot?: boolean }) {
  return <span className={`badge badge-${tone}`}>{dot && <span className="badge-dot" />}{children}</span>;
}

export const statusTone = (status?: string): string => {
  switch (status) {
    case 'completed': return 'success';
    case 'running': return 'info';
    case 'awaiting_approval': return 'warning';
    case 'failed': return 'danger';
    case 'cancelled': return 'muted';
    case 'blocked': return 'warning';
    default: return 'neutral';
  }
};

export const priorityTone = (priority?: string): string => {
  switch (priority) {
    case 'critical': return 'danger';
    case 'high': return 'warning';
    case 'medium': return 'info';
    case 'low': return 'muted';
    default: return 'neutral';
  }
};

export function Stat({ label, value, hint, tone, icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: string; icon?: string }) {
  return (
    <div className={`stat ${tone ? `stat-${tone}` : ''}`}>
      <div className="stat-top">{icon && <span className="stat-icon"><Icon name={icon} size={17} /></span>}<span>{label}</span></div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function Empty({ title, children, icon = 'code', action }: { title: string; children?: ReactNode; icon?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon name={icon} size={28} /></div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return <div className="spinner-wrap"><span className="spinner" />{label && <span>{label}</span>}</div>;
}

export function ErrorBanner({ error, onDismiss }: { error: string | null; onDismiss?: () => void }) {
  if (!error) return null;
  return (
    <div className="error-banner" role="alert">
      <Icon name="warning" size={18} />
      <span>{error}</span>
      {onDismiss && <button className="icon-btn" onClick={onDismiss} aria-label="Dismiss"><Icon name="x" size={16} /></button>}
    </div>
  );
}

export function Panel({ title, subtitle, actions, children, className = '' }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <div className="panel-head">
          <div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
          {actions && <div className="panel-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}{hint && <small>{hint}</small>}</span>{children}</label>;
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="toggle-row">
      <span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="toggle" aria-hidden="true"><span /></span>
    </label>
  );
}

export function Progress({ value, total, tone = 'info' }: { value: number; total: number; tone?: string }) {
  const percent = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return <div className="progress"><span className={`progress-fill progress-${tone}`} style={{ width: `${percent}%` }} /><small>{percent}%</small></div>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Modal({ title, subtitle, onClose, children, wide = false }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
