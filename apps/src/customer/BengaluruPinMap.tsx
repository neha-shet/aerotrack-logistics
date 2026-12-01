import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { BENGALURU_BOUNDS, BENGALURU_CENTER, isWithinBengaluru } from '@aerotrack/shared';

const TILE_URL =
  import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION =
  import.meta.env.VITE_MAP_ATTRIBUTION || '&copy; OpenStreetMap contributors';

export interface SelectedPoint {
  address: string;
  locality: string;
  lat: number;
  lng: number;
}

function createPinIcon(color: string, label: string) {
  return L.divIcon({
    className: 'aerotrack-pin-icon',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:${color};color:#fff;font-family:Inter,sans-serif;font-size:12px;font-weight:700;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(15,23,42,0.28);">${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

export function BengaluruPinMap({
  pickup,
  drop,
  onPinDrag,
  onOutOfBounds,
}: {
  pickup: SelectedPoint | null;
  drop: SelectedPoint | null;
  onPinDrag: (which: 'pickup' | 'drop', lat: number, lng: number) => void;
  onOutOfBounds: (message: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pickupMarkerRef = useRef<L.Marker | null>(null);
  const dropMarkerRef = useRef<L.Marker | null>(null);

  const onPinDragRef = useRef(onPinDrag);
  onPinDragRef.current = onPinDrag;
  const onOutOfBoundsRef = useRef(onOutOfBounds);
  onOutOfBoundsRef.current = onOutOfBounds;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const bounds = L.latLngBounds(
      [BENGALURU_BOUNDS.minLat, BENGALURU_BOUNDS.minLng],
      [BENGALURU_BOUNDS.maxLat, BENGALURU_BOUNDS.maxLng],
    );

    const map = L.map(el, {
      center: [BENGALURU_CENTER.lat, BENGALURU_CENTER.lng],
      zoom: 12,
      minZoom: 11,
      maxZoom: 18,
      maxBounds: bounds.pad(0.05),
      zoomControl: true,
    });

    L.tileLayer(TILE_URL, {
      attribution: TILE_ATTRIBUTION,
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;
    setTimeout(() => map.invalidateSize(), 150);

    return () => {
      map.remove();
      mapRef.current = null;
      pickupMarkerRef.current = null;
      dropMarkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (pickup) {
      if (!pickupMarkerRef.current) {
        const marker = L.marker([pickup.lat, pickup.lng], {
          draggable: true,
          icon: createPinIcon('#1d4ed8', 'P'),
          title: 'Drag to fine-tune pickup pin',
        }).addTo(map);
        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          if (!isWithinBengaluru(pos.lat, pos.lng)) {
            marker.setLatLng([pickup.lat, pickup.lng]);
            onOutOfBoundsRef.current('Pickup pin must remain inside Bengaluru.');
            return;
          }
          onPinDragRef.current('pickup', pos.lat, pos.lng);
        });
        pickupMarkerRef.current = marker;
      } else {
        pickupMarkerRef.current.setLatLng([pickup.lat, pickup.lng]);
      }
    } else if (pickupMarkerRef.current) {
      pickupMarkerRef.current.remove();
      pickupMarkerRef.current = null;
    }

    if (drop) {
      if (!dropMarkerRef.current) {
        const marker = L.marker([drop.lat, drop.lng], {
          draggable: true,
          icon: createPinIcon('#15803d', 'D'),
          title: 'Drag to fine-tune drop-off pin',
        }).addTo(map);
        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          if (!isWithinBengaluru(pos.lat, pos.lng)) {
            marker.setLatLng([drop.lat, drop.lng]);
            onOutOfBoundsRef.current('Drop-off pin must remain inside Bengaluru.');
            return;
          }
          onPinDragRef.current('drop', pos.lat, pos.lng);
        });
        dropMarkerRef.current = marker;
      } else {
        dropMarkerRef.current.setLatLng([drop.lat, drop.lng]);
      }
    } else if (dropMarkerRef.current) {
      dropMarkerRef.current.remove();
      dropMarkerRef.current = null;
    }

    if (pickup && drop) {
      const group = L.latLngBounds([
        [pickup.lat, pickup.lng],
        [drop.lat, drop.lng],
      ]);
      map.fitBounds(group.pad(0.25), { maxZoom: 15 });
    } else if (pickup) {
      map.setView([pickup.lat, pickup.lng], 14);
    } else if (drop) {
      map.setView([drop.lat, drop.lng], 14);
    }
  }, [pickup, drop]);

  return (
    <div>
      <div
        ref={containerRef}
        className="pin-map-container"
        role="region"
        aria-label="Bengaluru pickup and drop-off pin map"
      />
      <p style={{ margin: '6px 0 0', fontSize: '0.8rem', color: 'var(--color-ink-muted)' }}>
        Drag the P (pickup) or D (drop-off) pin on the map to fine-tune the exact location within Bengaluru.
      </p>
    </div>
  );
}
