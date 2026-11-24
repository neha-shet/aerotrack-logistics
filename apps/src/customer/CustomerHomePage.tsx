import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Clock, KeyRound, MapPin, Package, Truck } from 'lucide-react';
import {
  formatDisplayName,
  formatIstDateTime,
  isTerminalStatus,
  type Order,
} from '@aerotrack/shared';
import { useAuth } from '../auth/AuthContext.tsx';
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

export function CustomerHomePage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [pickupQuick, setPickupQuick] = useState('');
  const [dropQuick, setDropQuick] = useState('');

  useRealtimeSync();

  useEffect(() => {
    document.title = 'Home — AeroTrack';
  }, []);

  const ordersQuery = useQuery({
    queryKey: ['customer', 'orders'],
    queryFn: () => apiFetch<{ orders: Order[] }>('/api/v1/customer/orders'),
  });

  const orders = ordersQuery.data?.orders ?? [];
  const activeOrders = orders.filter((o) => !isTerminalStatus(o.status));
  const pastOrders = orders.filter((o) => isTerminalStatus(o.status));
  const recentOrders = (pastOrders.length > 0 ? pastOrders : orders).slice(0, 3);
  const firstName = formatDisplayName(user?.fullName.split(' ')[0]) || 'there';

  function handleStartBooking(e: FormEvent) {
    e.preventDefault();
    navigate('/customer/new', {
      state: { pickupText: pickupQuick.trim(), dropText: dropQuick.trim() },
    });
  }

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Hello, {firstName}</h1>
          <p className="page-subtitle">Same-day parcel delivery across Bengaluru.</p>
        </div>
      </div>

      {/* Real pickup/drop inputs that open the create-delivery flow */}
      <section className="card stack-md" aria-labelledby="deliver-heading">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <h2 id="deliver-heading" className="section-heading" style={{ marginBottom: 4 }}>
              Where should we deliver?
            </h2>
            <p className="page-subtitle">
              Doorstep pickup and drop across Indiranagar, Koramangala, HSR Layout, Whitefield and more.
            </p>
          </div>
          <span className="state-box-icon" aria-hidden="true" style={{ flexShrink: 0 }}>
            <MapPin size={20} strokeWidth={1.9} />
          </span>
        </div>

        <form className="stack-md" onSubmit={handleStartBooking}>
          <div className="grid-2">
            <div className="field-group">
              <label htmlFor="home-pickup" className="field-label">
                Pickup address
              </label>
              <input
                id="home-pickup"
                type="text"
                className="field-input"
                placeholder="e.g. 100 Feet Road, Indiranagar"
                value={pickupQuick}
                onChange={(e) => setPickupQuick(e.target.value)}
              />
            </div>

            <div className="field-group">
              <label htmlFor="home-drop" className="field-label">
                Drop-off address
              </label>
              <input
                id="home-drop"
                type="text"
                className="field-input"
                placeholder="e.g. Koramangala 4th Block"
                value={dropQuick}
                onChange={(e) => setDropQuick(e.target.value)}
              />
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-full">
            <span>Schedule a delivery</span>
            <ArrowRight size={16} strokeWidth={2} />
          </button>
        </form>
      </section>

      {ordersQuery.isLoading && <CardSkeleton count={2} />}

      {ordersQuery.isError && (
        <ErrorState
          title="Could not load your deliveries"
          message={ordersQuery.error instanceof Error ? ordersQuery.error.message : undefined}
          onRetry={() => void ordersQuery.refetch()}
        />
      )}

      {!ordersQuery.isLoading && !ordersQuery.isError && (
        <>
          <section className="stack-md" aria-labelledby="active-deliveries-heading">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 id="active-deliveries-heading" className="section-heading" style={{ margin: 0 }}>
                Active deliveries
              </h2>
              {activeOrders.length > 0 && (
                <span style={{ fontSize: '0.84rem', color: 'var(--color-ink-secondary)' }}>
                  {activeOrders.length} in progress
                </span>
              )}
            </div>

            {activeOrders.length === 0 ? (
              <EmptyState
                icon={<Truck size={20} strokeWidth={1.8} />}
                title="No active deliveries"
                description="When you book a parcel pickup in Bengaluru, your live status and delivery code will appear here."
              />
            ) : (
              <div className="stack-md">
                {activeOrders.map((order) => (
                  <Link
                    key={order.id}
                    to={`/customer/orders/${order.id}`}
                    className="card card-interactive"
                    style={{ display: 'block' }}
                  >
                    <div className="meta-row" style={{ marginBottom: 'var(--space-2)' }}>
                      <span style={{ fontWeight: 600, color: 'var(--color-ink)', fontSize: '0.95rem' }}>
                        {order.orderNumber}
                      </span>
                      <StatusBadge status={order.status} />
                    </div>

                    <RouteSummary
                      pickupAddress={order.pickupAddress}
                      dropAddress={order.dropAddress}
                    />

                    <div className="meta-row">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Clock size={15} strokeWidth={1.8} />
                        <span>
                          {order.distanceKm !== null ? `${order.distanceKm} km` : 'Route pending'}
                          {order.estimatedDurationMin !== null
                            ? ` · about ${order.estimatedDurationMin} min`
                            : ''}
                        </span>
                      </span>
                      <span style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                        {formatInr(order.priceInr)}
                      </span>
                    </div>

                    {order.deliveryOtp && (
                      <div
                        style={{
                          marginTop: 'var(--space-3)',
                          padding: 'var(--space-2) var(--space-3)',
                          borderRadius: 'var(--radius-sm)',
                          background: 'var(--color-primary-soft)',
                          color: 'var(--color-primary)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          fontSize: '0.85rem',
                          fontWeight: 500,
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <KeyRound size={15} strokeWidth={2} />
                          <span>Delivery confirmation code</span>
                        </span>
                        <span style={{ fontWeight: 700, letterSpacing: '0.08em' }}>
                          {order.deliveryOtp}
                        </span>
                      </div>
                    )}
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="stack-md" aria-labelledby="recent-orders-heading">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 id="recent-orders-heading" className="section-heading" style={{ margin: 0 }}>
                Recent orders
              </h2>
              {orders.length > 0 && (
                <Link
                  to="/customer/orders"
                  className="auth-link"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.86rem' }}
                >
                  <span>View all</span>
                  <ArrowRight size={15} strokeWidth={2} />
                </Link>
              )}
            </div>

            {recentOrders.length === 0 ? (
              <EmptyState
                icon={<Package size={20} strokeWidth={1.8} />}
                title="No orders yet"
                description="Your completed and active Bengaluru deliveries will be listed here."
              />
            ) : (
              <div className="stack-md">
                {recentOrders.map((order) => (
                  <Link
                    key={order.id}
                    to={`/customer/orders/${order.id}`}
                    className="card card-interactive"
                    style={{ display: 'block', padding: 'var(--space-4)' }}
                  >
                    <div className="meta-row" style={{ marginBottom: 'var(--space-2)' }}>
                      <div>
                        <span style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                          {order.orderNumber}
                        </span>
                        <span style={{ color: 'var(--color-ink-muted)', marginLeft: 8, fontSize: '0.82rem' }}>
                          {formatPackageType(order.packageType)}
                        </span>
                      </div>
                      <StatusBadge status={order.status} />
                    </div>
                    <div style={{ fontSize: '0.88rem', color: 'var(--color-ink-secondary)', marginBottom: 6 }}>
                      {order.dropAddress}
                    </div>
                    <div className="meta-row" style={{ fontSize: '0.82rem' }}>
                      <span>{formatIstDateTime(order.createdAt)}</span>
                      <span style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                        {formatInr(order.priceInr)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
