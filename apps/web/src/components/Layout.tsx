import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { api, getToken, setToken } from '../api';
import { Icon } from './ui';

const NAV = [
  { to: '/', label: 'Overview', icon: 'dashboard', end: true },
  { to: '/tasks', label: 'Tasks', icon: 'tasks' },
  { to: '/repositories', label: 'Repositories', icon: 'repos' },
  { to: '/proposals', label: 'Proposals', icon: 'proposals' },
  { to: '/skills', label: 'Skills', icon: 'skills' },
  { to: '/providers', label: 'Providers', icon: 'providers' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
];

export function Layout({ needsToken, onToken }: { needsToken: boolean; onToken: (token: string) => void }) {
  const [health, setHealth] = useState<any>(null);
  const [open, setOpen] = useState(false);
  const [token, setTokenValue] = useState(getToken());
  const location = useLocation();

  useEffect(() => {
    if (needsToken) return;
    let cancelled = false;
    api('/health').then((value) => !cancelled && setHealth(value)).catch(() => undefined);
    return () => { cancelled = true; };
  }, [needsToken]);

  useEffect(() => setOpen(false), [location.pathname]);

  if (needsToken) {
    return (
      <div className="auth-screen">
        <form className="auth-card" onSubmit={(event) => { event.preventDefault(); setToken(token); onToken(token); }}>
          <div className="brand-mark large"><span /></div>
          <h1>Shipyard</h1>
          <p>This deployment requires an API token.</p>
          <input autoFocus type="password" value={token} onChange={(event) => setTokenValue(event.target.value)} placeholder="SHIPYARD_API_TOKEN" />
          <button className="btn btn-primary" type="submit">Connect</button>
          <small>The token is stored in this browser only.</small>
        </form>
      </div>
    );
  }

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <NavLink to="/" className="brand">
          <div className="brand-mark"><span /></div>
          <div><strong>Shipyard</strong><small>autonomous engineering</small></div>
        </NavLink>
        <nav>
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              <Icon name={item.icon} size={18} /><span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="health-row"><span className={`pulse ${health?.ok ? 'ok' : 'off'}`} />{health ? `API ${health.version}` : 'connecting…'}</div>
          <div className="health-meta">{health ? `${health.skills} skills · ${health.sandbox.container ? `container: ${health.sandbox.runtime}` : 'local sandbox'}` : ' '}</div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen((value) => !value)} aria-label="Toggle navigation"><Icon name="tasks" /></button>
          <div className="topbar-crumb">{NAV.find((item) => item.end ? location.pathname === item.to : location.pathname.startsWith(item.to))?.label ?? 'Task'}</div>
          <div className="topbar-right">
            <span className={`health-pill ${health?.sandbox.container ? 'good' : ''}`}><Icon name="shield" size={14} />{health?.sandbox.container ? 'Container available' : 'Local sandbox'}</span>
            <a className="icon-btn" href="https://github.com" target="_blank" rel="noreferrer" aria-label="Documentation"><Icon name="external" size={16} /></a>
          </div>
        </header>
        <main className="content"><Outlet /></main>
      </div>
      {open && <button className="scrim" onClick={() => setOpen(false)} aria-label="Close menu" />}
    </div>
  );
}
