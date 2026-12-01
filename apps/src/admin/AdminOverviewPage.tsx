import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  IndianRupee,
  Package,
  Truck,
} from 'lucide-react';
import {
  BENGALURU_HUBS,
  formatDisplayName,
  formatIstDateTime,
  formatShortBengaluruAddress,
  isTerminalStatus,
  type AdminDriverSummary,
  type Order,
} from '@aerotrack/shared';
import { apiFetch } from '../lib/api.ts';
import { useRealtimeSync } from '../lib/socket.ts';
import { BengaluruMap, type MapDriverMarker } from '../components/BengaluruMap.tsx';
import {
  CardSkeleton,
  EmptyState,
  ErrorState,
  StatusBadge,
  formatInr,
} from '../design-system/components.tsx';

export function AdminOverviewPage() {
  useRealtimeSync();

  useEffect(() => {
    document.title = 'Operations overview — AeroTrack';
  }, []);

  const ordersQuery = useQuery({
    queryKey: ['admin', 'orders'],
    queryFn: () => apiFetch<{ orders: Order[] }>('/api/v1/admin/orders'),
  });

  const driversQuery = useQuery({
    queryKey: ['admin', 'drivers'],
    queryFn: () => apiFetch<{ drivers: AdminDriverSummary[] }>('/api/v1/admin/drivers'),
  });

  const isLoading = ordersQuery.isLoading || driversQuery.isLoading;
  const error = ordersQuery.error || driversQuery.error;

  const orders = ordersQuery.data?.orders ?? [];
  const drivers = driversQuery.data?.drivers ?? [];

  const activeDeliveries = orders.filter(
    (o) => !isTerminalStatus(o.status) && o.status !== 'PLACED',
  );
  const pendingOrders = orders.filter((o) => o.status === 'PLACED');
  const deliveredOrders = orders.filter((o) => o.status === 'DELIVERED');
  const failedOrders = orders.filter((o) => o.status === 'FAILED');
  const onlineDrivers = drivers.filter((d) => d.isActive && d.isOnline);
  const freeDrivers = onlineDrivers.filter((d) => !d.activeOrderStatus);
  const completedAttempts = deliveredOrders.length + failedOrders.length;
  const completionRate =
    completedAttempts > 0 ? Math.round((deliveredOrders.length / completedAttempts) * 100) : null;
  const deliveredRevenueInr = deliveredOrders.reduce((sum, o) => sum + o.priceInr, 0);

  const attentionOrders = orders.filter((o) => o.status === 'PLACED' || o.status === 'ASSIGNED');

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Bengaluru operations</h1>
          <p className="page-subtitle">
            Today&apos;s delivery summary and dispatch queue across Bengaluru.
          </p>
        </div>
        <Link to="/admin/orders" className="btn btn-secondary btn-sm">
          <span>View all orders</span>
          <ArrowRight size={15} strokeWidth={2} />
        </Link>
      </div>

      {isLoading && <CardSkeleton count={3} />}

      {!isLoading && error && (
        <ErrorState
          title="Could not load operations overview"
          message={error instanceof Error ? error.message : undefined}
          onRetry={() => {
            void ordersQuery.refetch();
            void driversQuery.refetch();
          }}
        />
      )}

      {!isLoading && !error && (
        <>
          <section className="kpi-grid-5" aria-label="Key operations metrics">
            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Active deliveries</span>
                <Package size={17} strokeWidth={1.9} color="var(--color-primary)" />
              </div>
              <div className="metric-value">{activeDeliveries.length}</div>
              <div className="metric-sub">Assigned or on the way</div>
            </div>

            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Drivers online</span>
                <Truck size={17} strokeWidth={1.9} color="var(--color-success)" />
              </div>
              <div className="metric-value" style={{ fontSize: '1.35rem' }}>
                {onlineDrivers.length} online, {freeDrivers.length} free
              </div>
              <div className="metric-sub">{drivers.length} active partners in Bengaluru</div>
            </div>

            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Pending assignment</span>
                <Clock size={17} strokeWidth={1.9} color="var(--color-warning)" />
              </div>
              <div className="metric-value">{pendingOrders.length}</div>
              <div className="metric-sub">Waiting for a driver</div>
            </div>

            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Completion rate</span>
                <CheckCircle2 size={17} strokeWidth={1.9} color="var(--color-success)" />
              </div>
              <div className="metric-value">{completionRate !== null ? `${completionRate}%` : '—'}</div>
              <div className="metric-sub">
                {deliveredOrders.length} delivered, {failedOrders.length} failed
              </div>
            </div>

            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Completed value</span>
                <IndianRupee size={17} strokeWidth={1.9} color="var(--color-primary)" />
              </div>
              <div className="metric-value">{formatInr(deliveredRevenueInr)}</div>
              <div className="metric-sub">{deliveredOrders.length} delivered orders</div>
            </div>
          </section>

          <div className="admin-overview-split">
            <section className="card stack-md" aria-labelledby="map-overview-heading" style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 id="map-overview-heading" className="section-heading" style={{ margin: 0 }}>
                  Live Bengaluru map
                </h2>
                <Link to="/admin/live-map" className="auth-link" style={{ fontSize: '0.86rem' }}>
                  View fleet positions
                </Link>
              </div>
              <BengaluruMap
                drivers={drivers
                  .filter((d) => d.lat !== null && d.lng !== null)
                  .map<MapDriverMarker>((d) => ({
                    id: d.id,
                    label: formatDisplayName(d.fullName),
                    lat: d.lat!,
                    lng: d.lng!,
                    headingDeg: 0,
                    category: !d.isActive || !d.isOnline
                      ? 'offline'
                      : !d.activeOrderStatus
                        ? 'available'
                        : d.activeOrderStatus === 'ASSIGNED'
                          ? 'assigned'
                          : 'on_the_way',
                  }))}
                hubs={BENGALURU_HUBS.map((h) => ({
                  id: h.id,
                  code: h.code,
                  name: h.name,
                  locality: h.locality,
                  address: h.address,
                  lat: h.lat,
                  lng: h.lng,
                  isActive: true,
                }))}
                showLegend
                className="live-map-canvas-overview"
              />
            </section>

            <section className="card stack-md" aria-labelledby="attention-heading">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 id="attention-heading" className="section-heading" style={{ margin: 0 }}>
                  Orders needing attention
                </h2>
                <span style={{ fontSize: '0.84rem', color: 'var(--color-ink-secondary)' }}>
                  {attentionOrders.length} open
                </span>
              </div>

              {attentionOrders.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 size={20} strokeWidth={1.8} />}
                  title="All orders are moving"
                  description="There are no unassigned or awaiting-acceptance orders right now."
                />
              ) : (
                <div className="stack-md">
                  {attentionOrders.slice(0, 5).map((order) => {
                    const pickupShort = formatShortBengaluruAddress(order.pickupAddress);
                    return (
                      <Link
                        key={order.id}
                        to="/admin/orders"
                        style={{
                          padding: 'var(--space-3)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--color-border)',
                          background: 'var(--color-bg)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div className="meta-row">
                          <span style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                            {order.orderNumber}
                          </span>
                          <StatusBadge status={order.status} />
                        </div>
                        <div style={{ fontSize: '0.85rem', color: 'var(--color-ink-secondary)' }}>
                          {pickupShort.locality} · {pickupShort.shortLine}
                        </div>
                        <div className="meta-row" style={{ fontSize: '0.8rem' }}>
                          <span>
                            {formatDisplayName(order.customerName) || 'Customer'} · {formatIstDateTime(order.createdAt)}
                          </span>
                          <span style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                            {formatInr(order.priceInr)}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
