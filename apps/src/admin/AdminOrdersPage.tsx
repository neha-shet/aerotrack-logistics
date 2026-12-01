import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Package,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ORDER_STATUSES,
  STATUS_LABELS,
  canCancelOrder,
  formatDisplayName,
  formatIstDateTime,
  formatShortBengaluruAddress,
  type EligibleDriver,
  type Order,
  type OrderStatus,
  type PaginatedOrdersResponse,
} from '@aerotrack/shared';
import { apiFetch, ApiClientError } from '../lib/api.ts';
import { useRealtimeSync } from '../lib/socket.ts';
import {
  EmptyState,
  ErrorState,
  RouteSummary,
  StatusBadge,
  TableSkeleton,
  formatInr,
  formatPackageType,
  formatVehicleType,
} from '../design-system/components.tsx';
import { useDialogAccessibility } from '../design-system/useDialogA11y.ts';

const REASSIGNABLE_STATUSES: readonly OrderStatus[] = [
  'PLACED',
  'ASSIGNED',
  'ACCEPTED',
  'ARRIVED_AT_PICKUP',
];

function OrderSideDrawer({
  orderId,
  onClose,
}: {
  orderId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const drawerRef = useRef<HTMLDivElement | null>(null);
  useDialogAccessibility(true, onClose, drawerRef);
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const detailQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => apiFetch<{ order: Order }>(`/api/v1/orders/${orderId}`),
  });

  const order = detailQuery.data?.order;
  const canAssign = Boolean(order && REASSIGNABLE_STATUSES.includes(order.status));
  const canCancel = Boolean(order && canCancelOrder(order.status));

  const eligibleQuery = useQuery({
    queryKey: ['admin', 'eligible-drivers', orderId],
    queryFn: () =>
      apiFetch<{ drivers: EligibleDriver[] }>(`/api/v1/admin/orders/${orderId}/eligible-drivers`),
    enabled: canAssign,
  });

  const assignMutation = useMutation({
    mutationFn: (driverId: string) =>
      apiFetch<{ order: Order }>(`/api/v1/admin/orders/${orderId}/assign`, {
        method: 'POST',
        body: JSON.stringify({
          driverId,
          reassign: order?.status !== 'PLACED',
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'drivers'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'eligible-drivers', orderId] });
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to assign this driver.',
      );
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ order: Order }>(`/api/v1/orders/${orderId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      }),
    onSuccess: () => {
      setActionError(null);
      setCancelReason('');
      setShowCancelForm(false);
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'drivers'] });
    },
    onError: (err) => {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Unable to cancel this order.',
      );
    },
  });

  function handleCancelSubmit(e: FormEvent) {
    e.preventDefault();
    setActionError(null);
    if (cancelReason.trim().length < 3) {
      setActionError('Please enter a brief cancellation reason (at least 3 characters).');
      return;
    }
    cancelMutation.mutate();
  }

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Order details"
      onClick={onClose}
    >
      <div className="side-drawer" ref={drawerRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="side-drawer-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 className="section-heading" style={{ margin: 0, fontSize: '1.15rem' }}>
                {order ? order.orderNumber : 'Order details'}
              </h2>
              {order && <StatusBadge status={order.status} />}
            </div>
            {order && (
              <p className="page-subtitle" style={{ marginTop: 4 }}>
                Placed {formatIstDateTime(order.createdAt)} · {formatPackageType(order.packageType)}
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Close order drawer"
          >
            <X size={18} strokeWidth={2} />
          </button>
        </div>

        <div className="side-drawer-body">
          {detailQuery.isLoading && (
            <div className="stack-md">
              <div className="skeleton" style={{ width: '60%', height: 18 }} />
              <div className="skeleton" style={{ width: '90%', height: 48 }} />
              <div className="skeleton" style={{ width: '80%', height: 48 }} />
            </div>
          )}

          {detailQuery.isError && (
            <ErrorState
              title="Could not load order"
              message={detailQuery.error instanceof Error ? detailQuery.error.message : undefined}
              onRetry={() => void detailQuery.refetch()}
            />
          )}

          {order && (
            <>
              {actionError && (
                <div className="alert-error" role="alert">
                  <AlertCircle size={17} strokeWidth={2} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Full addresses & fare */}
              <section>
                <h3 className="section-heading" style={{ fontSize: '0.92rem' }}>
                  Route & fare
                </h3>
                <RouteSummary pickupAddress={order.pickupAddress} dropAddress={order.dropAddress} />
                <div className="meta-row">
                  <span>
                    {order.distanceKm !== null ? `${order.distanceKm} km` : 'Distance pending'}
                    {order.estimatedDurationMin !== null
                      ? ` · about ${order.estimatedDurationMin} min`
                      : ''}
                  </span>
                  <span style={{ fontWeight: 700, color: 'var(--color-ink)' }}>
                    {formatInr(order.priceInr)} (Partner payout {formatInr(order.driverPayoutInr)})
                  </span>
                </div>
                {order.notes && (
                  <p style={{ margin: '10px 0 0', fontSize: '0.86rem', color: 'var(--color-ink-secondary)' }}>
                    <strong style={{ color: 'var(--color-ink)', fontWeight: 500 }}>Note: </strong>
                    {order.notes}
                  </p>
                )}
              </section>

              {/* Customer & current driver */}
              <section className="grid-2">
                <div
                  style={{
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-bg)',
                  }}
                >
                  <div className="route-stop-label">Customer</div>
                  <div style={{ fontWeight: 600, fontSize: '0.9rem', marginTop: 2 }}>
                    {formatDisplayName(order.customerName) || '—'}
                  </div>
                  {order.customerPhone && (
                    <div style={{ fontSize: '0.82rem', color: 'var(--color-ink-secondary)' }}>
                      {order.customerPhone}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-bg)',
                  }}
                >
                  <div className="route-stop-label">Assigned driver</div>
                  <div style={{ fontWeight: 600, fontSize: '0.9rem', marginTop: 2 }}>
                    {order.driverName ? formatDisplayName(order.driverName) : 'Unassigned'}
                  </div>
                  {order.driverVehicleNumber && (
                    <div style={{ fontSize: '0.82rem', color: 'var(--color-ink-secondary)' }}>
                      {formatVehicleType(order.driverVehicleType)} · {order.driverVehicleNumber}
                    </div>
                  )}
                </div>
              </section>

              {/* Assign / Reassign — strictly available only before PICKED_UP */}
              {canAssign && (
                <section className="stack-md">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <h3 className="section-heading" style={{ margin: 0, fontSize: '0.92rem' }}>
                      {order.driverId ? 'Reassign to nearby driver' : 'Assign a nearby driver'}
                    </h3>
                    <span style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                      Online & idle, nearest to pickup
                    </span>
                  </div>

                  {eligibleQuery.isLoading && (
                    <div className="skeleton" style={{ width: '100%', height: 64 }} />
                  )}

                  {!eligibleQuery.isLoading && (eligibleQuery.data?.drivers.length ?? 0) === 0 && (
                    <div
                      style={{
                        padding: 'var(--space-3)',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--color-border)',
                        background: 'var(--color-surface-subtle)',
                        fontSize: '0.86rem',
                        color: 'var(--color-ink-secondary)',
                      }}
                    >
                      No online, idle drivers are available right now.
                    </div>
                  )}

                  {!eligibleQuery.isLoading && (eligibleQuery.data?.drivers.length ?? 0) > 0 && (
                    <div className="stack-md" style={{ gap: 'var(--space-2)' }}>
                      {eligibleQuery.data!.drivers.map((drv) => (
                        <div
                          key={drv.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 12,
                            padding: 'var(--space-3)',
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid var(--color-border)',
                            background: 'var(--color-surface)',
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--color-ink)' }}>
                              {formatDisplayName(drv.fullName)}
                            </div>
                            <div style={{ fontSize: '0.8rem', color: 'var(--color-ink-secondary)' }}>
                              {drv.distanceKm} km from pickup · {formatVehicleType(drv.vehicleType)}
                              {drv.vehicleNumber ? ` (${drv.vehicleNumber})` : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={assignMutation.isPending}
                            onClick={() => assignMutation.mutate(drv.id)}
                          >
                            <UserCheck size={15} strokeWidth={2} />
                            <span>{order.driverId ? 'Reassign' : 'Assign'}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Cancel order — strictly before PICKED_UP with required reason */}
              {canCancel && (
                <section className="stack-md">
                  {!showCancelForm ? (
                    <button
                      type="button"
                      className="btn btn-danger-outline btn-sm"
                      style={{ alignSelf: 'flex-start' }}
                      onClick={() => {
                        setActionError(null);
                        setShowCancelForm(true);
                      }}
                    >
                      Cancel order
                    </button>
                  ) : (
                    <form
                      onSubmit={handleCancelSubmit}
                      className="stack-md"
                      style={{
                        padding: 'var(--space-3)',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid #fecaca',
                        background: 'var(--color-danger-bg)',
                      }}
                    >
                      <div className="field-group">
                        <label htmlFor="admin-cancel-reason" className="field-label">
                          Cancellation reason (required)
                        </label>
                        <input
                          id="admin-cancel-reason"
                          type="text"
                          required
                          className="field-input"
                          placeholder="e.g. Customer requested cancellation by phone"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                        />
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setShowCancelForm(false)}
                        >
                          Keep order
                        </button>
                        <button
                          type="submit"
                          className="btn btn-danger btn-sm"
                          disabled={cancelMutation.isPending}
                        >
                          {cancelMutation.isPending ? 'Cancelling…' : 'Confirm cancel'}
                        </button>
                      </div>
                    </form>
                  )}
                </section>
              )}

              {/* Order Timeline */}
              <section>
                <h3 className="section-heading" style={{ fontSize: '0.92rem' }}>
                  Timeline
                </h3>
                {order.events && order.events.length > 0 ? (
                  <ol className="timeline-list">
                    {order.events.map((ev) => (
                      <li key={ev.id} className="timeline-item">
                        <span className="timeline-dot" aria-hidden="true" />
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.88rem', color: 'var(--color-ink)' }}>
                            {STATUS_LABELS[ev.toStatus]}
                          </div>
                          {ev.note && (
                            <div style={{ fontSize: '0.83rem', color: 'var(--color-ink-secondary)', marginTop: 2 }}>
                              {ev.note}
                            </div>
                          )}
                          <div style={{ fontSize: '0.76rem', color: 'var(--color-ink-muted)', marginTop: 2 }}>
                            {formatIstDateTime(ev.createdAt)}
                            {ev.actorName ? ` · ${formatDisplayName(ev.actorName)}` : ''}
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
        </div>
      </div>
    </div>
  );
}

export function AdminOrdersPage() {
  useRealtimeSync();

  const [statusFilter, setStatusFilter] = useState<OrderStatus | 'ALL'>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Orders — AeroTrack Admin';
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const queryParams = new URLSearchParams();
  if (statusFilter !== 'ALL') queryParams.set('status', statusFilter);
  if (debouncedSearch) queryParams.set('search', debouncedSearch);
  if (dateFrom) queryParams.set('dateFrom', dateFrom);
  if (dateTo) queryParams.set('dateTo', dateTo);
  queryParams.set('page', String(page));
  queryParams.set('pageSize', '10');

  const ordersQuery = useQuery({
    queryKey: ['admin', 'orders', statusFilter, debouncedSearch, dateFrom, dateTo, page],
    queryFn: () =>
      apiFetch<PaginatedOrdersResponse>(`/api/v1/admin/orders?${queryParams.toString()}`),
  });

  const data = ordersQuery.data;
  const orders = data?.orders ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 1;

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Orders</h1>
          <p className="page-subtitle">
            {ordersQuery.isLoading
              ? 'Loading Bengaluru orders…'
              : `${total} ${total === 1 ? 'order' : 'orders'} across Bengaluru · click a row to inspect or assign`}
          </p>
        </div>
      </div>

      {/* Filters & Search */}
      <section className="filter-bar" aria-label="Filter orders">
        <div className="filter-field filter-field-search">
          <label htmlFor="orders-search" className="field-label">
            Search order or customer
          </label>
          <div style={{ position: 'relative' }}>
            <Search
              size={16}
              strokeWidth={2}
              color="var(--color-ink-muted)"
              style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              id="orders-search"
              type="search"
              className="field-input"
              style={{ paddingLeft: 36 }}
              placeholder="Order ID, customer name or locality"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
        </div>

        <div className="filter-field">
          <label htmlFor="orders-status" className="field-label">
            Status
          </label>
          <select
            id="orders-status"
            className="field-input"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as OrderStatus | 'ALL');
              setPage(1);
            }}
          >
            <option value="ALL">All statuses</option>
            {ORDER_STATUSES.map((st) => (
              <option key={st} value={st}>
                {STATUS_LABELS[st]}
              </option>
            ))}
          </select>
        </div>

        <div className="filter-field">
          <label htmlFor="orders-date-from" className="field-label">
            From date
          </label>
          <input
            id="orders-date-from"
            type="date"
            className="field-input"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
          />
        </div>

        <div className="filter-field">
          <label htmlFor="orders-date-to" className="field-label">
            To date
          </label>
          <input
            id="orders-date-to"
            type="date"
            className="field-input"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
          />
        </div>

        {(statusFilter !== 'ALL' || searchInput || dateFrom || dateTo) && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setStatusFilter('ALL');
              setSearchInput('');
              setDebouncedSearch('');
              setDateFrom('');
              setDateTo('');
              setPage(1);
            }}
          >
            Clear filters
          </button>
        )}
      </section>

      {ordersQuery.isLoading && <TableSkeleton rows={6} columns={7} />}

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
          title="No matching orders"
          description="Try clearing your filters or searching with a different order ID or customer name."
        />
      )}

      {!ordersQuery.isLoading && !ordersQuery.isError && orders.length > 0 && (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Status</th>
                  <th>Customer</th>
                  <th>Route</th>
                  <th>Driver</th>
                  <th>Fare</th>
                  <th>Placed</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const pickupShort = formatShortBengaluruAddress(order.pickupAddress);
                  const dropShort = formatShortBengaluruAddress(order.dropAddress);
                  return (
                    <tr
                      key={order.id}
                      className="clickable-row"
                      tabIndex={0}
                      aria-label={`Inspect order ${order.orderNumber}`}
                      onClick={() => setSelectedOrderId(order.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedOrderId(order.id);
                        }
                      }}
                    >
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                          {order.orderNumber}
                        </div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                          {formatPackageType(order.packageType)}
                        </div>
                      </td>
                      <td>
                        <StatusBadge status={order.status} />
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 500 }}>
                          {formatDisplayName(order.customerName) || '—'}
                        </div>
                        {order.customerPhone && (
                          <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                            {order.customerPhone}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ fontSize: '0.84rem', color: 'var(--color-ink)', fontWeight: 500 }}>
                          {pickupShort.locality}{' '}
                          <span style={{ fontWeight: 400, color: 'var(--color-ink-secondary)' }}>
                            · {pickupShort.shortLine}
                          </span>
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--color-ink-secondary)', marginTop: 2 }}>
                          To {dropShort.locality} · {dropShort.shortLine}
                        </div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {order.driverName ? (
                          <div>
                            <div style={{ fontWeight: 500 }}>
                              {formatDisplayName(order.driverName)}
                            </div>
                            {order.driverVehicleNumber && (
                              <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                                {order.driverVehicleNumber}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ color: 'var(--color-ink-muted)' }}>Unassigned</span>
                        )}
                      </td>
                      <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {formatInr(order.priceInr)}
                      </td>
                      <td style={{ color: 'var(--color-ink-secondary)', whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
                        {formatIstDateTime(order.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span>
              Page {page} of {totalPages} ({total} {total === 1 ? 'order' : 'orders'})
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={15} strokeWidth={2} />
                <span>Previous</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <span>Next</span>
                <ChevronRight size={15} strokeWidth={2} />
              </button>
            </div>
          </div>
        </>
      )}

      {selectedOrderId && (
        <OrderSideDrawer
          orderId={selectedOrderId}
          onClose={() => setSelectedOrderId(null)}
        />
      )}
    </div>
  );
}
