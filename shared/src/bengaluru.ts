import type { Coordinates, PackageType } from './types.ts';

export const BENGALURU_CENTER: Coordinates = {
  lat: 12.9716,
  lng: 77.5946, // MG Road / Central Bengaluru
};

export const BENGALURU_BOUNDS = {
  minLat: 12.80,
  maxLat: 13.20,
  minLng: 77.40,
  maxLng: 77.80,
} as const;

export const GEOFENCE_RADIUS_METERS = 100;
export const DRIVER_STALE_THRESHOLD_SECONDS = 60;

export function isWithinBengaluru(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= BENGALURU_BOUNDS.minLat &&
    lat <= BENGALURU_BOUNDS.maxLat &&
    lng >= BENGALURU_BOUNDS.minLng &&
    lng <= BENGALURU_BOUNDS.maxLng
  );
}

export interface BengaluruPlace {
  id: string;
  code: string;
  name: string;
  locality: string;
  address: string;
  lat: number;
  lng: number;
  roadName: string;
  isHub: boolean;
}

/**
 * 8 Bengaluru fulfilment hubs + 4 additional localities = all 12 core Bengaluru localities.
 * Every coordinate below was verified and snapped onto a drivable Bengaluru road via OSRM Nearest API.
 */
export const BENGALURU_HUBS: readonly BengaluruPlace[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    code: 'BLR-IND',
    name: 'Indiranagar Dispatch Hub',
    locality: 'Indiranagar',
    address: '724, 100 Feet Road, HAL 2nd Stage, Indiranagar, Bengaluru 560038',
    lat: 12.978401,
    lng: 77.640814,
    roadName: '100 Feet Road',
    isHub: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    code: 'BLR-KOR',
    name: 'Koramangala Dispatch Hub',
    locality: 'Koramangala',
    address: '412, Mahayogi Vemana Road, 4th Block, Koramangala, Bengaluru 560034',
    lat: 12.935201,
    lng: 77.624499,
    roadName: 'Mahayogi Vemana Road',
    isHub: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    code: 'BLR-HSR',
    name: 'HSR Layout Dispatch Hub',
    locality: 'HSR Layout',
    address: '108, 19th Main Road, Sector 2, HSR Layout, Bengaluru 560102',
    lat: 12.912100,
    lng: 77.644587,
    roadName: '19th Main Road',
    isHub: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    code: 'BLR-WFD',
    name: 'Whitefield Tech Park Hub',
    locality: 'Whitefield',
    address: '215, Whitefield Main Road, Near ITPL Gate, Whitefield, Bengaluru 560066',
    lat: 12.969798,
    lng: 77.749913,
    roadName: 'Whitefield Main Road',
    isHub: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000005',
    code: 'BLR-ECY',
    name: 'Electronic City Phase 1 Hub',
    locality: 'Electronic City',
    address: '54, 1st Cross Road, Phase 1, Electronic City, Bengaluru 560100',
    lat: 12.845149,
    lng: 77.660207,
    roadName: '1st Cross Road',
    isHub: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000006',
    code: 'BLR-HEB',
    name: 'Hebbal North Logistics Hub',
    locality: 'Hebbal',
    address: '18, Bellary Road Service Lane, Hebbal Kempapura, Bengaluru 560024',
    lat: 13.035797,
    lng: 77.597012,
    roadName: 'Hebbal Ring Service Road',
    isHub: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000007',
    code: 'BLR-JAY',
    name: 'Jayanagar 4th Block Hub',
    locality: 'Jayanagar',
    address: '309, 7th B Main Road, 4th Block, Jayanagar, Bengaluru 560011',
    lat: 12.929901,
    lng: 77.582291,
    roadName: '7th B Main Road',
    isHub: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000008',
    code: 'BLR-MGR',
    name: 'MG Road Central Hub',
    locality: 'MG Road',
    address: '45, Church Street Cross, Off MG Road, Bengaluru 560001',
    lat: 12.975657,
    lng: 77.606587,
    roadName: 'MG Road Corridor',
    isHub: true,
  },
];

export const BENGALURU_LOCALITIES: readonly BengaluruPlace[] = [
  ...BENGALURU_HUBS,
  {
    id: '10000000-0000-4000-8000-000000000009',
    code: 'LOC-MAL',
    name: 'Malleshwaram 12th Cross',
    locality: 'Malleshwaram',
    address: '89, 12th Cross Road, Margosa Road, Malleshwaram, Bengaluru 560003',
    lat: 13.002792,
    lng: 77.569694,
    roadName: '12th Cross Road',
    isHub: false,
  },
  {
    id: '10000000-0000-4000-8000-000000000010',
    code: 'LOC-BTM',
    name: 'BTM Layout 2nd Stage',
    locality: 'BTM Layout',
    address: '62, Outer Ring Road, 2nd Stage, BTM Layout, Bengaluru 560076',
    lat: 12.916601,
    lng: 77.610100,
    roadName: 'BTM Outer Ring Road',
    isHub: false,
  },
  {
    id: '10000000-0000-4000-8000-000000000011',
    code: 'LOC-MAR',
    name: 'Marathahalli Varthur Road',
    locality: 'Marathahalli',
    address: '142, Varthur Road, Near Marathahalli Bridge, Bengaluru 560037',
    lat: 12.956904,
    lng: 77.701100,
    roadName: 'Varthur Road',
    isHub: false,
  },
  {
    id: '10000000-0000-4000-8000-000000000012',
    code: 'LOC-YEL',
    name: 'Yelahanka New Town',
    locality: 'Yelahanka',
    address: '304, 1st A Main Road, Sector A, Yelahanka New Town, Bengaluru 560064',
    lat: 13.098411,
    lng: 77.584611,
    roadName: '1st A Main Road',
    isHub: false,
  },
];

