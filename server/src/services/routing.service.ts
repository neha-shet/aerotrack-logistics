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

export const RoutingService = {
  /**
   * Computes real Bengaluru road distance & duration via OSRM, plus server-authoritative
   * INR fare, driver payout, and ETA. Falls back to road-factor estimate only if OSRM times out.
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
    let coordinates: [number, number][] = [
      [input.pickupLat, input.pickupLng],
      [input.dropLat, input.dropLng],
    ];
    let source: 'osrm' | 'corridor' = 'osrm';

    const osrmUrl = `${config.osrmBaseUrl}/route/v1/driving/${input.pickupLng},${input.pickupLat};${input.dropLng},${input.dropLat}?overview=full&geometries=geojson`;
    for (let attempt = 0; attempt < 2 && distanceKm === null; attempt++) {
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
            if (data.code === 'Ok' && route && Number.isFinite(route.distance) && route.distance > 0) {
              distanceKm = Math.round((route.distance / 1000) * 10) / 10;
              // Apply realistic Bengaluru urban traffic factor (min 8 min)
              durationMin = Math.max(8, Math.round((route.duration / 60) * 1.25));
              if (route.geometry?.coordinates && route.geometry.coordinates.length >= 2) {
                coordinates = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
              }
            }
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch {
        // Retry once, then fall back cleanly below
      }
    }

    if (distanceKm === null || durationMin === null) {
      source = 'corridor';
      distanceKm = Math.max(0.5, Math.round(((straightMeters * 1.32) / 1000) * 10) / 10);
      durationMin = Math.max(8, Math.round((distanceKm / 22) * 60));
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
      source,
    };
  },

  /**
   * Computes remaining road distance & ETA (in minutes, never negative) from a driver's
   * live position to the target stop (pickup or drop-off), using OSRM with safe fallback.
   */
  async estimateRemainingLeg(input: {
    fromLat: number;
    fromLng: number;
    toLat: number;
    toLng: number;
  }): Promise<{ remainingKm: number; etaMin: number; estimatedArrivalIso: string }> {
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

    let remainingKm: number | null = null;
    let etaMin: number | null = null;

    try {
      const osrmUrl = `${config.osrmBaseUrl}/route/v1/driving/${input.fromLng},${input.fromLat};${input.toLng},${input.toLat}?overview=false`;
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
            remainingKm = Math.max(0.1, Math.round((route.distance / 1000) * 10) / 10);
            etaMin = Math.max(1, Math.round((route.duration / 60) * 1.2));
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Fall back cleanly to Bengaluru urban speed estimate
    }

    if (remainingKm === null || etaMin === null) {
      remainingKm = Math.max(0.1, Math.round(((straightMeters * 1.3) / 1000) * 10) / 10);
      etaMin = Math.max(1, Math.round((remainingKm / 22) * 60));
    }

    return {
      remainingKm,
      etaMin,
      estimatedArrivalIso: new Date(Date.now() + etaMin * 60_000).toISOString(),
    };
  },
};
