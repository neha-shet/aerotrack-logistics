import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { ClipboardList, Compass, LogOut } from 'lucide-react';
import { formatDisplayName } from '@aerotrack/shared';
import { useAuth } from '../auth/AuthContext.tsx';
import { BrandWordmark, formatVehicleType } from '../design-system/components.tsx';

export function DriverLayout() {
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
          <NavLink to="/driver" aria-label="AeroTrack Driver Home">
            <BrandWordmark />
          </NavLink>

          <nav className="desktop-top-nav" aria-label="Driver navigation">
            <NavLink
              to="/driver"
              end
              className={({ isActive }) => `desktop-top-nav-link ${isActive ? 'active' : ''}`}
            >
              <Compass size={17} strokeWidth={1.9} />
              <span>Home</span>
            </NavLink>
            <NavLink
              to="/driver/job"
              className={({ isActive }) => `desktop-top-nav-link ${isActive ? 'active' : ''}`}
            >
              <ClipboardList size={17} strokeWidth={1.9} />
              <span>Active job</span>
            </NavLink>
          </nav>

          <div className="mobile-header-user">
            {user && (
              <div className="header-user-meta">
                <span className="header-user-name">{formatDisplayName(user.fullName)}</span>
                <span className="header-user-sub">
                  {user.vehicleNumber || formatVehicleType(user.vehicleType)}
                </span>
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

      <main className="mobile-main driver-main">
        <Outlet />
      </main>

      <nav className="bottom-tab-bar" aria-label="Driver navigation">
        <NavLink
          to="/driver"
          end
          className={({ isActive }) => `bottom-tab-item ${isActive ? 'active' : ''}`}
        >
          <Compass size={22} strokeWidth={1.9} />
          <span>Home</span>
        </NavLink>
        <NavLink
          to="/driver/job"
          className={({ isActive }) => `bottom-tab-item ${isActive ? 'active' : ''}`}
        >
          <ClipboardList size={22} strokeWidth={1.9} />
          <span>Active job</span>
        </NavLink>
      </nav>
    </div>
  );
}
