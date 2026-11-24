import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, WifiOff } from 'lucide-react';
import {
  BENGALURU_BOUNDS,
  BENGALURU_CENTER,
  type Hub,
} from '@aerotrack/shared';

// Keyless, watermark-free OpenStreetMap tiles with full attribution
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = '&copy; OpenStreetMap contributors';

export type FleetMarkerCategory = 'available' | 'assigned' | 'on_the_way' | 'offline';

export interface MapDriverMarker {
  id: string;
  label: string;
  lat: number;
  lng: number;
  headingDeg: number;
  category: FleetMarkerCategory;
  isStale?: boolean;
  selected?: boolean;
}

export interface MapStopPoint {
  lat: number;
  lng: number;
  label?: string;
}

const CATEGORY_COLORS: Record<FleetMarkerCategory, string> = {
  available: '#15803d',
  assigned: '#6d28d9',
  on_the_way: '#1d4ed8',
  offline: '#64748b',
};

function createStopPinIcon(color: string, letter: string) {
  return L.divIcon({
    className: 'aerotrack-stop-pin',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:${color};color:#ffffff;font-family:Inter,sans-serif;font-size:12px;font-weight:700;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(15,23,42,0.28);">${letter}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

function createHubPinIcon() {
  return L.divIcon({
    className: 'aerotrack-hub-pin',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:6px;background:#334155;color:#ffffff;font-family:Inter,sans-serif;font-size:11px;font-weight:700;border:2px solid #ffffff;box-shadow:0 1px 4px rgba(15,23,42,0.26);">H</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

function createVehicleIcon(color: string, headingDeg: number, selected = false, isStale = false) {
  const ring = selected
    ? 'box-shadow:0 0 0 4px rgba(29,78,216,0.28), 0 3px 10px rgba(15,23,42,0.3);'
    : 'box-shadow:0 2px 8px rgba(15,23,42,0.28);';
  const opacity = isStale ? '0.62' : '1';
  return L.divIcon({
    className: 'aerotrack-vehicle-pin',
    html: `<div style="width:36px;height:36px;border-radius:50%;background:${color};border:2.5px solid #ffffff;display:flex;align-items:center;justify-content:center;opacity:${opacity};${ring}">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" style="transform:rotate(${Math.round(headingDeg)}deg);transform-origin:center;transition:transform 250ms linear;">
        <path d="M12 3L19 20L12 16.5L5 20L12 3Z" fill="#ffffff"/>
      </svg>
    </div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

/**
 * Splits an OSRM route polyline into [travelled, remaining] at the closest vertex
 * to the driver's live position.
 */
function splitRouteAtDriver(
  coords: [number, number][],
  driver: { lat: number; lng: number } | null,
): { travelled: [number, number][]; remaining: [number, number][] } {
  if (!coords || coords.length < 2) {
    return { travelled: [], remaining: coords ?? [] };
  }
  if (!driver) {
    return { travelled: [], remaining: coords };
  }

  let bestIdx = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < coords.length; i++) {
    const [lat, lng] = coords[i]!;
    const dLat = lat - driver.lat;
    const dLng = lng - driver.lng;
    const dSq = dLat * dLat + dLng * dLng;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }

  const travelled: [number, number][] = [
    ...coords.slice(0, bestIdx + 1),
    [driver.lat, driver.lng],
  ];
  const remaining: [number, number][] = [
    [driver.lat, driver.lng],
    ...coords.slice(bestIdx),
  ];
  return { travelled, remaining };
}

interface AnimatedMarkerState {
  marker: L.Marker;
  currentLat: number;
  currentLng: number;
  currentHeading: number;
  rafId: number | null;
  category: FleetMarkerCategory;
  selected: boolean;
  isStale: boolean;
}

export function BengaluruMap({
  pickup,
  drop,
  routeCoordinates,
  drivers = [],
  hubs = [],
  selectedDriverId,
  onSelectDriver,
  reconnecting = false,
  className = 'live-map-canvas',
  children,
}: {
  pickup?: MapStopPoint | null;
  drop?: MapStopPoint | null;
  routeCoordinates?: [number, number][] | null;
  drivers?: MapDriverMarker[];
  hubs?: Hub[];
  selectedDriverId?: string | null;
  onSelectDriver?: (driverId: string) => void;
  reconnecting?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pickupRef = useRef<L.Marker | null>(null);
  const dropRef = useRef<L.Marker | null>(null);
  const travelledLineRef = useRef<L.Polyline | null>(null);
  const remainingLineRef = useRef<L.Polyline | null>(null);
  const hubMarkersRef = useRef<L.Marker[]>([]);
  const driverMarkersRef = useRef<Map<string, AnimatedMarkerState>>(new Map());
  const hasAutoFitRef = useRef(false);
  const [userPanned, setUserPanned] = useState(false);

  const onSelectDriverRef = useRef(onSelectDriver);
  onSelectDriverRef.current = onSelectDriver;

  // 1. Initialize Leaflet map once with Bengaluru bounds & keyless CARTO Voyager tiles
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const bounds = L.latLngBounds(
      [BENGALURU_BOUNDS.minLat - 0.02, BENGALURU_BOUNDS.minLng - 0.02],
      [BENGALURU_BOUNDS.maxLat + 0.02, BENGALURU_BOUNDS.maxLng + 0.02],
    );

    const map = L.map(el, {
      center: [BENGALURU_CENTER.lat, BENGALURU_CENTER.lng],
      zoom: 12,
      minZoom: 11,
      maxZoom: 18,
      maxBounds: bounds,
      zoomControl: true,
    });

    L.tileLayer(TILE_URL, {
      attribution: TILE_ATTRIBUTION,
      maxZoom: 19,
    }).addTo(map);

    map.on('dragstart', () => setUserPanned(true));
    map.on('zoomstart', (ev) => {
      if ((ev as unknown as { sourceTarget?: unknown }).sourceTarget) {
        // Keep recentre available whenever user zooms
      }
    });

    mapRef.current = map;
    setTimeout(() => map.invalidateSize(), 120);

    return () => {
      for (const state of driverMarkersRef.current.values()) {
        if (state.rafId !== null) cancelAnimationFrame(state.rafId);
      }
      driverMarkersRef.current.clear();
      map.remove();
      mapRef.current = null;
      pickupRef.current = null;
      dropRef.current = null;
      travelledLineRef.current = null;
      remainingLineRef.current = null;
      hubMarkersRef.current = [];
      hasAutoFitRef.current = false;
    };
  }, []);

  // 2. Render Bengaluru hub markers (Admin live map)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    for (const m of hubMarkersRef.current) m.remove();
    hubMarkersRef.current = hubs.map((hub) => {
      const m = L.marker([hub.lat, hub.lng], {
        icon: createHubPinIcon(),
        title: `${hub.name} (${hub.locality})`,
      }).addTo(map);
      m.bindTooltip(`${hub.name} · ${hub.locality}`, { direction: 'top', offset: [0, -10] });
      return m;
    });
  }, [hubs]);

  // 3. Render pickup & drop stop pins + split OSRM route polyline
  const primaryDriver = drivers.length === 1 ? drivers[0]! : null;

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (pickup) {
      if (!pickupRef.current) {
        pickupRef.current = L.marker([pickup.lat, pickup.lng], {
          icon: createStopPinIcon('#1d4ed8', 'P'),
          title: pickup.label || 'Pickup',
        }).addTo(map);
      } else {
        pickupRef.current.setLatLng([pickup.lat, pickup.lng]);
      }
    } else if (pickupRef.current) {
      pickupRef.current.remove();
      pickupRef.current = null;
    }

    if (drop) {
      if (!dropRef.current) {
        dropRef.current = L.marker([drop.lat, drop.lng], {
          icon: createStopPinIcon('#15803d', 'D'),
          title: drop.label || 'Drop-off',
        }).addTo(map);
      } else {
        dropRef.current.setLatLng([drop.lat, drop.lng]);
      }
    } else if (dropRef.current) {
      dropRef.current.remove();
      dropRef.current = null;
    }

    if (travelledLineRef.current) {
      travelledLineRef.current.remove();
      travelledLineRef.current = null;
    }
    if (remainingLineRef.current) {
      remainingLineRef.current.remove();
      remainingLineRef.current = null;
    }

    if (routeCoordinates && routeCoordinates.length >= 2) {
      const { travelled, remaining } = splitRouteAtDriver(
        routeCoordinates,
        primaryDriver ? { lat: primaryDriver.lat, lng: primaryDriver.lng } : null,
      );

      if (travelled.length >= 2) {
        travelledLineRef.current = L.polyline(travelled, {
          color: '#94a3b8',
          weight: 4,
          opacity: 0.72,
          dashArray: '6 6',
        }).addTo(map);
      }

      if (remaining.length >= 2) {
        remainingLineRef.current = L.polyline(remaining, {
          color: '#1d4ed8',
          weight: 5,
          opacity: 0.92,
          lineJoin: 'round',
          lineCap: 'round',
        }).addTo(map);
      }
    }
  }, [pickup, drop, routeCoordinates, primaryDriver?.lat, primaryDriver?.lng]);

  // 4. Smoothly animate driver vehicle markers via requestAnimationFrame (zero teleporting)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set(drivers.map((d) => d.id));
    for (const [id, existing] of driverMarkersRef.current.entries()) {
      if (!activeIds.has(id)) {
        if (existing.rafId !== null) cancelAnimationFrame(existing.rafId);
        existing.marker.remove();
        driverMarkersRef.current.delete(id);
      }
    }

    for (const drv of drivers) {
      const isSelected = Boolean(drv.selected || (selectedDriverId && drv.id === selectedDriverId));
      const color = CATEGORY_COLORS[drv.category];
      const existing = driverMarkersRef.current.get(drv.id);

      if (!existing) {
        const marker = L.marker([drv.lat, drv.lng], {
          icon: createVehicleIcon(color, drv.headingDeg, isSelected, Boolean(drv.isStale)),
          title: drv.label,
          zIndexOffset: isSelected ? 600 : 300,
        }).addTo(map);

        marker.on('click', () => {
          onSelectDriverRef.current?.(drv.id);
        });

        driverMarkersRef.current.set(drv.id, {
          marker,
          currentLat: drv.lat,
          currentLng: drv.lng,
          currentHeading: drv.headingDeg,
          rafId: null,
          category: drv.category,
          selected: isSelected,
          isStale: Boolean(drv.isStale),
        });
      } else {
        const styleChanged =
          existing.category !== drv.category ||
          existing.selected !== isSelected ||
          existing.isStale !== Boolean(drv.isStale) ||
          Math.abs(existing.currentHeading - drv.headingDeg) > 4;

        existing.category = drv.category;
        existing.selected = isSelected;
        existing.isStale = Boolean(drv.isStale);
        existing.currentHeading = drv.headingDeg;
        existing.marker.setZIndexOffset(isSelected ? 600 : 300);

        if (styleChanged) {
          existing.marker.setIcon(
            createVehicleIcon(color, drv.headingDeg, isSelected, Boolean(drv.isStale)),
          );
        }

        const startLat = existing.currentLat;
        const startLng = existing.currentLng;
        const deltaLat = drv.lat - startLat;
        const deltaLng = drv.lng - startLng;

        if (Math.abs(deltaLat) > 1e-6 || Math.abs(deltaLng) > 1e-6) {
          if (existing.rafId !== null) cancelAnimationFrame(existing.rafId);
          const durationMs = 1100;
          const startTime = performance.now();

          const step = (now: number) => {
            const rawT = Math.min(1, (now - startTime) / durationMs);
            const eased = 1 - Math.pow(1 - rawT, 3);
            const nextLat = startLat + deltaLat * eased;
            const nextLng = startLng + deltaLng * eased;
            existing.currentLat = nextLat;
            existing.currentLng = nextLng;
            existing.marker.setLatLng([nextLat, nextLng]);
            if (rawT < 1) {
              existing.rafId = requestAnimationFrame(step);
            } else {
              existing.rafId = null;
            }
          };
          existing.rafId = requestAnimationFrame(step);
        }
      }
    }
  }, [drivers, selectedDriverId]);

  function fitAllPoints() {
    const map = mapRef.current;
    if (!map) return;
    const pts: [number, number][] = [];
    if (pickup) pts.push([pickup.lat, pickup.lng]);
    if (drop) pts.push([drop.lat, drop.lng]);
    for (const d of drivers) pts.push([d.lat, d.lng]);
    if (pts.length === 0) {
      for (const h of hubs) pts.push([h.lat, h.lng]);
    }

    if (pts.length >= 2) {
      map.fitBounds(L.latLngBounds(pts).pad(0.22), { maxZoom: 15 });
    } else if (pts.length === 1) {
      map.setView(pts[0]!, 14);
    } else {
      map.setView([BENGALURU_CENTER.lat, BENGALURU_CENTER.lng], 12);
    }
    setUserPanned(false);
  }

  // 5. Auto-fit once when initial points arrive (and never hijack user pan afterwards)
  useEffect(() => {
    if (hasAutoFitRef.current || userPanned) return;
    const hasPoints = Boolean(pickup || drop || drivers.length > 0 || hubs.length > 0);
    if (!hasPoints) return;
    hasAutoFitRef.current = true;
    fitAllPoints();
  }, [pickup, drop, drivers.length, hubs.length, userPanned]);

  return (
    <div className="live-map-card">
      <div
        ref={containerRef}
        className={className}
        role="region"
        aria-label="Bengaluru live delivery map"
      />

      <div className="map-overlay-top-left">
        {reconnecting && (
          <div className="reconnecting-pill" role="status" aria-live="polite">
            <WifiOff size={14} strokeWidth={2} />
            <span>Reconnecting…</span>
          </div>
        )}
      </div>

      <div className="map-overlay-top-right">
        <button
          type="button"
          className="map-recenter-btn"
          onClick={fitAllPoints}
          aria-label="Recentre map"
        >
          <Crosshair size={15} strokeWidth={2} />
          <span>Recentre</span>
        </button>
      </div>

      {children}
    </div>
  );
}
