import { BENGALURU_HUBS, isWithinBengaluru } from '@aerotrack/shared';
import { SEED_DRIVERS } from '../server/src/db/seedData.ts';

const OSRM_BASE = process.env.OSRM_BASE_URL || 'https://router.project-osrm.org';

interface SpotPoint {
  kind: 'HUB' | 'DRIVER';
  label: string;
  locality: string;
  lat: number;
  lng: number;
}

const DRIVER_LOCALITIES: Record<string, string> = {
  'Arjun Rao': 'Indiranagar (100ft Rd)',
  'Karthik Gowda': 'Koramangala (80ft Rd)',
  'Meera Nair': 'HSR Layout (27th Main)',
  'Prashanth Shetty': 'Whitefield (ITPL Main Rd)',
  'Deepak Verma': 'Electronic City (Hosur Rd)',
  'Kavya Hegde': 'Hebbal (Bellary Rd)',
  'Suresh Babu': 'Jayanagar (11th Main)',
  'Rohan Deshpande': 'Marathahalli (ORR)',
};

async function snapToRoad(lat: number, lng: number): Promise<{ road: string; distanceM: number }> {
  const url = `${OSRM_BASE}/nearest/v1/driving/${lng},${lat}?number=1`;
  const res = await fetch(url, { headers: { 'User-Agent': 'AeroTrack-Verify/2.0' } });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const data = (await res.json()) as {
    code: string;
    waypoints?: { name?: string; distance?: number }[];
  };
  const wp = data.waypoints?.[0];
  if (data.code !== 'Ok' || !wp) throw new Error('No road waypoint returned');
  return {
    road: wp.name && wp.name.trim() ? wp.name : '(unnamed road)',
    distanceM: Number((wp.distance ?? 0).toFixed(1)),
  };
}

async function main() {
  const points: SpotPoint[] = [
    ...BENGALURU_HUBS.map((h) => ({
      kind: 'HUB' as const,
      label: `${h.code} (${h.name})`,
      locality: h.locality,
      lat: h.lat,
      lng: h.lng,
    })),
    ...SEED_DRIVERS.map((d) => ({
      kind: 'DRIVER' as const,
      label: `${d.fullName} (${d.vehicleNumber})`,
      locality: DRIVER_LOCALITIES[d.fullName] ?? 'Bengaluru',
      lat: d.startLocation!.lat,
      lng: d.startLocation!.lng,
    })),
  ];

  console.log('TYPE   | NAME                                  | LOCALITY                  | LAT, LNG               | OSRM SNAP | ROAD');
  console.log('-'.repeat(126));

  let maxSnap = 0;
  for (const pt of points) {
    if (!isWithinBengaluru(pt.lat, pt.lng)) {
      throw new Error(`Out of Bengaluru bounds: ${pt.label} (${pt.lat}, ${pt.lng})`);
    }
    const { road, distanceM } = await snapToRoad(pt.lat, pt.lng);
    maxSnap = Math.max(maxSnap, distanceM);
    const coords = `${pt.lat.toFixed(6)}, ${pt.lng.toFixed(6)}`;
    console.log(
      `${pt.kind.padEnd(6)} | ${pt.label.padEnd(37)} | ${pt.locality.padEnd(25)} | ${coords.padEnd(22)} | ${(distanceM + ' m').padEnd(9)} | ${road}`,
    );
  }
  console.log('-'.repeat(126));
  console.log(`Verified ${points.length} hub & driver seed coordinates. Max distance from drivable road: ${maxSnap} m.`);
}

main().catch((err) => {
  console.error('Coordinate verification failed:', err);
  process.exit(1);
});
