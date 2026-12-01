import {
  BENGALURU_BOUNDS,
  BENGALURU_LOCALITIES,
  haversineMeters,
  isWithinBengaluru,
  type GeocodeSuggestion,
} from '@aerotrack/shared';
import { GeocodeCache } from '../lib/redis.ts';
import { AppError } from '../middleware/errorHandler.ts';

interface PhotonFeature {
  geometry?: {
    coordinates?: [number, number]; // [lng, lat]
  };
  properties?: {
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    locality?: string;
    suburb?: string;
    city?: string;
    postcode?: string;
    state?: string;
  };
}

interface PhotonResponse {
  features?: PhotonFeature[];
}

const PHOTON_BASE = 'https://photon.komoot.io';

function formatPhotonFeature(f: PhotonFeature): GeocodeSuggestion | null {
  const coords = f.geometry?.coordinates;
  if (!coords || coords.length < 2) return null;
  const [lng, lat] = coords;
  if (!isWithinBengaluru(lat, lng)) return null;

  const p = f.properties ?? {};
  const streetLine = [p.housenumber, p.street].filter(Boolean).join(' ').trim();
  const primary = p.name || streetLine || p.suburb || p.locality || p.district;
  if (!primary) return null;

  const locality = p.suburb || p.locality || p.district || 'Bengaluru';
  const parts = Array.from(
    new Set(
      [p.name, streetLine, p.suburb || p.locality || p.district, 'Bengaluru', p.postcode].filter(
        Boolean,
      ),
    ),
  );
  const address = parts.join(', ');
  const label = primary === locality ? `${primary}, Bengaluru` : `${primary}, ${locality}`;

  return {
    label,
    locality,
    address,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  };
}

function searchLocalBengaluruPlaces(query: string): GeocodeSuggestion[] {
  const q = query.toLowerCase();
  return BENGALURU_LOCALITIES.filter(
    (place) =>
      place.locality.toLowerCase().includes(q) ||
      place.name.toLowerCase().includes(q) ||
      place.address.toLowerCase().includes(q) ||
      place.roadName.toLowerCase().includes(q),
  ).map((place) => ({
    label: `${place.name}, ${place.locality}`,
    locality: place.locality,
    address: place.address,
    lat: place.lat,
    lng: place.lng,
  }));
}

export const GeocodeService = {
  /**
   * Bengaluru-only autocomplete via Photon (Komoot), cached in Redis + memory.
   * Requires at least 3 characters and filters every coordinate to Bengaluru bounds.
   */
  async searchBengaluru(rawQuery: string): Promise<GeocodeSuggestion[]> {
    const query = rawQuery.trim();
    if (query.length < 3) {
      return [];
    }

    const cacheKey = `search:${query.toLowerCase()}`;
    const cached = await GeocodeCache.get<GeocodeSuggestion[]>(cacheKey);
    if (cached) return cached;

    const localMatches = searchLocalBengaluruPlaces(query);
    let remoteMatches: GeocodeSuggestion[] = [];

    try {
      const bbox = `${BENGALURU_BOUNDS.minLng},${BENGALURU_BOUNDS.minLat},${BENGALURU_BOUNDS.maxLng},${BENGALURU_BOUNDS.maxLat}`;
      const searchUrl = `${PHOTON_BASE}/api/?q=${encodeURIComponent(
        query.toLowerCase().includes('bengaluru') || query.toLowerCase().includes('bangalore')
          ? query
          : `${query}, Bengaluru`,
      )}&bbox=${bbox}&lat=12.9716&lon=77.5946&limit=6&lang=en`;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(searchUrl, {
          headers: {
            'User-Agent': 'AeroTrack-Bengaluru/2.0 (https://github.com/neha-shet/aerotrack-logistics)',
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as PhotonResponse;
          remoteMatches = (data.features ?? [])
            .map(formatPhotonFeature)
            .filter((item): item is GeocodeSuggestion => item !== null);
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Upstream timeout or offline: fall back gracefully to local Bengaluru matches
    }

    const seen = new Set<string>();
    const merged: GeocodeSuggestion[] = [];
    for (const item of [...localMatches, ...remoteMatches]) {
      const dedupeKey = `${item.address.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      merged.push(item);
      if (merged.length >= 6) break;
    }

    await GeocodeCache.set(cacheKey, merged);
    return merged;
  },

  /**
   * Reverse geocode a pinned Bengaluru coordinate after dragging a map marker.
   */
  async reverseBengaluru(lat: number, lng: number): Promise<GeocodeSuggestion> {
    if (!isWithinBengaluru(lat, lng)) {
      throw new AppError(
        400,
        'OUT_OF_SERVICE_AREA',
        'Selected point is outside the Bengaluru delivery service area.',
      );
    }

    const cacheKey = `rev:${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = await GeocodeCache.get<GeocodeSuggestion>(cacheKey);
    if (cached) return cached;

    try {
      const url = `${PHOTON_BASE}/reverse?lat=${lat}&lon=${lng}&lang=en`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        const res = await fetch(url, {
          headers: {
            'User-Agent': 'AeroTrack-Bengaluru/2.0 (https://github.com/neha-shet/aerotrack-logistics)',
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as PhotonResponse;
          const first = data.features?.[0] ? formatPhotonFeature(data.features[0]) : null;
          if (first) {
            const pinned: GeocodeSuggestion = {
              ...first,
              lat: Number(lat.toFixed(6)),
              lng: Number(lng.toFixed(6)),
            };
            await GeocodeCache.set(cacheKey, pinned);
            return pinned;
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Fall back to nearest known Bengaluru locality
    }

    let nearest = BENGALURU_LOCALITIES[0]!;
    let minMeters = Number.POSITIVE_INFINITY;
    for (const loc of BENGALURU_LOCALITIES) {
      const d = haversineMeters({ lat, lng }, { lat: loc.lat, lng: loc.lng });
      if (d < minMeters) {
        minMeters = d;
        nearest = loc;
      }
    }

    const fallback: GeocodeSuggestion = {
      label: `Near ${nearest.locality}, Bengaluru`,
      locality: nearest.locality,
      address: `Near ${nearest.roadName}, ${nearest.locality}, Bengaluru`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
    };
    await GeocodeCache.set(cacheKey, fallback);
    return fallback;
  },
};
