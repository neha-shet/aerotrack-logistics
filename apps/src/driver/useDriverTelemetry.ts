import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  haversineMeters,
  type LiveDriverPosition,
} from '@aerotrack/shared';

export type GpsStatus =
  | 'idle'
  | 'watching'
  | 'simulating'
  | 'permission_denied'
  | 'unavailable'
  | 'unsupported';

function computeHeading(a: [number, number], b: [number, number]): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLng = toRad(b[1] - a[1]);
  const y = Math.sin(dLng) * Math.cos(toRad(b[0]));
  const x =
    Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) -
    Math.sin(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.cos(dLng);
  return Math.round((toDeg(Math.atan2(y, x)) + 360) % 360) % 360;
}

/**
 * Resamples an OSRM route polyline into evenly spaced points (~45m apart) so the
 * dev-only drive simulator glides smoothly at realistic Bengaluru speeds (~32 km/h).
 */
function densifyRoute(coords: [number, number][], stepMeters = 45): [number, number][] {
  if (coords.length < 2) return coords;
  const out: [number, number][] = [coords[0]!];
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1]!;
    const curr = coords[i]!;
    const dist = haversineMeters({ lat: prev[0], lng: prev[1] }, { lat: curr[0], lng: curr[1] });
    const steps = Math.max(1, Math.ceil(dist / stepMeters));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push([
        prev[0] + (curr[0] - prev[0]) * t,
        prev[1] + (curr[1] - prev[1]) * t,
      ]);
    }
  }
  return out;
}

export function useDriverTelemetry(options: {
  orderId: string | null;
  isActiveOrder: boolean;
  routeCoordinates?: [number, number][] | null;
  currentPosition?: LiveDriverPosition | null;
  socketRef: React.MutableRefObject<Socket | null>;
  simulateDriveAllowed: boolean;
  onLocalPosition?: (pos: LiveDriverPosition) => void;
}) {
  const {
    orderId,
    isActiveOrder,
    routeCoordinates,
    currentPosition,
    socketRef,
    simulateDriveAllowed,
    onLocalPosition,
  } = options;

  const [gpsStatus, setGpsStatus] = useState<GpsStatus>('idle');
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [lastEmitError, setLastEmitError] = useState<string | null>(null);

  const lastEmitMsRef = useRef(0);
  const onLocalPosRef = useRef(onLocalPosition);
  onLocalPosRef.current = onLocalPosition;

  const emitPing = useCallback(
    (lat: number, lng: number, speedKmh: number, headingDeg: number) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !orderId) return;

      socket.emit(
        'driver:location',
        { orderId, lat, lng, speedKmh, headingDeg },
        (ack?: { ok: boolean; code?: string; message?: string; position?: LiveDriverPosition }) => {
          if (ack?.ok && ack.position) {
            setLastEmitError(null);
            onLocalPosRef.current?.(ack.position);
          } else if (ack && !ack.ok && ack.code !== 'RATE_LIMITED') {
            setLastEmitError(ack.message || 'Location update could not be sent.');
          }
        },
      );
    },
    [orderId, socketRef],
  );

  // 1. Real Geolocation API watchPosition (throttled every 4 seconds) when NOT simulating
  useEffect(() => {
    if (!isActiveOrder || !orderId || simulating) {
      if (!simulating) {
        setGpsStatus('idle');
        setGpsMessage(null);
      }
      return;
    }

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('unsupported');
      setGpsMessage('GPS is not supported in this browser.');
      return;
    }

    setGpsStatus('watching');
    setGpsMessage('Sharing live GPS location every 4 seconds.');

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const now = Date.now();
        if (now - lastEmitMsRef.current < 3800) return;
        lastEmitMsRef.current = now;

        setGpsStatus('watching');
        setGpsMessage('Live GPS active.');

        const speedKmh =
          position.coords.speed !== null && Number.isFinite(position.coords.speed)
            ? Math.min(115, Math.max(0, position.coords.speed * 3.6))
            : 0;
        const headingDeg =
          position.coords.heading !== null && Number.isFinite(position.coords.heading)
            ? Math.round(position.coords.heading) % 360
            : 0;

        emitPing(position.coords.latitude, position.coords.longitude, speedKmh, headingDeg);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsStatus('permission_denied');
          setGpsMessage(
            'Location permission was denied. Allow GPS access in your browser settings to share live tracking.',
          );
        } else {
          setGpsStatus('unavailable');
          setGpsMessage('No GPS signal detected on this device. Waiting for location fix.');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 10000,
      },
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [isActiveOrder, orderId, simulating, emitPing]);

  // 2. Dev-only Simulate Drive (replays real OSRM route geometry at ~32 km/h)
  useEffect(() => {
    if (!simulating) return;
    if (!simulateDriveAllowed || !isActiveOrder || !orderId || !routeCoordinates || routeCoordinates.length < 2) {
      setSimulating(false);
      return;
    }

    setGpsStatus('simulating');
    setGpsMessage('Simulating Bengaluru drive along OSRM road route.');

    const points = densifyRoute(routeCoordinates, 45);
    let idx = 0;
    if (currentPosition) {
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < points.length; i++) {
        const d = haversineMeters(
          { lat: currentPosition.lat, lng: currentPosition.lng },
          { lat: points[i]![0], lng: points[i]![1] },
        );
        if (d < bestDist) {
          bestDist = d;
          idx = i;
        }
      }
      if (bestDist > 2000 || idx >= points.length - 2) {
        idx = 0;
      }
    }

    const sendStep = () => {
      if (idx >= points.length) {
        setSimulating(false);
        return;
      }
      const curr = points[idx]!;
      const next = points[Math.min(idx + 1, points.length - 1)]!;
      const heading = idx < points.length - 1 ? computeHeading(curr, next) : 0;
      emitPing(curr[0], curr[1], 32, heading);
      idx += 1;
    };

    sendStep();
    const timer = setInterval(sendStep, 2500);

    return () => {
      clearInterval(timer);
    };
  }, [simulating, simulateDriveAllowed, isActiveOrder, orderId, routeCoordinates, emitPing]);

  // Stop simulation automatically when order leaves active state
  useEffect(() => {
    if (!isActiveOrder && simulating) {
      setSimulating(false);
    }
  }, [isActiveOrder, simulating]);

  return {
    gpsStatus,
    gpsMessage,
    lastEmitError,
    simulating,
    toggleSimulateDrive: () => {
      if (!simulateDriveAllowed) return;
      setSimulating((s) => !s);
    },
  };
}
