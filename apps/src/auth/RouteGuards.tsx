import { Navigate, Outlet, useLocation } from 'react-router-dom';
import type { Role } from '@aerotrack/shared';
import { useAuth } from './AuthContext.tsx';

export function getRoleHomePath(role: Role): string {
  switch (role) {
    case 'ADMIN':
      return '/admin';
    case 'DRIVER':
      return '/driver';
    case 'CUSTOMER':
      return '/customer';
  }
}

function SessionLoadingFallback() {
  return (
    <div className="auth-page" aria-busy="true" aria-label="Checking session">
      <div className="auth-card" style={{ textAlign: 'center', color: 'var(--color-ink-secondary)' }}>
        Checking your session…
      </div>
    </div>
  );
}

export function GuestOnlyRoute() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <SessionLoadingFallback />;
  if (user) {
    if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
    return <Navigate to={getRoleHomePath(user.role)} replace />;
  }
  return <Outlet />;
}

export function ProtectedRoute({ allowTempPassword = false }: { allowTempPassword?: boolean }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <SessionLoadingFallback />;
  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  if (user.mustChangePassword && !allowTempPassword) {
    return <Navigate to="/change-password" replace />;
  }
  return <Outlet />;
}

export function RoleRoute({ allowedRole }: { allowedRole: Role }) {
  const { user, isLoading } = useAuth();

  if (isLoading) return <SessionLoadingFallback />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (user.role !== allowedRole) {
    return <Navigate to={getRoleHomePath(user.role)} replace />;
  }
  return <Outlet />;
}
