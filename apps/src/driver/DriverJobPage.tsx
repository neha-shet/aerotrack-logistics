import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ClipboardList,
  KeyRound,
  MapPin,
  Navigation,
  Phone,
  Play,
  Square,
  User,
  X,
} from 'lucide-react';
import {
  ACTIVE_DRIVER_ORDER_STATUSES,
  STATUS_LABELS,
  formatDisplayName,
  formatIstDateTime,
  type DriverOrdersResponse,
  type GeofencePromptEvent,
  type LiveDriverPosition,
  type Order,
  type OrderStatus,
} from '@aerotrack/shared';
import { useAuth } from '../auth/AuthContext.tsx';
import { apiFetch, ApiClientError } from '../lib/api.ts';
import { useLiveOrderTracking } from '../lib/socket.ts';
import { useDriverTelemetry } from './useDriverTelemetry.ts';
import { BengaluruMap, type MapDriverMarker } from '../components/BengaluruMap.tsx';
import {
  CardSkeleton,
  EmptyState,
  ErrorState,
  RouteSummary,
  StatusBadge,
  formatInr,
  formatPackageType,
} from '../design-system/components.tsx';

const PRIMARY_NEXT_STEP: Partial<
  Record<OrderStatus, { label: string; toStatus: OrderStatus }>
> = {
  ACCEPTED: { label: 'Arrived at pickup', toStatus: 'ARRIVED_AT_PICKUP' },
  ARRIVED_AT_PICKUP: { label: 'Picked up', toStatus: 'PICKED_UP' },
  PICKED_UP: { label: 'Start delivery', toStatus: 'IN_TRANSIT' },
};

