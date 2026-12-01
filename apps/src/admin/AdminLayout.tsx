import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  LayoutDashboard,
  LogOut,
  Map,
  Menu,
  Package,
  Truck,
  X,
} from 'lucide-react';
import { formatDisplayName } from '@aerotrack/shared';
import { useAuth } from '../auth/AuthContext.tsx';
import { BrandWordmark } from '../design-system/components.tsx';

const ADMIN_NAV_ITEMS = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/admin/orders', label: 'Orders', icon: Package, end: false },
  { to: '/admin/drivers', label: 'Drivers', icon: Truck, end: false },
  { to: '/admin/live-map', label: 'Live map', icon: Map, end: false },
  { to: '/admin/analytics', label: 'Analytics', icon: BarChart3, end: false },
  { to: '/admin/activity', label: 'Activity', icon: Activity, end: false },
] as const;

export function AdminLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);

  async function handleSignOut() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="admin-shell">
      {drawerOpen && (
        <div
          className="admin-drawer-backdrop"
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`admin-sidebar ${drawerOpen ? 'open' : ''}`}
        aria-label="Admin navigation"
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <NavLink to="/admin" onClick={() => setDrawerOpen(false)}>
              <BrandWordmark />
            </NavLink>
            {drawerOpen && (
              <button
                type="button"
                className="btn-icon"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
              >
                <X size={18} strokeWidth={2} />
              </button>
            )}
          </div>

          <nav className="admin-nav">
            {ADMIN_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                onClick={() => setDrawerOpen(false)}
                className={({ isActive }) => `admin-nav-link ${isActive ? 'active' : ''}`}
              >
                <Icon size={18} strokeWidth={1.9} />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="admin-sidebar-footer">
          {user && (
            <div style={{ lineHeight: 1.3 }}>
              <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--color-ink)' }}>
                {formatDisplayName(user.fullName)}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                {user.email}
              </div>
            </div>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm btn-full"
            onClick={() => void handleSignOut()}
          >
            <LogOut size={15} strokeWidth={2} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <div className="admin-content-wrap">
        <header className="admin-mobile-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
            <button
              type="button"
              className="btn-icon"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
            >
              <Menu size={19} strokeWidth={2} />
            </button>
            <BrandWordmark />
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void handleSignOut()}
            aria-label="Sign out"
          >
            <LogOut size={16} strokeWidth={1.9} />
            <span>Sign out</span>
          </button>
        </header>

        <main className="admin-main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
