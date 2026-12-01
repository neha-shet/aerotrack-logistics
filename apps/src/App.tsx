import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext.tsx';
import {
  GuestOnlyRoute,
  ProtectedRoute,
  RoleRoute,
  getRoleHomePath,
} from './auth/RouteGuards.tsx';
import { LoginPage } from './auth/LoginPage.tsx';
import { SignupPage } from './auth/SignupPage.tsx';
import { ChangePasswordPage } from './auth/ChangePasswordPage.tsx';
import { CustomerLayout } from './customer/CustomerLayout.tsx';
import { CustomerHomePage } from './customer/CustomerHomePage.tsx';
import { CustomerNewOrderPage } from './customer/CustomerNewOrderPage.tsx';
import { CustomerOrdersPage } from './customer/CustomerOrdersPage.tsx';
import { CustomerOrderDetailPage } from './customer/CustomerOrderDetailPage.tsx';
import { DriverLayout } from './driver/DriverLayout.tsx';
import { DriverHomePage } from './driver/DriverHomePage.tsx';
import { DriverJobPage } from './driver/DriverJobPage.tsx';
import { AdminLayout } from './admin/AdminLayout.tsx';
import { AdminOverviewPage } from './admin/AdminOverviewPage.tsx';
import { AdminOrdersPage } from './admin/AdminOrdersPage.tsx';
import { AdminDriversPage } from './admin/AdminDriversPage.tsx';
import { AdminLiveMapPage } from './admin/AdminLiveMapPage.tsx';
import { AdminAnalyticsPage } from './admin/AdminAnalyticsPage.tsx';
import { AdminActivityPage } from './admin/AdminActivityPage.tsx';
import { InternalHealthPage } from './admin/InternalHealthPage.tsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function RootRedirect() {
  const { user, isLoading } = useAuth();
  if (isLoading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  return <Navigate to={getRoleHomePath(user.role)} replace />;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<RootRedirect />} />

            {/* Public guest-only auth routes */}
            <Route element={<GuestOnlyRoute />}>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/signup" element={<SignupPage />} />
            </Route>

            {/* Forced password change (accessible when authenticated with mustChangePassword) */}
            <Route element={<ProtectedRoute allowTempPassword />}>
              <Route path="/change-password" element={<ChangePasswordPage />} />
            </Route>

            {/* Strictly isolated Customer shell */}
            <Route element={<RoleRoute allowedRole="CUSTOMER" />}>
              <Route path="/customer" element={<CustomerLayout />}>
                <Route index element={<CustomerHomePage />} />
                <Route path="new" element={<CustomerNewOrderPage />} />
                <Route path="orders" element={<CustomerOrdersPage />} />
                <Route path="orders/:id" element={<CustomerOrderDetailPage />} />
                <Route path="*" element={<Navigate to="/customer" replace />} />
              </Route>
            </Route>

            {/* Strictly isolated Driver shell */}
            <Route element={<RoleRoute allowedRole="DRIVER" />}>
              <Route path="/driver" element={<DriverLayout />}>
                <Route index element={<DriverHomePage />} />
                <Route path="job" element={<DriverJobPage />} />
                <Route path="job/:id" element={<DriverJobPage />} />
                <Route path="*" element={<Navigate to="/driver" replace />} />
              </Route>
            </Route>

            {/* Strictly isolated Admin shell + hidden /internal/health */}
            <Route element={<RoleRoute allowedRole="ADMIN" />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<AdminOverviewPage />} />
                <Route path="orders" element={<AdminOrdersPage />} />
                <Route path="drivers" element={<AdminDriversPage />} />
                <Route path="live-map" element={<AdminLiveMapPage />} />
                <Route path="analytics" element={<AdminAnalyticsPage />} />
                <Route path="activity" element={<AdminActivityPage />} />
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </Route>
              <Route path="/internal/health" element={<InternalHealthPage />} />
            </Route>

            <Route path="*" element={<RootRedirect />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
