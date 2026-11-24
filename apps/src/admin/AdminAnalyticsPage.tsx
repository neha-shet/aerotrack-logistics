import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { ORDER_STATUSES, type Order, type OrderStatus } from '@aerotrack/shared';
import { apiFetch } from '../lib/api.ts';
import {
  CardSkeleton,
  EmptyState,
  ErrorState,
  StatusBadge,
  formatInr,
} from '../design-system/components.tsx';

export function AdminAnalyticsPage() {
  useEffect(() => {
    document.title = 'Analytics — AeroTrack Admin';
  }, []);

  const ordersQuery = useQuery({
    queryKey: ['admin', 'orders'],
    queryFn: () => apiFetch<{ orders: Order[] }>('/api/v1/admin/orders'),
  });

  const orders = ordersQuery.data?.orders ?? [];
  const totalValueInr = orders.reduce((sum, o) => sum + o.priceInr, 0);
  const totalDistanceKm = orders.reduce((sum, o) => sum + (o.distanceKm ?? 0), 0);

  const countByStatus = ORDER_STATUSES.map((status) => ({
    status,
    count: orders.filter((o) => o.status === status).length,
  })).filter((entry) => entry.count > 0);

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Analytics</h1>
          <p className="page-subtitle">Order volume, delivery value, and status breakdown across Bengaluru.</p>
        </div>
      </div>

      {ordersQuery.isLoading && <CardSkeleton count={2} />}

      {ordersQuery.isError && (
        <ErrorState
          title="Could not load analytics"
          message={ordersQuery.error instanceof Error ? ordersQuery.error.message : undefined}
          onRetry={() => void ordersQuery.refetch()}
        />
      )}

      {!ordersQuery.isLoading && !ordersQuery.isError && orders.length === 0 && (
        <EmptyState
          icon={<BarChart3 size={20} strokeWidth={1.8} />}
          title="No delivery data yet"
          description="Summaries will appear automatically once Bengaluru orders are placed."
        />
      )}

      {!ordersQuery.isLoading && !ordersQuery.isError && orders.length > 0 && (
        <>
          <section className="kpi-grid-5">
            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div className="metric-label">Total orders</div>
              <div className="metric-value">{orders.length}</div>
              <div className="metric-sub">All Bengaluru orders</div>
            </div>
            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div className="metric-label">Total order value</div>
              <div className="metric-value">{formatInr(totalValueInr)}</div>
              <div className="metric-sub">Across all statuses</div>
            </div>
            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div className="metric-label">Total distance</div>
              <div className="metric-value">{totalDistanceKm.toFixed(1)} km</div>
              <div className="metric-sub">Bengaluru road routes</div>
            </div>
          </section>

          <section className="card stack-md">
            <h2 className="section-heading" style={{ margin: 0 }}>
              Orders by status
            </h2>
            <div className="table-wrap" style={{ boxShadow: 'none' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Orders</th>
                    <th>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {countByStatus.map((row: { status: OrderStatus; count: number }) => (
                    <tr key={row.status}>
                      <td>
                        <StatusBadge status={row.status} />
                      </td>
                      <td style={{ fontWeight: 600 }}>{row.count}</td>
                      <td style={{ color: 'var(--color-ink-secondary)' }}>
                        {Math.round((row.count / orders.length) * 100)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
