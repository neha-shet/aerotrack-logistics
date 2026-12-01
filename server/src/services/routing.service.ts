import {
  calculateDeliveryPricing,
  haversineMeters,
  isWithinBengaluru,
  type PackageType,
  type RouteEstimate,
} from '@aerotrack/shared';
import { config } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';

interface OsrmRouteResponse {
  code?: string;
  routes?: Array<{
    distance: number; // meters
    duration: number; // seconds
    geometry?: {
      coordinates?: [number, number][]; // [lng, lat]
    };
  }>;
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const RoutingService = {
  /**
   * Computes real Bengaluru road distance & duration via OSRM, plus server-authoritative
   * INR fare, driver payout, and ETA. Never draws or caches a straight-line fallback:
   * retries with exponential backoff and throws 503 ROUTE_UNAVAILABLE if OSRM fails.
   */
  async estimateRoute(input: {
    pickupLat: number;
    pickupLng: number;
    dropLat: number;
    dropLng: number;
    packageType: PackageType;
  }): Promise<RouteEstimate> {
    if (!isWithinBengaluru(input.pickupLat, input.pickupLng)) {
      throw new AppError(
        400,
        'OUT_OF_SERVICE_AREA',
        'Pickup location must be within Bengaluru.',
      );
    }
    if (!isWithinBengaluru(input.dropLat, input.dropLng)) {
      throw new AppError(
        400,
        'OUT_OF_SERVICE_AREA',
        'Drop-off location must be within Bengaluru.',
      );
    }

    const straightMeters = haversineMeters(
      { lat: input.pickupLat, lng: input.pickupLng },
      { lat: input.dropLat, lng: input.dropLng },
    );
    if (straightMeters < 50) {
      throw new AppError(
        400,
        'INVALID_ROUTE',
        'Pickup and drop-off addresses must be at least 50 metres apart.',
      );
    }

    let distanceKm: number | null = null;
    let durationMin: number | null = null;
    let coordinates: [number, number][] = [];

    const osrmUrl = `${config.osrmBaseUrl}/route/v1/driving/${input.pickupLng},${input.pickupLat};${input.dropLng},${input.dropLat}?overview=full&geometries=geojson`;
    const backoffBase = config.nodeEnv === 'test' ? 40 : 250;

    for (let attempt = 0; attempt < 3 && distanceKm === null; attempt++) {
      if (attempt > 0) {
        await delayMs(backoffBase * Math.pow(2, attempt - 1));
      }
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 7000);
        try {
          const res = await fetch(osrmUrl, {
            headers: { 'User-Agent': 'AeroTrack-Bengaluru/2.0' },
            signal: controller.signal,
          });
          if (res.ok) {
            const data = (await res.json()) as OsrmRouteResponse;
            const route = data.routes?.[0];
            if (
              data.code === 'Ok' &&
              route &&
              Number.isFinite(route.distance) &&
              route.distance > 0 &&
              route.geometry?.coordinates &&
              route.geometry.coordinates.length >= 2
            ) {
              distanceKm = Math.round((route.distance / 1000) * 10) / 10;
              // Apply realistic Bengaluru urban traffic factor (min 8 min)
              durationMin = Math.max(8, Math.round((route.duration / 60) * 1.25));
              coordinates = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
            }
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch {
        // Retry with backoff
      }
    }

    if (distanceKm === null || durationMin === null || coordinates.length < 2) {
      throw new AppError(
        503,
        'ROUTE_UNAVAILABLE',
        'Route unavailable, retrying',
      );
    }

    const { priceInr, driverPayoutInr } = calculateDeliveryPricing(distanceKm, input.packageType);
    const estimatedArrivalIso = new Date(Date.now() + durationMin * 60_000).toISOString();

    return {
      distanceKm,
      durationMin,
      priceInr,
      driverPayoutInr,
      estimatedArrivalIso,
      coordinates,
      source: 'osrm',
    };
  },

  /**
   * Computes remaining road distance & ETA (in minutes, never negative) from a driver's
   * live position to the target stop (pickup or drop-off), using OSRM with backoff.
   * Returns null if OSRM is unavailable so no straight-line fallback is cached or shown.
   */
  async estimateRemainingLeg(input: {
    fromLat: number;
    fromLng: number;
    toLat: number;
    toLng: number;
  }): Promise<{ remainingKm: number; etaMin: number; estimatedArrivalIso: string } | null> {
    const straightMeters = haversineMeters(
      { lat: input.fromLat, lng: input.fromLng },
      { lat: input.toLat, lng: input.toLng },
    );
    if (straightMeters <= 100) {
      return {
        remainingKm: Math.round((straightMeters / 1000) * 10) / 10,
        etaMin: 1,
        estimatedArrivalIso: new Date(Date.now() + 60_000).toISOString(),
      };
    }

    const osrmUrl = `${config.osrmBaseUrl}/route/v1/driving/${input.fromLng},${input.fromLat};${input.toLng},${input.toLat}?overview=false`;
    const backoffBase = config.nodeEnv === 'test' ? 30 : 200;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) {
        await delayMs(backoffBase);
      }
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);
        try {
          const res = await fetch(osrmUrl, {
            headers: { 'User-Agent': 'AeroTrack-Bengaluru/2.0' },
            signal: controller.signal,
          });
          if (res.ok) {
            const data = (await res.json()) as OsrmRouteResponse;
            const route = data.routes?.[0];
            if (data.code === 'Ok' && route && Number.isFinite(route.distance) && route.distance >= 0) {
              const remainingKm = Math.max(0.1, Math.round((route.distance / 1000) * 10) / 10);
              const etaMin = Math.max(1, Math.round((route.duration / 60) * 1.2));
              return {
                remainingKm,
                etaMin,
                estimatedArrivalIso: new Date(Date.now() + etaMin * 60_000).toISOString(),
              };
            }
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch {
        // Retry with backoff
      }
    }

    return null;
  },
};
