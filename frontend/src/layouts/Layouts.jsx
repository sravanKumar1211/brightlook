import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useFetch } from '../hooks/useFetch.js';
import api, { unwrap } from '../services/api.js';
import { fmtDateTime } from '../utils/format.js';

function NotificationBell({ shared }) {
  const [open, setOpen] = useState(false);
  const local = useFetch(() => unwrap(api.get('/notifications?limit=10')), [], { enabled: !shared });
  const { data, meta, reload } = shared ?? local;
  const markAll = async () => { await api.patch('/notifications/read-all'); reload(); };
  return (
    <div style={{ position: 'relative' }}>
      <button className="bell" aria-label={`Notifications (${meta?.unreadCount ?? 0} unread)`} onClick={() => { setOpen((o) => !o); reload(); }}>
        🔔{meta?.unreadCount > 0 && <span className="dot">{meta.unreadCount}</span>}
      </button>
      {open && (
        <div className="card dropdown">
          <div className="row between"><strong>Notifications</strong><button className="btn sm ghost" onClick={markAll}>Mark all read</button></div>
          {!data?.length && <div className="empty small">No notifications</div>}
          {data?.map((n) => (
            <div key={n.id} style={{ padding: '.5rem 0', borderTop: '1px solid var(--border)', opacity: n.isRead ? 0.6 : 1 }}>
              <div><strong className="small">{n.title}</strong></div>
              {n.message && <div className="small">{n.message}</div>}
              <div className="small muted">{fmtDateTime(n.createdAt)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Shell({ links }) {
  const { user, logout } = useAuth();
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">Bright<span>look</span> Homes</div>
          <nav className="nav" aria-label="Main">
            {links.map(([to, text]) => <NavLink key={to} to={to}>{text}</NavLink>)}
          </nav>
          <NotificationBell />
          <span className="small muted user-name">{user.fullName}</span>
          <button className="btn ghost sm" onClick={logout}>Logout</button>
        </div>
      </header>
      <main className="container"><Outlet /></main>
    </>
  );
}

export const AdminLayout = () => (
  <Shell links={[['/admin/dashboard', 'Dashboard'], ['/admin/projects', 'Projects'], ['/admin/users', 'Logins'], ['/admin/approvals', 'Approvals'], ['/admin/bills', 'Bills'], ['/admin/receivables', 'Receivables'], ['/admin/audit-logs', 'Audit Logs']]} />
);
export const ProjectManagerLayout = () => (
  <Shell links={[['/pm/dashboard', 'Dashboard'], ['/pm/projects', 'Projects'], ['/pm/bills', 'Bills']]} />
);
const CUSTOMER_ICONS = {
  dashboard: (
    <svg className="side-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" />
    </svg>
  ),
  payments: (
    <svg className="side-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" />
    </svg>
  ),
  updates: (
    <svg className="side-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  ),
  invoices: (
    <svg className="side-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" /><line x1="8" y1="17" x2="13" y2="17" />
    </svg>
  ),
};

export function CustomerLayout() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();
  const onSiteUpdates = pathname.startsWith('/customer/site-updates');
  const notifications = useFetch(() => unwrap(api.get('/notifications?limit=10')), []);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="side-shell">
      {open && <div className="side-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />}
      <aside className={`sidebar${open ? ' open' : ''}`} aria-label="Customer sidebar">
        <div className="sidebar-head">
          <div className="brand">Bright<span>look</span> Homes</div>
          <button type="button" className="sidebar-close" aria-label="Close navigation menu" onClick={() => setOpen(false)}>✕</button>
        </div>
        <div className="sidebar-portal">Customer Portal</div>
        <nav className="side-nav" aria-label="Main">
          <NavLink to="/customer/dashboard" onClick={() => setOpen(false)}>
            {CUSTOMER_ICONS.dashboard}
            <span>Dashboard</span>
          </NavLink>
          <NavLink to="/customer/payments" onClick={() => setOpen(false)}>
            {CUSTOMER_ICONS.payments}
            <span>Payments</span>
          </NavLink>
          <NavLink to="/customer/site-updates" className={onSiteUpdates ? 'active' : undefined} onClick={() => setOpen(false)}>
            {CUSTOMER_ICONS.updates}
            <span>Site Updates</span>
            <span className="side-nav-caret open" aria-hidden="true">▸</span>
          </NavLink>
          <div className="side-subnav" aria-label="Site Updates sub menu">
            <NavLink to="/customer/site-updates/stages" onClick={() => setOpen(false)}>Stages</NavLink>
            <NavLink to="/customer/site-updates/daily-updates" onClick={() => setOpen(false)}>Daily Updates</NavLink>
          </div>
          <NavLink to="/customer/documents" onClick={() => setOpen(false)}>
            {CUSTOMER_ICONS.invoices}
            <span>Documents</span>
          </NavLink>
        </nav>
        <div className="sidebar-foot">
          <div className="sidebar-user">
            <span className="sidebar-user-name" title={user.fullName}>{user.fullName}</span>
            <NotificationBell shared={notifications} />
          </div>
          <button className="btn ghost sm" style={{ width: '100%' }} onClick={logout}>Logout</button>
        </div>
      </aside>
      <div className="side-content">
        <header className="side-mobile-bar">
          <button type="button" className="side-menu-btn" aria-label="Open navigation menu" aria-expanded={open} onClick={() => setOpen(true)}>☰</button>
          <div className="brand" style={{ flex: 1 }}>Bright<span>look</span> Homes</div>
          <NotificationBell shared={notifications} />
        </header>
        <main className="container"><Outlet /></main>
      </div>
    </div>
  );
}

export const AuthLayout = ({ children }) => <div className="login-wrap">{children}</div>;