const PACKAGE_SURCHARGE_INR: Record<PackageType, number> = {
  DOCUMENTS: 0,
  PARCEL: 15,
  FOOD: 10,
  GROCERIES: 15,
  ELECTRONICS: 35,
  FRAGILE: 40,
};

/**
 * Computes transparent Bengaluru delivery fare & driver payout in INR.
 * Base ₹45 + ₹14/km + package handling surcharge. Driver receives 75% (min ₹35).
 */
export function calculateDeliveryPricing(distanceKm: number, packageType: PackageType): {
  priceInr: number;
  driverPayoutInr: number;
} {
  const safeKm = Math.max(0.5, Number.isFinite(distanceKm) ? distanceKm : 1);
  const base = 45;
  const perKm = 14;
  const surcharge = PACKAGE_SURCHARGE_INR[packageType] ?? 15;
  const priceInr = Math.round(base + safeKm * perKm + surcharge);
  const driverPayoutInr = Math.max(35, Math.round(priceInr * 0.75));
  return { priceInr, driverPayoutInr };
}

/**
 * Formats an ISO timestamp in Indian Standard Time (Asia/Kolkata).
 */
export function formatIstTime(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(date);
}

export function formatIstDateTime(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(date);
}

const NAME_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'da',
  'di',
  'van',
  'von',
  'la',
  'le',
  'bin',
  'binti',
  'al',
]);

function formatNameSegment(segment: string, isFirstWord: boolean): string {
  if (!segment) return '';

  // Single-letter initials: "j" -> "J", "c" -> "C"
  if (segment.length === 1) {
    return segment.toUpperCase();
  }

  // Lowercase particles when not the first word (e.g., "Maria de Silva")
  const lower = segment.toLowerCase();
  if (!isFirstWord && NAME_PARTICLES.has(lower)) {
    return lower;
  }

  // Preserve already-valid mixed-case names (e.g., "McDonald", "DeSilva", "MacLeod")
  const hasUpper = /[A-Z]/.test(segment);
  const hasLower = /[a-z]/.test(segment);
  if (hasUpper && hasLower && segment.charAt(0) === segment.charAt(0).toUpperCase()) {
    return segment;
  }

  // Handle "Mc" prefix (e.g., "mcdonald" -> "McDonald", "mc" -> "Mc")
  if (lower.startsWith('mc')) {
    if (lower === 'mc') return 'Mc';
    return 'Mc' + lower.charAt(2).toUpperCase() + lower.slice(3);
  }

  // Handle apostrophe names (e.g., "o'connor" -> "O'Connor")
  if (segment.includes("'")) {
    return segment
      .split("'")
      .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ''))
      .join("'");
  }

  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Normalizes person display names cleanly while preserving initials, particles,
 * Mc prefixes, hyphenated names, and existing valid mixed-case names.
 */
export function formatDisplayName(name?: string | null): string {
  if (!name) return '';
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word, idx) => {
      if (word.includes('-')) {
        return word
          .split('-')
          .map((part, pIdx) => formatNameSegment(part, idx === 0 && pIdx === 0))
          .join('-');
      }
      return formatNameSegment(word, idx === 0);
    })
    .join(' ');
}

const KNOWN_BENGALURU_LOCALITIES = [
  'Indiranagar',
  'Koramangala',
  'HSR Layout',
  'Whitefield',
  'Electronic City',
  'Hebbal',
  'Jayanagar',
  'MG Road',
  'Malleshwaram',
  'BTM Layout',
  'Marathahalli',
  'Yelahanka',
  'Bellandur',
  'JP Nagar',
  'Banashankari',
  'Rajajinagar',
  'Sadashivanagar',
  'Ulsoor',
  'Sarjapur',
  'Domlur',
  'Frazer Town',
  'Richmond Town',
  'Basavanagudi',
  'Hebbal Kempapura',
] as const;

/**
 * Extracts a compact locality + short street summary for table rows.
 * Example: "724, 100 Feet Road, HAL 2nd Stage, Indiranagar, Bengaluru 560038"
 * -> { locality: "Indiranagar", shortLine: "100 Feet Road" }
 */
export function formatShortBengaluruAddress(address: string): {
  locality: string;
  shortLine: string;
} {
  const cleaned = address.replace(/,?\s*(Bengaluru|Bangalore)\s*\d{0,6}$/i, '').trim();
  const matchedLocality = KNOWN_BENGALURU_LOCALITIES.find((loc) =>
    cleaned.toLowerCase().includes(loc.toLowerCase()),
  );
  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (matchedLocality) {
    const streetPart =
      parts.find(
        (p) =>
          !/^\d+[A-Za-z-]*$/.test(p) &&
          !p.toLowerCase().includes(matchedLocality.toLowerCase()),
      ) || parts[0] || cleaned;
    return {
      locality: matchedLocality,
      shortLine: streetPart.length > 34 ? `${streetPart.slice(0, 33)}…` : streetPart,
    };
  }

  const locality = parts[parts.length - 1] || 'Bengaluru';
  const street = parts.find((p) => !/^\d+[A-Za-z-]*$/.test(p) && p !== locality) || parts[0] || cleaned;
  return {
    locality: locality.length > 24 ? `${locality.slice(0, 23)}…` : locality,
    shortLine: street.length > 34 ? `${street.slice(0, 33)}…` : street,
  };
}

/**
 * Great-circle distance in meters (used strictly for geofencing & nearest-driver ranking,
 * never presented as road distance).
 */
export function haversineMeters(a: Coordinates, b: Coordinates): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
