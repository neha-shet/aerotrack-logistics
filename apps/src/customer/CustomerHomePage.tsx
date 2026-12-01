import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, Clock, KeyRound, Package } from 'lucide-react';
import {
  formatDisplayName,
  formatIstDateTime,
  isTerminalStatus,
  isWithinBengaluru,
  type Order,
} from '@aerotrack/shared';
import { useAuth } from '../auth/AuthContext.tsx';
import { apiFetch } from '../lib/api.ts';
import { useRealtimeSync } from '../lib/socket.ts';
import { AddressAutocompleteField } from './AddressAutocomplete.tsx';
import type { SelectedPoint } from './BengaluruPinMap.tsx';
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
  const [pickupSelected, setPickupSelected] = useState<SelectedPoint | null>(null);
  const [dropSelected, setDropSelected] = useState<SelectedPoint | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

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

  const canBook = Boolean(
    pickupSelected &&
      dropSelected &&
      isWithinBengaluru(pickupSelected.lat, pickupSelected.lng) &&
      isWithinBengaluru(dropSelected.lat, dropSelected.lng),
  );

  function handleStartBooking(e: FormEvent) {
    e.preventDefault();
    if (!canBook) return;
    navigate('/customer/new', {
      state: {
        pickupText: pickupQuick.trim(),
        dropText: dropQuick.trim(),
        pickup: pickupSelected,
        drop: dropSelected,
      },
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
        <div>
          <h2 id="deliver-heading" className="section-heading" style={{ marginBottom: 4 }}>
            Where should we deliver?
          </h2>
          <p className="page-subtitle">
            Doorstep pickup and drop across Indiranagar, Koramangala, HSR Layout, Whitefield and more.
          </p>
        </div>

        <form className="stack-md" onSubmit={handleStartBooking}>
          {locationError && (
            <div className="alert-error" role="alert">
              <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{locationError}</span>
            </div>
          )}

          <div className="grid-2">
            <AddressAutocompleteField
              id="home-pickup"
              label="Pickup address"
              placeholder="e.g. 100 Feet Road, Indiranagar"
              value={pickupQuick}
              selected={pickupSelected}
              allowCurrentLocation
              onLocationError={setLocationError}
              onTextChange={(txt) => {
                setPickupQuick(txt);
                setPickupSelected(null);
              }}
              onSelect={(item) => {
                setLocationError(null);
                setPickupQuick(item.address);
                setPickupSelected({
                  address: item.address,
                  locality: item.locality,
                  lat: item.lat,
                  lng: item.lng,
                });
              }}
            />

            <AddressAutocompleteField
              id="home-drop"
              label="Drop-off address"
              placeholder="e.g. Koramangala 4th Block"
              value={dropQuick}
              selected={dropSelected}
              onTextChange={(txt) => {
                setDropQuick(txt);
                setDropSelected(null);
              }}
              onSelect={(item) => {
                setDropQuick(item.address);
                setDropSelected({
                  address: item.address,
                  locality: item.locality,
                  lat: item.lat,
                  lng: item.lng,
                });
              }}
            />
          </div>

          <button type="submit" className="btn btn-primary btn-full" disabled={!canBook}>
            <span>Book a delivery</span>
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

      {!ordersQuery.isLoading && !ordersQuery.isError && orders.length === 0 && (
        <EmptyState
          icon={<Package size={20} strokeWidth={1.8} />}
          title="No deliveries yet"
          description="Book a Bengaluru parcel pickup above to see your live delivery status and confirmation code here."
        />
      )}

      {!ordersQuery.isLoading && !ordersQuery.isError && orders.length > 0 && (
        <>
          {activeOrders.length > 0 && (
            <section className="stack-md" aria-labelledby="active-deliveries-heading">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 id="active-deliveries-heading" className="section-heading" style={{ margin: 0 }}>
                  Active deliveries
                </h2>
                <span style={{ fontSize: '0.84rem', color: 'var(--color-ink-secondary)' }}>
                  {activeOrders.length} in progress
                </span>
              </div>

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
            </section>
          )}

          <section className="stack-md" aria-labelledby="recent-orders-heading">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 id="recent-orders-heading" className="section-heading" style={{ margin: 0 }}>
                Recent orders
              </h2>
              <Link
                to="/customer/orders"
                className="auth-link"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.86rem' }}
              >
                <span>View all</span>
                <ArrowRight size={15} strokeWidth={2} />
              </Link>
            </div>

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
          </section>
        </>
      )}
    </div>
  );
}
