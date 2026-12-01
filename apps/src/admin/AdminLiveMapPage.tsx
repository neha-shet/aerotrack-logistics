import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, MapPin, Package, Truck, WifiOff, X } from 'lucide-react';
import {
  DRIVER_STALE_THRESHOLD_SECONDS,
  formatDisplayName,
  formatIstTime,
  type AdminLiveFleetDriver,
  type AdminLiveFleetResponse,
  type LiveDriverPosition,
} from '@aerotrack/shared';
import { apiFetch } from '../lib/api.ts';
import { useAdminLiveFleetSocket } from '../lib/socket.ts';
import {
  BengaluruMap,
  type FleetMarkerCategory,
  type MapDriverMarker,
} from '../components/BengaluruMap.tsx';
import {
  CardSkeleton,
  ErrorState,
  StatusBadge,
  formatVehicleType,
} from '../design-system/components.tsx';

type FilterStatus = 'all' | FleetMarkerCategory;

function classifyDriver(driver: AdminLiveFleetDriver): FleetMarkerCategory {
  if (!driver.isActive || !driver.isOnline) return 'offline';
  if (!driver.activeOrderStatus) return 'available';
  if (driver.activeOrderStatus === 'ASSIGNED') return 'assigned';
  return 'on_the_way';
}

const CATEGORY_LABEL: Record<FleetMarkerCategory, string> = {
  available: 'Available',
  assigned: 'Assigned',
  on_the_way: 'On the way',
  offline: 'Offline',
};

const CATEGORY_BADGE_CLASS: Record<FleetMarkerCategory, string> = {
  available: 'status-badge-success',
  assigned: 'status-badge-assigned',
  on_the_way: 'status-badge-info',
  offline: 'status-badge-neutral',
};

