import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, Clock, KeyRound, Phone, Truck, X } from 'lucide-react';
import {
  ACTIVE_DRIVER_ORDER_STATUSES,
  STATUS_LABELS,
  canCancelOrder,
  formatDisplayName,
  formatIstDateTime,
  isTerminalStatus,
  type LiveDriverPosition,
  type Order,
} from '@aerotrack/shared';
import { apiFetch, ApiClientError } from '../lib/api.ts';
import { useLiveOrderTracking } from '../lib/socket.ts';
import { BengaluruMap, type MapDriverMarker } from '../components/BengaluruMap.tsx';
import {
  CardSkeleton,
  ErrorState,
  RouteSummary,
  StatusBadge,
  formatInr,
  formatPackageType,
  formatVehicleType,
} from '../design-system/components.tsx';
import { useDialogAccessibility } from '../design-system/useDialogA11y.ts';

export function CustomerOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [showCancelModal, setShowCancelModal] = useState(false);
  const cancelModalRef = useRef<HTMLDivElement | null>(null);
  useDialogAccessibility(showCancelModal, () => setShowCancelModal(false), cancelModalRef);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [livePosition, setLivePosition] = useState<LiveDriverPosition | null>(null);

  const orderQuery = useQuery({
    queryKey: ['order', id],
    queryFn: () => apiFetch<{ order: Order }>(`/api/v1/orders/${id}`),
    enabled: Boolean(id),
  });

  const order = orderQuery.data?.order;
  const isTrackable = Boolean(
    order && order.driverId && ACTIVE_DRIVER_ORDER_STATUSES.includes(order.status),
  );

  // Immediately seed live driver marker from Redis position returned by GET /orders/:id (no wait for next ping)
  useEffect(() => {
    if (!order) return;
    if (isTrackable && order.latestDriverPosition) {
      setLivePosition((prev) => {
        if (!prev) return order.latestDriverPosition!;
        const prevMs = new Date(prev.timestamp).getTime();
        const nextMs = new Date(order.latestDriverPosition!.timestamp).getTime();
        return nextMs >= prevMs ? order.latestDriverPosition! : prev;
      });
    } else if (!isTrackable) {
      setLivePosition(null);
    }
  }, [order, isTrackable]);

  const { connectionState } = useLiveOrderTracking(id, {
    enabled: Boolean(order && !isTerminalStatus(order.status)),
    onPosition: (pos) => {
      if (isTrackable) setLivePosition(pos);
    },
  });

  useEffect(() => {
    document.title = order ? `${order.orderNumber} — AeroTrack` : 'Order details — AeroTrack';
  }, [order]);

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ order: Order }>(`/api/v1/orders/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() || undefined }),
      }),
    onSuccess: () => {
      setShowCancelModal(false);
      setCancelReason('');
      setCancelError(null);
      setLivePosition(null);
      void queryClient.invalidateQueries({ queryKey: ['order', id] });
      void queryClient.invalidateQueries({ queryKey: ['customer', 'orders'] });
    },
    onError: (err) => {
      setCancelError(
        err instanceof ApiClientError ? err.message : 'Unable to cancel this order right now.',
      );
    },
  });

  let cachedOtp: string | undefined;
  if (order && !isTerminalStatus(order.status)) {
    try {
      cachedOtp = sessionStorage.getItem(`aerotrack_otp_${order.id}`) ?? undefined;
    } catch {
      cachedOtp = undefined;
    }
  }
  const displayOtp = order?.deliveryOtp || cachedOtp;

  const mapDrivers: MapDriverMarker[] = useMemo(() => {
    if (!isTrackable || !livePosition || !order) return [];
    return [
      {
        id: livePosition.driverId,
        label: formatDisplayName(order.driverName) || 'Delivery partner',
        lat: livePosition.lat,
        lng: livePosition.lng,
        headingDeg: livePosition.headingDeg,
        category: order.status === 'ASSIGNED' ? 'assigned' : 'on_the_way',
        isStale: livePosition.isStale,
      },
    ];
  }, [isTrackable, livePosition, order]);

  const hasRealRoute = Boolean(order?.routeCoordinates && order.routeCoordinates.length >= 2);
  const etaMinutes =
    isTrackable && hasRealRoute
      ? livePosition
        ? livePosition.etaMin ?? null
        : order?.estimatedDurationMin ?? null
      : null;
  const driverFirstName = order?.driverName
    ? formatDisplayName(order.driverName.split(' ')[0])
    : null;

  const refetchOrder = orderQuery.refetch;
  useEffect(() => {
    if (!isTrackable || hasRealRoute) return;
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRetry = () => {
      if (cancelled || attempt >= 4) return;
      const delay = Math.min(10_000, 2000 * Math.pow(2, attempt));
      attempt += 1;
      timer = setTimeout(() => {
        if (!cancelled) {
          void refetchOrder().then(() => scheduleRetry());
        }
      }, delay);
    };
    scheduleRetry();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [isTrackable, hasRealRoute, refetchOrder]);

  return (
    <div className="stack-lg">
      <div>
        <Link
          to="/customer/orders"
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
          <span>Back to orders</span>
        </Link>
      </div>

      {orderQuery.isLoading && <CardSkeleton count={3} />}

      {orderQuery.isError && (
        <ErrorState
          title="Could not load order details"
          message={orderQuery.error instanceof Error ? orderQuery.error.message : undefined}
          onRetry={() => void orderQuery.refetch()}
        />
      )}

      {order && (
        <>
          {/* Live Tracking Map + Bottom Sheet on active deliveries */}
          <div className={isTrackable ? 'tracking-mobile-stack' : 'stack-lg'}>
            {isTrackable && (
              <BengaluruMap
                pickup={{ lat: order.pickupLat, lng: order.pickupLng, label: 'Pickup' }}
                drop={{ lat: order.dropLat, lng: order.dropLng, label: 'Drop-off' }}
                routeCoordinates={hasRealRoute ? order.routeCoordinates : null}
                drivers={mapDrivers}
                reconnecting={connectionState === 'reconnecting'}
              />
            )}

            <section className={isTrackable ? 'eta-sheet-card stack-md' : 'card stack-md'}>
              {isTrackable && !hasRealRoute && (
                <div className="alert-error" role="status">
                  <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>Route unavailable, retrying</span>
                </div>
              )}
              <div className="meta-row">
                <div>
                  <h1 className="page-title" style={{ fontSize: '1.3rem', marginBottom: 2 }}>
                    {isTrackable && etaMinutes !== null
                      ? `Arriving in ${Math.max(1, etaMinutes)} min`
                      : order.orderNumber}
                  </h1>
                  <p className="page-subtitle">
                    {isTrackable ? `${order.orderNumber} · ` : ''}
                    Placed {formatIstDateTime(order.createdAt)} · {formatPackageType(order.packageType)}
                  </p>
                </div>
                <StatusBadge status={order.status} />
              </div>

              {order.status === 'FAILED' && (
                <div className="alert-error" role="alert">
                  <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    Delivery could not be completed:{' '}
                    {order.events?.find((ev) => ev.toStatus === 'FAILED')?.note ||
                      'Reported by delivery partner.'}
                  </span>
                </div>
              )}

              {order.status === 'CANCELLED' && (
                <div className="alert-error" role="alert">
                  <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    Order cancelled:{' '}
                    {order.cancelReason ||
                      order.events?.find((ev) => ev.toStatus === 'CANCELLED')?.note ||
                      'Cancelled before pickup.'}
                  </span>
                </div>
              )}

              {isTrackable && livePosition?.remainingKm !== null && livePosition?.remainingKm !== undefined && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: '0.86rem',
                    color: 'var(--color-primary)',
                    fontWeight: 500,
                  }}
                >
                  <Clock size={15} strokeWidth={2} />
                  <span>
                    {livePosition.remainingKm} km remaining
                    {livePosition.speedKmh > 0 ? ` · ${Math.round(livePosition.speedKmh)} km/h` : ''}
                  </span>
                </div>
              )}

              {/* Driver summary bar inside the sheet when assigned */}
              {order.driverName && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 'var(--space-3)',
                    flexWrap: 'wrap',
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--color-bg)',
                    border: '1px solid var(--color-border)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                    <span className="state-box-icon" aria-hidden="true">
                      <Truck size={19} strokeWidth={1.9} />
                    </span>
                    <div>
                      <div style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                        {driverFirstName || formatDisplayName(order.driverName)}
                      </div>
                      <div style={{ fontSize: '0.84rem', color: 'var(--color-ink-secondary)' }}>
                        {formatVehicleType(order.driverVehicleType)}
                        {order.driverVehicleNumber ? ` · ${order.driverVehicleNumber}` : ''}
                      </div>
                    </div>
                  </div>
                  {order.driverPhone && (
                    <a href={`tel:${order.driverPhone}`} className="btn btn-secondary btn-sm">
                      <Phone size={15} strokeWidth={2} />
                      <span>Call</span>
                    </a>
                  )}
                </div>
              )}

              {displayOtp && !isTerminalStatus(order.status) && (
                <div
                  style={{
                    background: 'var(--color-primary-soft)',
                    border: '1px solid #bfdbfe',
                    borderRadius: 'var(--radius-sm)',
                    padding: 'var(--space-3) var(--space-4)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 'var(--space-3)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <KeyRound size={17} strokeWidth={2} color="var(--color-primary)" />
                    <div>
                      <div style={{ fontWeight: 600, color: 'var(--color-ink)', fontSize: '0.9rem' }}>
                        Delivery confirmation code
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--color-ink-secondary)' }}>
                        Share this code only with the driver at the door
                      </div>
                    </div>
                  </div>
                  <div
                    style={{
                      fontSize: '1.35rem',
                      fontWeight: 700,
                      color: 'var(--color-primary)',
                      letterSpacing: '0.14em',
                      background: 'var(--color-surface)',
                      padding: '4px 14px',
                      borderRadius: 'var(--radius-sm)',
                      border: '1px solid #bfdbfe',
                    }}
                  >
                    {displayOtp}
                  </div>
                </div>
              )}

              <RouteSummary pickupAddress={order.pickupAddress} dropAddress={order.dropAddress} />

              <div className="meta-row">
                <span>
                  {order.distanceKm !== null ? `${order.distanceKm} km` : 'Distance pending'}
                  {order.estimatedDurationMin !== null ? ` · about ${order.estimatedDurationMin} min` : ''}
                </span>
                <span style={{ fontWeight: 700, fontSize: '1.05rem', color: 'var(--color-ink)' }}>
                  {formatInr(order.priceInr)}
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
                  <strong style={{ color: 'var(--color-ink)', fontWeight: 500 }}>Delivery note: </strong>
                  {order.notes}
                </div>
              )}

              {order.cancelReason && (
                <div
                  style={{
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--color-danger-bg)',
                    fontSize: '0.88rem',
                    color: 'var(--color-danger)',
                  }}
                >
                  <strong>Cancellation reason: </strong>
                  {order.cancelReason}
                </div>
              )}

              {canCancelOrder(order.status) && (
                <div style={{ paddingTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() => {
                      setCancelError(null);
                      setShowCancelModal(true);
                    }}
                  >
                    Cancel order
                  </button>
                </div>
              )}
            </section>
          </div>

          <section className="card">
            <h2 className="section-heading">Order timeline</h2>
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
                        {event.actorName ? ` · ${formatDisplayName(event.actorName)}` : ''}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="page-subtitle">No timeline updates yet.</p>
            )}
          </section>
        </>
      )}

      {showCancelModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-dialog-title"
          onClick={() => setShowCancelModal(false)}
        >
          <div className="modal-dialog stack-md" ref={cancelModalRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 id="cancel-dialog-title" className="section-heading" style={{ margin: 0 }}>
                Cancel this order?
              </h2>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setShowCancelModal(false)}
                aria-label="Close dialog"
              >
                <X size={18} strokeWidth={2} />
              </button>
            </div>
            <p className="page-subtitle">
              Your order {order?.orderNumber} can be cancelled because it has not been picked up yet.
            </p>
            {cancelError && (
              <div className="alert-error" role="alert">
                <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{cancelError}</span>
              </div>
            )}
            <div className="field-group">
              <label htmlFor="customer-cancel-reason" className="field-label">
                Reason (optional)
              </label>
              <input
                id="customer-cancel-reason"
                type="text"
                className="field-input"
                placeholder="e.g. Changed pickup schedule"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowCancelModal(false)}
              >
                Keep order
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={cancelMutation.isPending}
                onClick={() => cancelMutation.mutate()}
              >
                {cancelMutation.isPending ? 'Cancelling…' : 'Confirm cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
