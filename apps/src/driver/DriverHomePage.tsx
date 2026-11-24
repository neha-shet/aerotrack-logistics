import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Wallet,
  X,
} from 'lucide-react';
import {
  ACTIVE_DRIVER_ORDER_STATUSES,
  formatDisplayName,
  formatIstDateTime,
  type DriverOrdersResponse,
  type Order,
} from '@aerotrack/shared';
import { useAuth } from '../auth/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../lib/api.ts';
import { useRealtimeSync } from '../lib/socket.ts';
import {
  CardSkeleton,
  EmptyState,
  ErrorState,
  RouteSummary,
  StatusBadge,
  formatInr,
  formatPackageType,
  formatVehicleType,
} from '../design-system/components.tsx';

export function DriverHomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);

  useRealtimeSync();

  useEffect(() => {
    document.title = 'Driver home — AeroTrack';
  }, []);

  const ordersQuery = useQuery({
    queryKey: ['driver', 'orders'],
    queryFn: () => apiFetch<DriverOrdersResponse>('/api/v1/driver/orders'),
  });

  const availabilityMutation = useMutation({
    mutationFn: (isOnline: boolean) =>
      apiFetch<{ isOnline: boolean }>('/api/v1/driver/availability', {
        method: 'PATCH',
        body: JSON.stringify({ isOnline }),
      }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['driver', 'orders'] });
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : 'Could not update your availability right now.',
      );
    },
  });

  const responseMutation = useMutation({
    mutationFn: ({ orderId, toStatus }: { orderId: string; toStatus: 'ACCEPTED' | 'PLACED' }) =>
      apiFetch<{ order: Order }>(`/api/v1/orders/${orderId}/transition`, {
        method: 'POST',
        body: JSON.stringify({ toStatus }),
      }),
    onSuccess: ({ order }, vars) => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['driver', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['order', order.id] });
      if (vars.toStatus === 'ACCEPTED') {
        navigate(`/driver/job/${order.id}`);
      }
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to update this assignment.',
      );
    },
  });

  const data = ordersQuery.data;
  const orders = data?.orders ?? [];
  const isOnline = data?.isOnline ?? false;
  const todayCompletedCount = data?.todayCompletedCount ?? 0;
  const todayEarningsInr = data?.todayEarningsInr ?? 0;

  const activeJob = orders.find((o) => ACTIVE_DRIVER_ORDER_STATUSES.includes(o.status)) ?? null;
  const completedOrders = orders.filter((o) => o.status === 'DELIVERED');
  const firstName = formatDisplayName(user?.fullName.split(' ')[0]) || 'Partner';

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Hi, {firstName}</h1>
          <p className="page-subtitle">
            {formatVehicleType(user?.vehicleType)}
            {user?.vehicleNumber ? ` · ${user.vehicleNumber}` : ''}
          </p>
        </div>
      </div>

      {ordersQuery.isLoading && <CardSkeleton count={2} />}

      {ordersQuery.isError && (
        <ErrorState
          title="Could not load your jobs"
          message={ordersQuery.error instanceof Error ? ordersQuery.error.message : undefined}
          onRetry={() => void ordersQuery.refetch()}
        />
      )}

      {!ordersQuery.isLoading && !ordersQuery.isError && (
        <>
          {/* Online / Offline Availability Toggle (blocked while on an active delivery) */}
          <section className="card availability-card" aria-label="Driver availability">
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.98rem', color: 'var(--color-ink)' }}>
                {isOnline ? 'You are online' : 'You are offline'}
              </div>
              <div style={{ fontSize: '0.84rem', color: 'var(--color-ink-secondary)', marginTop: 2 }}>
                {activeJob
                  ? 'Finish or decline your active job before going offline.'
                  : isOnline
                    ? 'Ready to receive Bengaluru delivery assignments.'
                    : 'Switch online to receive new delivery jobs.'}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isOnline}
              aria-label={isOnline ? 'Go offline' : 'Go online'}
              className={`toggle-switch ${isOnline ? 'on' : ''}`}
              disabled={availabilityMutation.isPending || (isOnline && Boolean(activeJob))}
              onClick={() => availabilityMutation.mutate(!isOnline)}
            >
              <span className="toggle-knob" />
            </button>
          </section>

          {actionError && (
            <div className="alert-error" role="alert">
              <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{actionError}</span>
            </div>
          )}

          {/* Today's Stats */}
          <section className="driver-stats-grid" aria-label="Today's summary">
            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Completed today</span>
                <CheckCircle2 size={17} strokeWidth={1.9} color="var(--color-success)" />
              </div>
              <div className="metric-value">{todayCompletedCount}</div>
              <div className="metric-sub">
                {todayCompletedCount === 1 ? 'Delivered order' : 'Delivered orders'}
              </div>
            </div>

            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Today&apos;s earnings</span>
                <Wallet size={17} strokeWidth={1.9} color="var(--color-primary)" />
              </div>
              <div className="metric-value">{formatInr(todayEarningsInr)}</div>
              <div className="metric-sub">Completed payouts</div>
            </div>
          </section>

          {/* Current Assignment */}
          <section className="stack-md" aria-labelledby="current-job-heading">
            <h2 id="current-job-heading" className="section-heading" style={{ margin: 0 }}>
              {activeJob?.status === 'ASSIGNED' ? 'New delivery assignment' : 'Current assignment'}
            </h2>

            {!activeJob ? (
              <EmptyState
                icon={<Compass size={22} strokeWidth={1.8} />}
                title="Waiting for orders"
                description={
                  isOnline
                    ? 'You are online and ready. New Bengaluru deliveries assigned to you will appear here automatically.'
                    : 'Switch online above to start receiving delivery assignments across Bengaluru.'
                }
              />
            ) : (
              <div className="card stack-md">
                <div className="meta-row">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '1.02rem', color: 'var(--color-ink)' }}>
                      {activeJob.orderNumber}
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--color-ink-muted)' }}>
                      {formatPackageType(activeJob.packageType)}
                      {activeJob.customerName ? ` · ${formatDisplayName(activeJob.customerName)}` : ''}
                    </div>
                  </div>
                  <StatusBadge status={activeJob.status} />
                </div>

                <RouteSummary
                  pickupAddress={activeJob.pickupAddress}
                  dropAddress={activeJob.dropAddress}
                />

                <div className="meta-row">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Clock size={15} strokeWidth={1.9} />
                    <span>
                      {activeJob.distanceKm !== null ? `${activeJob.distanceKm} km` : 'Route ready'}
                      {activeJob.estimatedDurationMin !== null
                        ? ` · about ${activeJob.estimatedDurationMin} min`
                        : ''}
                    </span>
                  </span>
                  <span style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--color-ink)' }}>
                    Payout {formatInr(activeJob.driverPayoutInr)}
                  </span>
                </div>

                {activeJob.status === 'ASSIGNED' ? (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-lg"
                      disabled={responseMutation.isPending}
                      onClick={() =>
                        responseMutation.mutate({ orderId: activeJob.id, toStatus: 'PLACED' })
                      }
                    >
                      <X size={18} strokeWidth={2} />
                      <span>Decline</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      disabled={responseMutation.isPending}
                      onClick={() =>
                        responseMutation.mutate({ orderId: activeJob.id, toStatus: 'ACCEPTED' })
                      }
                    >
                      <Check size={18} strokeWidth={2} />
                      <span>Accept</span>
                    </button>
                  </div>
                ) : (
                  <Link to={`/driver/job/${activeJob.id}`} className="btn btn-primary btn-lg btn-full">
                    <span>Open active job</span>
                    <ArrowRight size={18} strokeWidth={2} />
                  </Link>
                )}
              </div>
            )}
          </section>

          {completedOrders.length > 0 && (
            <section className="stack-md" aria-labelledby="completed-jobs-heading">
              <h2 id="completed-jobs-heading" className="section-heading" style={{ margin: 0 }}>
                Recent deliveries
              </h2>
              <div className="stack-md">
                {completedOrders.slice(0, 5).map((order) => (
                  <Link
                    key={order.id}
                    to={`/driver/job/${order.id}`}
                    className="card card-interactive"
                    style={{ display: 'block', padding: 'var(--space-4)' }}
                  >
                    <div className="meta-row" style={{ marginBottom: 6 }}>
                      <span style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                        {order.orderNumber}
                      </span>
                      <StatusBadge status={order.status} />
                    </div>
                    <div style={{ fontSize: '0.86rem', color: 'var(--color-ink-secondary)', marginBottom: 6 }}>
                      {order.dropAddress}
                    </div>
                    <div className="meta-row" style={{ fontSize: '0.82rem' }}>
                      <span>{formatIstDateTime(order.deliveredAt || order.createdAt)}</span>
                      <span style={{ fontWeight: 600, color: 'var(--color-success)' }}>
                        +{formatInr(order.driverPayoutInr)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
