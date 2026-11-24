import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Package, Plus } from 'lucide-react';
import { formatDisplayName, formatIstDateTime, type Order } from '@aerotrack/shared';
import { apiFetch } from '../lib/api.ts';
import { useRealtimeSync } from '../lib/socket.ts';
import {
  CardSkeleton,
  EmptyState,
  ErrorState,
  RouteSummary,
  StatusBadge,
  formatInr,
  formatPackageType,
} from '../design-system/components.tsx';

export function CustomerOrdersPage() {
  useRealtimeSync();

  useEffect(() => {
    document.title = 'My orders — AeroTrack';
  }, []);

  const ordersQuery = useQuery({
    queryKey: ['customer', 'orders'],
    queryFn: () => apiFetch<{ orders: Order[] }>('/api/v1/customer/orders'),
  });

  const orders = ordersQuery.data?.orders ?? [];

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">My orders</h1>
          <p className="page-subtitle">
            {ordersQuery.isLoading
              ? 'Loading your delivery history…'
              : `${orders.length} ${orders.length === 1 ? 'order' : 'orders'} in your account`}
          </p>
        </div>
        <Link to="/customer/new" className="btn btn-primary btn-sm">
          <Plus size={16} strokeWidth={2} />
          <span>New delivery</span>
        </Link>
      </div>

      {ordersQuery.isLoading && <CardSkeleton count={3} />}

      {ordersQuery.isError && (
        <ErrorState
          title="Could not load orders"
          message={ordersQuery.error instanceof Error ? ordersQuery.error.message : undefined}
          onRetry={() => void ordersQuery.refetch()}
        />
      )}

      {!ordersQuery.isLoading && !ordersQuery.isError && orders.length === 0 && (
        <EmptyState
          icon={<Package size={20} strokeWidth={1.8} />}
          title="No orders yet"
          description="Book a Bengaluru pickup to track progress and view delivery details here."
          action={
            <Link to="/customer/new" className="btn btn-primary btn-sm">
              Create your first delivery
            </Link>
          }
        />
      )}

      {!ordersQuery.isLoading && !ordersQuery.isError && orders.length > 0 && (
        <div className="stack-md">
          {orders.map((order) => (
            <Link
              key={order.id}
              to={`/customer/orders/${order.id}`}
              className="card card-interactive"
              style={{ display: 'block' }}
            >
              <div className="meta-row" style={{ marginBottom: 'var(--space-2)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 600, color: 'var(--color-ink)', fontSize: '0.95rem' }}>
                    {order.orderNumber}
                  </span>
                  <span style={{ color: 'var(--color-ink-muted)', fontSize: '0.82rem' }}>
                    {formatPackageType(order.packageType)}
                  </span>
                </div>
                <StatusBadge status={order.status} />
              </div>

              <RouteSummary pickupAddress={order.pickupAddress} dropAddress={order.dropAddress} />

              <div className="meta-row">
                <span>
                  {formatIstDateTime(order.createdAt)}
                  {order.driverName ? ` · Partner: ${formatDisplayName(order.driverName)}` : ''}
                </span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontWeight: 600,
                    color: 'var(--color-ink)',
                  }}
                >
                  <span>{formatInr(order.priceInr)}</span>
                  <ChevronRight size={16} strokeWidth={2} color="var(--color-ink-muted)" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
