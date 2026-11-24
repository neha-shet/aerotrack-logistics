import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Home, LogOut, Package } from 'lucide-react';
import { formatDisplayName } from '@aerotrack/shared';
import { useAuth } from '../auth/AuthContext.tsx';
import { BrandWordmark } from '../design-system/components.tsx';

export function CustomerLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  async function handleSignOut() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="mobile-shell">
      <header className="mobile-header">
        <div className="mobile-header-inner">
          <NavLink to="/customer" aria-label="AeroTrack Customer Home">
            <BrandWordmark />
          </NavLink>

          <nav className="desktop-top-nav" aria-label="Customer navigation">
            <NavLink
              to="/customer"
              end
              className={({ isActive }) => `desktop-top-nav-link ${isActive ? 'active' : ''}`}
            >
              <Home size={17} strokeWidth={1.9} />
              <span>Home</span>
            </NavLink>
            <NavLink
              to="/customer/orders"
              className={({ isActive }) => `desktop-top-nav-link ${isActive ? 'active' : ''}`}
            >
              <Package size={17} strokeWidth={1.9} />
              <span>My orders</span>
            </NavLink>
          </nav>

          <div className="mobile-header-user">
            {user && (
              <div className="header-user-meta">
                <span className="header-user-name">{formatDisplayName(user.fullName)}</span>
                <span className="header-user-sub">{user.phone}</span>
              </div>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void handleSignOut()}
              aria-label="Sign out"
            >
              <LogOut size={16} strokeWidth={1.9} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mobile-main">
        <Outlet />
      </main>

      <nav className="bottom-tab-bar" aria-label="Customer navigation">
        <NavLink
          to="/customer"
          end
          className={({ isActive }) => `bottom-tab-item ${isActive ? 'active' : ''}`}
        >
          <Home size={20} strokeWidth={1.9} />
          <span>Home</span>
        </NavLink>
        <NavLink
          to="/customer/orders"
          className={({ isActive }) => `bottom-tab-item ${isActive ? 'active' : ''}`}
        >
          <Package size={20} strokeWidth={1.9} />
          <span>My orders</span>
        </NavLink>
      </nav>
    </div>
  );
}