export function AdminLiveMapPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<FilterStatus>('all');
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [liveOverrides, setLiveOverrides] = useState<Record<string, LiveDriverPosition>>({});
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  useEffect(() => {
    document.title = 'Live map — AeroTrack Admin';
    const interval = setInterval(() => setNowTickMs(Date.now()), 15_000);
    return () => clearInterval(interval);
  }, []);

  const fleetQuery = useQuery({
    queryKey: ['admin', 'live-fleet'],
    queryFn: () => apiFetch<AdminLiveFleetResponse>('/api/v1/admin/live-fleet'),
    refetchInterval: 30_000,
  });

  const { connectionState } = useAdminLiveFleetSocket({
    onDriverLocation: (pos) => {
      setLiveOverrides((prev) => ({ ...prev, [pos.driverId]: pos }));
    },
    onFleetChange: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'live-fleet'] });
    },
  });

  const mergedDrivers: AdminLiveFleetDriver[] = useMemo(() => {
    const base = fleetQuery.data?.drivers ?? [];
    return base.map((drv) => {
      const ov = liveOverrides[drv.id];
      const lastPingAt = ov?.timestamp ?? drv.lastPingAt;
      const lastPingMs = lastPingAt ? new Date(lastPingAt).getTime() : 0;
      const isStale =
        drv.isActive &&
        drv.isOnline &&
        (!lastPingMs || nowTickMs - lastPingMs > DRIVER_STALE_THRESHOLD_SECONDS * 1000);

      return {
        ...drv,
        lat: ov?.lat ?? drv.lat,
        lng: ov?.lng ?? drv.lng,
        speedKmh: ov?.speedKmh ?? drv.speedKmh,
        headingDeg: ov?.headingDeg ?? drv.headingDeg,
        lastPingAt,
        isStale,
        etaMin: ov?.etaMin !== undefined && ov.etaMin !== null ? ov.etaMin : drv.etaMin,
        remainingKm:
          ov?.remainingKm !== undefined && ov.remainingKm !== null ? ov.remainingKm : drv.remainingKm,
      };
    });
  }, [fleetQuery.data?.drivers, liveOverrides, nowTickMs]);

  const counts = useMemo(() => {
    const c: Record<FilterStatus, number> = {
      all: mergedDrivers.length,
      available: 0,
      assigned: 0,
      on_the_way: 0,
      offline: 0,
    };
    for (const d of mergedDrivers) {
      c[classifyDriver(d)] += 1;
    }
    return c;
  }, [mergedDrivers]);

  const filteredDrivers = useMemo(() => {
    if (statusFilter === 'all') return mergedDrivers;
    return mergedDrivers.filter((d) => classifyDriver(d) === statusFilter);
  }, [mergedDrivers, statusFilter]);

  const mapDrivers: MapDriverMarker[] = useMemo(
    () =>
      filteredDrivers
        .filter((d) => d.lat !== null && d.lng !== null)
        .map((d) => ({
          id: d.id,
          label: formatDisplayName(d.fullName),
          lat: d.lat!,
          lng: d.lng!,
          headingDeg: d.headingDeg,
          category: classifyDriver(d),
          isStale: d.isStale,
          selected: d.id === selectedDriverId,
        })),
    [filteredDrivers, selectedDriverId],
  );

  const selectedDriver = useMemo(
    () => mergedDrivers.find((d) => d.id === selectedDriverId) ?? null,
    [mergedDrivers, selectedDriverId],
  );

  const hubs = fleetQuery.data?.hubs ?? [];

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Live map</h1>
          <p className="page-subtitle">
            {fleetQuery.isLoading
              ? 'Loading Bengaluru fleet…'
              : `${counts.available + counts.assigned + counts.on_the_way} partners online across Bengaluru`}
          </p>
        </div>

        <div className="filter-pills" role="tablist" aria-label="Filter drivers by status">
          {(
            [
              ['all', `All (${counts.all})`],
              ['available', `Available (${counts.available})`],
              ['assigned', `Assigned (${counts.assigned})`],
              ['on_the_way', `On the way (${counts.on_the_way})`],
              ['offline', `Offline (${counts.offline})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={statusFilter === key}
              className={`filter-pill ${statusFilter === key ? 'active' : ''}`}
              onClick={() => setStatusFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {fleetQuery.isLoading && <CardSkeleton count={2} />}

      {fleetQuery.isError && (
        <ErrorState
          title="Could not load Bengaluru fleet map"
          message={fleetQuery.error instanceof Error ? fleetQuery.error.message : undefined}
          onRetry={() => void fleetQuery.refetch()}
        />
      )}

      {!fleetQuery.isLoading && !fleetQuery.isError && (
        <div className="admin-live-grid">
          <BengaluruMap
            drivers={mapDrivers}
            hubs={hubs}
            routeCoordinates={selectedDriver?.activeOrderRouteCoordinates ?? null}
            selectedDriverId={selectedDriverId}
            onSelectDriver={(drvId) => setSelectedDriverId(drvId)}
            reconnecting={connectionState === 'reconnecting'}
            showLegend
            className="live-map-canvas-admin"
          >
            {selectedDriver && (
              <div className="map-floating-card stack-md" style={{ gap: 'var(--space-3)' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.98rem', color: 'var(--color-ink)' }}>
                      {formatDisplayName(selectedDriver.fullName)}
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--color-ink-secondary)' }}>
                      {formatVehicleType(selectedDriver.vehicleType)}
                      {selectedDriver.vehicleNumber ? ` · ${selectedDriver.vehicleNumber}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-icon"
                    style={{ width: 32, height: 32 }}
                    onClick={() => setSelectedDriverId(null)}
                    aria-label="Close driver details"
                  >
                    <X size={16} strokeWidth={2} />
                  </button>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <span className={`status-badge ${CATEGORY_BADGE_CLASS[classifyDriver(selectedDriver)]}`}>
                    <span className="status-dot" aria-hidden="true" />
                    <span>{CATEGORY_LABEL[classifyDriver(selectedDriver)]}</span>
                  </span>

                  {/* Show "No signal" strictly on this driver only after 60s without a ping */}
                  {selectedDriver.isStale && (
                    <span className="status-badge status-badge-warning">
                      <WifiOff size={13} strokeWidth={2} />
                      <span>No signal</span>
                    </span>
                  )}
                </div>

                {selectedDriver.activeOrderNumber ? (
                  <div
                    style={{
                      padding: 'var(--space-2) var(--space-3)',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--color-bg)',
                      border: '1px solid var(--color-border)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      fontSize: '0.83rem',
                    }}
                  >
                    <div className="meta-row">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600, color: 'var(--color-ink)' }}>
                        <Package size={14} strokeWidth={2} />
                        <span>{selectedDriver.activeOrderNumber}</span>
                      </span>
                      {selectedDriver.activeOrderStatus && (
                        <StatusBadge status={selectedDriver.activeOrderStatus} />
                      )}
                    </div>
                    {selectedDriver.etaMin !== null && (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--color-primary)', fontWeight: 500 }}>
                        <Clock size={14} strokeWidth={2} />
                        <span>
                          ETA {Math.max(1, selectedDriver.etaMin)} min
                          {selectedDriver.remainingKm !== null ? ` · ${selectedDriver.remainingKm} km` : ''}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ fontSize: '0.83rem', color: 'var(--color-ink-secondary)' }}>
                    No active order assigned
                  </div>
                )}

                <div className="meta-row" style={{ fontSize: '0.78rem' }}>
                  <span>{selectedDriver.phone}</span>
                  <span>
                    Last update: {selectedDriver.lastPingAt ? formatIstTime(selectedDriver.lastPingAt) : '—'}
                  </span>
                </div>
              </div>
            )}
          </BengaluruMap>

          {/* Synchronized Driver List Sidebar */}
          <aside className="card stack-md" style={{ padding: 'var(--space-4)' }} aria-label="Live driver list">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 className="section-heading" style={{ margin: 0, fontSize: '0.95rem' }}>
                Delivery partners
              </h2>
              <span style={{ fontSize: '0.8rem', color: 'var(--color-ink-muted)' }}>
                {filteredDrivers.length} shown
              </span>
            </div>

            <div className="admin-fleet-list">
              {filteredDrivers.map((drv) => {
                const cat = classifyDriver(drv);
                return (
                  <button
                    key={drv.id}
                    type="button"
                    className={`admin-fleet-item ${selectedDriverId === drv.id ? 'selected' : ''}`}
                    onClick={() => setSelectedDriverId(drv.id)}
                  >
                    <div className="meta-row" style={{ width: '100%' }}>
                      <span style={{ fontWeight: 600, color: 'var(--color-ink)', fontSize: '0.9rem' }}>
                        {formatDisplayName(drv.fullName)}
                      </span>
                      <span className={`status-badge ${CATEGORY_BADGE_CLASS[cat]}`}>
                        <span className="status-dot" aria-hidden="true" />
                        <span>{CATEGORY_LABEL[cat]}</span>
                      </span>
                    </div>

                    <div className="meta-row" style={{ width: '100%', fontSize: '0.8rem' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Truck size={13} strokeWidth={2} />
                        <span>{drv.vehicleNumber || formatVehicleType(drv.vehicleType)}</span>
                      </span>
                      {drv.isStale ? (
                        <span style={{ color: 'var(--color-warning)', fontWeight: 500 }}>
                          No signal
                        </span>
                      ) : drv.activeOrderNumber ? (
                        <span style={{ color: 'var(--color-primary)', fontWeight: 500 }}>
                          {drv.activeOrderNumber}
                          {drv.etaMin !== null ? ` · ${Math.max(1, drv.etaMin)}m` : ''}
                        </span>
                      ) : (
                        <span>{drv.lastPingAt ? formatIstTime(drv.lastPingAt) : '—'}</span>
                      )}
                    </div>
                  </button>
                );
              })}

              {filteredDrivers.length === 0 && (
                <div style={{ padding: 'var(--space-5)', textAlign: 'center', color: 'var(--color-ink-muted)', fontSize: '0.86rem' }}>
                  <MapPin size={18} strokeWidth={1.8} style={{ marginBottom: 6 }} />
                  <div>No drivers match this filter.</div>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