export function DriverJobPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, simulateDriveAllowed } = useAuth();

  const [showOtpForm, setShowOtpForm] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [livePosition, setLivePosition] = useState<LiveDriverPosition | null>(null);
  const [geofencePrompt, setGeofencePrompt] = useState<GeofencePromptEvent | null>(null);

  const listQuery = useQuery({
    queryKey: ['driver', 'orders'],
    queryFn: () => apiFetch<DriverOrdersResponse>('/api/v1/driver/orders'),
    enabled: !id,
  });

  const resolvedOrderId =
    id ||
    listQuery.data?.orders.find((o) => ACTIVE_DRIVER_ORDER_STATUSES.includes(o.status))?.id ||
    null;

  const orderQuery = useQuery({
    queryKey: ['order', resolvedOrderId],
    queryFn: () => apiFetch<{ order: Order }>(`/api/v1/orders/${resolvedOrderId}`),
    enabled: Boolean(resolvedOrderId),
  });

  const order = orderQuery.data?.order;
  const isActiveOrder = Boolean(order && ACTIVE_DRIVER_ORDER_STATUSES.includes(order.status));

  useEffect(() => {
    if (order?.latestDriverPosition && isActiveOrder) {
      setLivePosition((prev) => prev ?? order.latestDriverPosition!);
    } else if (!isActiveOrder) {
      setLivePosition(null);
      setGeofencePrompt(null);
    }
  }, [order, isActiveOrder]);

  const { connectionState, socketRef } = useLiveOrderTracking(resolvedOrderId, {
    enabled: isActiveOrder,
    onPosition: (pos) => setLivePosition(pos),
    onGeofence: (ev) => setGeofencePrompt(ev),
  });

  const {
    gpsStatus,
    gpsMessage,
    lastEmitError,
    simulating,
    toggleSimulateDrive,
  } = useDriverTelemetry({
    orderId: resolvedOrderId,
    isActiveOrder,
    routeCoordinates: order?.routeCoordinates,
    currentPosition: livePosition,
    socketRef,
    simulateDriveAllowed,
    onLocalPosition: (pos) => setLivePosition(pos),
  });

  useEffect(() => {
    document.title = order ? `Job ${order.orderNumber} — AeroTrack` : 'Active job — AeroTrack';
  }, [order]);

  const transitionMutation = useMutation({
    mutationFn: (toStatus: OrderStatus) =>
      apiFetch<{ order: Order }>(`/api/v1/orders/${order!.id}/transition`, {
        method: 'POST',
        body: JSON.stringify({
          toStatus,
          lat: livePosition?.lat,
          lng: livePosition?.lng,
        }),
      }),
    onSuccess: (_data, toStatus) => {
      setActionError(null);
      setGeofencePrompt(null);
      void queryClient.invalidateQueries({ queryKey: ['order', order?.id] });
      void queryClient.invalidateQueries({ queryKey: ['driver', 'orders'] });
      if (toStatus === 'PLACED') {
        navigate('/driver', { replace: true });
      }
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to update order status.',
      );
    },
  });

  const completeMutation = useMutation({
    mutationFn: (otp: string) =>
      apiFetch<{ order: Order }>(`/api/v1/orders/${order!.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          otp,
          lat: livePosition?.lat,
          lng: livePosition?.lng,
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      setOtpInput('');
      setShowOtpForm(false);
      setGeofencePrompt(null);
      void queryClient.invalidateQueries({ queryKey: ['order', order?.id] });
      void queryClient.invalidateQueries({ queryKey: ['driver', 'orders'] });
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to verify delivery OTP.',
      );
    },
  });

  function handleOtpSubmit(e: FormEvent) {
    e.preventDefault();
    setActionError(null);
    if (!/^\d{4}$/.test(otpInput.trim())) {
      setActionError('Please enter the 4-digit OTP from the customer.');
      return;
    }
    completeMutation.mutate(otpInput.trim());
  }

  const mapDrivers: MapDriverMarker[] = useMemo(() => {
    if (!isActiveOrder || !livePosition) return [];
    return [
      {
        id: livePosition.driverId,
        label: formatDisplayName(user?.fullName) || 'You',
        lat: livePosition.lat,
        lng: livePosition.lng,
        headingDeg: livePosition.headingDeg,
        category: order?.status === 'ASSIGNED' ? 'assigned' : 'on_the_way',
      },
    ];
  }, [isActiveOrder, livePosition, user?.fullName, order?.status]);

  const isLoading = (!id && listQuery.isLoading) || (Boolean(resolvedOrderId) && orderQuery.isLoading);
  const error = (!id && listQuery.error) || orderQuery.error;
  const nextStep = order ? PRIMARY_NEXT_STEP[order.status] : undefined;

  return (
    <div className="stack-lg">
      <div>
        <Link
          to="/driver"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: '0.88rem',
            fontWeight: 500,
            color: 'var(--color-ink-secondary)',
          }}
        >
          <ArrowLeft size={16} strokeWidth={2} />
          <span>Back to home</span>
        </Link>
      </div>

      {isLoading && <CardSkeleton count={3} />}

      {!isLoading && error && (
        <ErrorState
          title="Could not load job details"
          message={error instanceof Error ? error.message : undefined}
          onRetry={() => {
            if (!id) void listQuery.refetch();
            if (resolvedOrderId) void orderQuery.refetch();
          }}
        />
      )}

      {!isLoading && !error && !resolvedOrderId && (
        <EmptyState
          icon={<ClipboardList size={22} strokeWidth={1.8} />}
          title="No active job"
          description="You do not have an active delivery right now. Return to Home to wait for your next assignment."
          action={
            <Link to="/driver" className="btn btn-primary btn-lg">
              Go to home
            </Link>
          }
        />
      )}

      {order && (
        <>
          {/* Live Route Map for Active Jobs */}
          {isActiveOrder && (
            <BengaluruMap
              pickup={{ lat: order.pickupLat, lng: order.pickupLng, label: 'Pickup' }}
              drop={{ lat: order.dropLat, lng: order.dropLng, label: 'Drop-off' }}
              routeCoordinates={order.routeCoordinates}
              drivers={mapDrivers}
              reconnecting={connectionState === 'reconnecting'}
            />
          )}

          {/* PostGIS 100m Geofence Confirmation Prompt (Driver must confirm — never auto-transitions) */}
          {geofencePrompt && isActiveOrder && (
            <section className="geofence-banner" role="status" aria-live="polite">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <MapPin size={19} strokeWidth={2} color="var(--color-success)" />
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>{geofencePrompt.message}</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--color-ink-secondary)' }}>
                    Within {geofencePrompt.distanceMeters} m of destination
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setGeofencePrompt(null)}
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={transitionMutation.isPending}
                  onClick={() => {
                    if (geofencePrompt.suggestedStatus === 'ARRIVED_AT_PICKUP') {
                      transitionMutation.mutate('ARRIVED_AT_PICKUP');
                    } else {
                      setShowOtpForm(true);
                      setGeofencePrompt(null);
                    }
                  }}
                >
                  {geofencePrompt.suggestedStatus === 'ARRIVED_AT_PICKUP'
                    ? 'Confirm arrival'
                    : 'Enter OTP'}
                </button>
              </div>
            </section>
          )}

          <section className="card stack-md">
            <div className="meta-row">
              <div>
                <h1 className="page-title" style={{ fontSize: '1.3rem', marginBottom: 2 }}>
                  {order.orderNumber}
                </h1>
                <p className="page-subtitle">
                  {formatPackageType(order.packageType)} · Placed {formatIstDateTime(order.createdAt)}
                </p>
              </div>
              <StatusBadge status={order.status} />
            </div>

            {/* GPS telemetry notice & dev-only Simulate Drive toggle (disabled in NODE_ENV=production) */}
            {isActiveOrder && (
              <div className="sim-drive-bar">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem' }}>
                  <Navigation
                    size={16}
                    strokeWidth={2}
                    color={
                      gpsStatus === 'permission_denied' || gpsStatus === 'unavailable'
                        ? 'var(--color-warning)'
                        : 'var(--color-primary)'
                    }
                  />
                  <span style={{ color: 'var(--color-ink-secondary)' }}>
                    {gpsMessage || 'Location ready'}
                    {livePosition?.etaMin ? ` · ETA ${livePosition.etaMin} min` : ''}
                  </span>
                </div>
                {simulateDriveAllowed && (
                  <button
                    type="button"
                    className={`btn btn-sm ${simulating ? 'btn-danger-outline' : 'btn-secondary'}`}
                    onClick={toggleSimulateDrive}
                    disabled={!order.routeCoordinates || order.routeCoordinates.length < 2}
                  >
                    {simulating ? (
                      <>
                        <Square size={14} strokeWidth={2} />
                        <span>Stop simulation</span>
                      </>
                    ) : (
                      <>
                        <Play size={14} strokeWidth={2} />
                        <span>Simulate drive</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            )}

            {lastEmitError && (
              <div className="alert-error" role="alert">
                <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{lastEmitError}</span>
              </div>
            )}

            <RouteSummary pickupAddress={order.pickupAddress} dropAddress={order.dropAddress} />

            <div className="meta-row">
              <span>
                {livePosition?.remainingKm !== null && livePosition?.remainingKm !== undefined
                  ? `${livePosition.remainingKm} km remaining`
                  : order.distanceKm !== null
                    ? `${order.distanceKm} km`
                    : 'Distance pending'}
                {livePosition?.etaMin
                  ? ` · about ${livePosition.etaMin} min`
                  : order.estimatedDurationMin !== null
                    ? ` · about ${order.estimatedDurationMin} min`
                    : ''}
              </span>
              <span style={{ fontWeight: 700, fontSize: '1.05rem', color: 'var(--color-ink)' }}>
                Payout {formatInr(order.driverPayoutInr)}
              </span>
            </div>

            {order.notes && (
              <div
                style={{
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--color-surface-subtle)',
                  fontSize: '0.88rem',
                  color: 'var(--color-ink-secondary)',
                }}
              >
                <strong style={{ color: 'var(--color-ink)', fontWeight: 500 }}>Customer note: </strong>
                {order.notes}
              </div>
            )}

            {actionError && (
              <div className="alert-error" role="alert">
                <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{actionError}</span>
              </div>
            )}

            {/* Single Primary State-Driven Action Control */}
            {order.status === 'ASSIGNED' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-lg"
                  disabled={transitionMutation.isPending}
                  onClick={() => transitionMutation.mutate('PLACED')}
                >
                  <X size={18} strokeWidth={2} />
                  <span>Decline</span>
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={transitionMutation.isPending}
                  onClick={() => transitionMutation.mutate('ACCEPTED')}
                >
                  <Check size={18} strokeWidth={2} />
                  <span>Accept</span>
                </button>
              </div>
            )}

            {nextStep && (
              <button
                type="button"
                className="btn btn-primary btn-lg btn-full"
                disabled={transitionMutation.isPending}
                onClick={() => transitionMutation.mutate(nextStep.toStatus)}
              >
                {transitionMutation.isPending ? 'Updating…' : nextStep.label}
              </button>
            )}

            {order.status === 'IN_TRANSIT' && !showOtpForm && (
              <button
                type="button"
                className="btn btn-primary btn-lg btn-full"
                onClick={() => {
                  setActionError(null);
                  setShowOtpForm(true);
                }}
              >
                <KeyRound size={18} strokeWidth={2} />
                <span>Enter OTP and complete</span>
              </button>
            )}

            {order.status === 'IN_TRANSIT' && showOtpForm && (
              <form
                onSubmit={handleOtpSubmit}
                className="stack-md"
                style={{
                  padding: 'var(--space-4)',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--color-surface-subtle)',
                  border: '1px solid var(--color-border)',
                }}
              >
                <div className="field-group">
                  <label htmlFor="delivery-otp-input" className="field-label">
                    Ask the customer for their 4-digit delivery OTP
                  </label>
                  <input
                    id="delivery-otp-input"
                    type="text"
                    inputMode="numeric"
                    pattern="\d{4}"
                    maxLength={4}
                    autoFocus
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="••••"
                    className="otp-input-lg"
                  />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 'var(--space-3)' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-lg"
                    onClick={() => {
                      setShowOtpForm(false);
                      setActionError(null);
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary btn-lg"
                    disabled={completeMutation.isPending || otpInput.length !== 4}
                  >
                    {completeMutation.isPending ? 'Verifying…' : 'Verify and complete'}
                  </button>
                </div>
              </form>
            )}
          </section>

          {order.customerName && (
            <section className="card">
              <h2 className="section-heading">Customer</h2>
              <div className="meta-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                  <span className="state-box-icon" aria-hidden="true">
                    <User size={18} strokeWidth={1.9} />
                  </span>
                  <div>
                    <div style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                      {formatDisplayName(order.customerName)}
                    </div>
                    {order.customerPhone && (
                      <div style={{ fontSize: '0.84rem', color: 'var(--color-ink-secondary)' }}>
                        {order.customerPhone}
                      </div>
                    )}
                  </div>
                </div>
                {order.customerPhone && (
                  <a href={`tel:${order.customerPhone}`} className="btn btn-secondary btn-lg">
                    <Phone size={17} strokeWidth={2} />
                    <span>Call customer</span>
                  </a>
                )}
              </div>
            </section>
          )}

          <section className="card">
            <h2 className="section-heading">Job timeline</h2>
            {order.events && order.events.length > 0 ? (
              <ol className="timeline-list">
                {order.events.map((event) => (
                  <li key={event.id} className="timeline-item">
                    <span className="timeline-dot" aria-hidden="true" />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--color-ink)' }}>
                        {STATUS_LABELS[event.toStatus]}
                      </div>
                      {event.note && (
                        <div style={{ fontSize: '0.85rem', color: 'var(--color-ink-secondary)', marginTop: 2 }}>
                          {event.note}
                        </div>
                      )}
                      <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)', marginTop: 2 }}>
                        {formatIstDateTime(event.createdAt)}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="page-subtitle">No updates yet.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
