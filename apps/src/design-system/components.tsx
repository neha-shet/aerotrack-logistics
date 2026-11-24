import type { ReactNode } from 'react';
import { AlertCircle, Inbox, Navigation, RefreshCw } from 'lucide-react';
import {
  STATUS_LABELS,
  type OrderStatus,
  type PackageType,
  type VehicleType,
} from '@aerotrack/shared';

export function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

const VEHICLE_LABELS: Record<VehicleType, string> = {
  TWO_WHEELER: 'Two-wheeler',
  CARGO_AUTO: 'Cargo auto',
  MINI_TRUCK: 'Mini truck',
};

export function formatVehicleType(type?: VehicleType | null): string {
  if (!type) return 'Vehicle';
  return VEHICLE_LABELS[type] ?? 'Vehicle';
}

const PACKAGE_LABELS: Record<PackageType, string> = {
  DOCUMENTS: 'Documents',
  PARCEL: 'Parcel',
  FOOD: 'Food',
  ELECTRONICS: 'Electronics',
  GROCERIES: 'Groceries',
  FRAGILE: 'Fragile item',
};

export function formatPackageType(type: PackageType): string {
  return PACKAGE_LABELS[type] ?? 'Parcel';
}

export function BrandWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand-mark">
      <span className="brand-mark-icon" aria-hidden="true">
        <Navigation size={17} strokeWidth={2} />
      </span>
      {!compact && <span>AeroTrack</span>}
    </span>
  );
}

type BadgeTone = 'neutral' | 'info' | 'assigned' | 'success' | 'warning' | 'danger';

const STATUS_TONE: Record<OrderStatus, BadgeTone> = {
  PLACED: 'warning',
  ASSIGNED: 'assigned',
  ACCEPTED: 'info',
  ARRIVED_AT_PICKUP: 'info',
  PICKED_UP: 'info',
  IN_TRANSIT: 'info',
  DELIVERED: 'success',
  CANCELLED: 'neutral',
  FAILED: 'danger',
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  const tone = STATUS_TONE[status] ?? 'neutral';
  return (
    <span className={`status-badge status-badge-${tone}`}>
      <span className="status-dot" aria-hidden="true" />
      <span>{STATUS_LABELS[status]}</span>
    </span>
  );
}

export function PresenceBadge({ online }: { online: boolean }) {
  return (
    <span className={`status-badge ${online ? 'status-badge-success' : 'status-badge-neutral'}`}>
      <span className="status-dot" aria-hidden="true" />
      <span>{online ? 'Online' : 'Offline'}</span>
    </span>
  );
}

export function RouteSummary({
  pickupAddress,
  dropAddress,
}: {
  pickupAddress: string;
  dropAddress: string;
}) {
  return (
    <div className="route-stops">
      <div className="route-stop">
        <span className="route-stop-dot route-stop-dot-pickup" aria-hidden="true" />
        <div>
          <div className="route-stop-label">Pickup</div>
          <div className="route-stop-addr">{pickupAddress}</div>
        </div>
      </div>
      <div className="route-stop">
        <span className="route-stop-dot route-stop-dot-drop" aria-hidden="true" />
        <div>
          <div className="route-stop-label">Drop-off</div>
          <div className="route-stop-addr">{dropAddress}</div>
        </div>
      </div>
    </div>
  );
}

export function CardSkeleton({ count = 2 }: { count?: number }) {
  return (
    <div className="stack-md" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="card stack-md">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <div className="skeleton" style={{ width: '40%', height: 18 }} />
            <div className="skeleton" style={{ width: 92, height: 24 }} />
          </div>
          <div className="skeleton" style={{ width: '82%', height: 15 }} />
          <div className="skeleton" style={{ width: '68%', height: 15 }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <div className="skeleton" style={{ width: 96, height: 14 }} />
            <div className="skeleton" style={{ width: 64, height: 14 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 5, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div className="table-wrap" aria-busy="true" aria-label="Loading table">
      <table className="data-table">
        <thead>
          <tr>
            {Array.from({ length: columns }).map((_, c) => (
              <th key={c}>
                <div className="skeleton" style={{ width: 80, height: 14 }} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }).map((_, r) => (
            <tr key={r}>
              {Array.from({ length: columns }).map((__, c) => (
                <td key={c}>
                  <div
                    className="skeleton"
                    style={{ width: c === 0 ? 110 : c === 1 ? 140 : 88, height: 15 }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="state-box">
      <div className="state-box-icon" aria-hidden="true">
        {icon ?? <Inbox size={20} strokeWidth={1.8} />}
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function ErrorState({
  title = 'Could not load data',
  message,
  onRetry,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="state-box" role="alert">
      <div className="state-box-icon state-box-icon-error" aria-hidden="true">
        <AlertCircle size={20} strokeWidth={1.8} />
      </div>
      <h3>{title}</h3>
      <p>{message || 'Please check your connection and try again.'}</p>
      {onRetry && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          <RefreshCw size={15} strokeWidth={2} />
          <span>Try again</span>
        </button>
      )}
    </div>
  );
}
