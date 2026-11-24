import {
  BENGALURU_HUBS,
  BENGALURU_LOCALITIES,
  calculateDeliveryPricing,
  type OrderStatus,
  type PackageType,
  type Role,
  type VehicleType,
} from '@aerotrack/shared';

export interface SeedUser {
  id: string;
  role: Role;
  fullName: string;
  email: string;
  phone: string;
  password: string;
  mustChangePassword: boolean;
  isActive: boolean;
  vehicleType?: VehicleType;
  vehicleNumber?: string;
  startLocation?: {
    lat: number;
    lng: number;
    isOnline: boolean;
    speedKmh: number;
    headingDeg: number;
  };
}

export interface SeedOrder {
  id: string;
  orderNumber: string;
  customerId: string;
  driverId: string | null;
  hubId: string;
  status: OrderStatus;
  packageType: PackageType;
  notes: string | null;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  dropAddress: string;
  dropLat: number;
  dropLng: number;
  distanceKm: number;
  estimatedDurationMin: number;
  priceInr: number;
  driverPayoutInr: number;
  deliveryOtp: string;
  cancelReason: string | null;
  createdMinutesAgo: number;
  events: {
    actorId: string | null;
    actorRole: Role | 'SYSTEM';
    fromStatus: OrderStatus | null;
    toStatus: OrderStatus;
    note: string;
    minutesAgo: number;
  }[];
}

export const SEED_PASSWORD_ADMIN = 'Admin@BLR2026!';
export const SEED_PASSWORD_DRIVER = 'Driver@BLR2026!';
export const SEED_PASSWORD_CUSTOMER = 'Customer@BLR2026!';

export const SEED_ADMIN: SeedUser = {
  id: '20000000-0000-4000-8000-000000000001',
  role: 'ADMIN',
  fullName: 'Neha Kulkarni',
  email: 'admin@aerotrack.in',
  phone: '+91 98450 10001',
  password: SEED_PASSWORD_ADMIN,
  mustChangePassword: false,
  isActive: true,
};

/**
 * 8 Bengaluru drivers pinned on OSRM-verified drivable Bengaluru roads.
 */
export const SEED_DRIVERS: readonly SeedUser[] = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    role: 'DRIVER',
    fullName: 'Arjun Rao',
    email: 'arjun.rao@aerotrack.in',
    phone: '+91 98451 20101',
    password: SEED_PASSWORD_DRIVER,
    mustChangePassword: false,
    isActive: true,
    vehicleType: 'TWO_WHEELER',
    vehicleNumber: 'KA-03-MJ-4821',
    startLocation: { lat: 12.971802, lng: 77.641250, isOnline: true, speedKmh: 28, headingDeg: 85 },
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    role: 'DRIVER',
    fullName: 'Karthik Gowda',
    email: 'karthik.gowda@aerotrack.in',
    phone: '+91 98451 20102',
    password: SEED_PASSWORD_DRIVER,
    mustChangePassword: false,
    isActive: true,
    vehicleType: 'CARGO_AUTO',
    vehicleNumber: 'KA-01-HG-2910',
    startLocation: { lat: 12.934270, lng: 77.619207, isOnline: true, speedKmh: 22, headingDeg: 145 },
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    role: 'DRIVER',
    fullName: 'Meera Nair',
    email: 'meera.nair@aerotrack.in',
    phone: '+91 98451 20103',
    password: SEED_PASSWORD_DRIVER,
    mustChangePassword: false,
    isActive: true,
    vehicleType: 'TWO_WHEELER',
    vehicleNumber: 'KA-05-EB-6142',
    startLocation: { lat: 12.911601, lng: 77.651837, isOnline: true, speedKmh: 0, headingDeg: 90 },
  },
  {
    id: '30000000-0000-4000-8000-000000000004',
    role: 'DRIVER',
    fullName: 'Prashanth Shetty',
    email: 'prashanth.shetty@aerotrack.in',
    phone: '+91 98451 20104',
    password: SEED_PASSWORD_DRIVER,
    mustChangePassword: false,
    isActive: true,
    vehicleType: 'MINI_TRUCK',
    vehicleNumber: 'KA-53-TR-7734',
    startLocation: { lat: 12.986650, lng: 77.736320, isOnline: true, speedKmh: 0, headingDeg: 270 },
  },
  {
    id: '30000000-0000-4000-8000-000000000005',
    role: 'DRIVER',
    fullName: 'Deepak Verma',
    email: 'deepak.verma@aerotrack.in',
    phone: '+91 98451 20105',
    password: SEED_PASSWORD_DRIVER,
    mustChangePassword: false,
    isActive: true,
    vehicleType: 'CARGO_AUTO',
    vehicleNumber: 'KA-51-AB-9025',
    startLocation: { lat: 12.849554, lng: 77.663401, isOnline: true, speedKmh: 0, headingDeg: 10 },
  },
  {
    id: '30000000-0000-4000-8000-000000000006',
    role: 'DRIVER',
    fullName: 'Kavya Hegde',
    email: 'kavya.hegde@aerotrack.in',
    phone: '+91 98451 20106',
    password: SEED_PASSWORD_DRIVER,
    mustChangePassword: false,
    isActive: true,
    vehicleType: 'TWO_WHEELER',
    vehicleNumber: 'KA-04-EV-3318',
    startLocation: { lat: 13.040219, lng: 77.591907, isOnline: true, speedKmh: 31, headingDeg: 180 },
  },
  {
    id: '30000000-0000-4000-8000-000000000007',
    role: 'DRIVER',
    fullName: 'Suresh Babu',
    email: 'suresh.babu@aerotrack.in',
    phone: '+91 98451 20107',
    password: SEED_PASSWORD_DRIVER,
    mustChangePassword: false,
    isActive: true,
    vehicleType: 'CARGO_AUTO',
    vehicleNumber: 'KA-05-MK-5509',
    startLocation: { lat: 12.928085, lng: 77.583732, isOnline: false, speedKmh: 0, headingDeg: 0 },
  },
  {
    id: '30000000-0000-4000-8000-000000000008',
    role: 'DRIVER',
    fullName: 'Rohan Deshpande',
    email: 'rohan.deshpande@aerotrack.in',
    phone: '+91 98451 20108',
    password: SEED_PASSWORD_DRIVER,
    mustChangePassword: false,
    isActive: true,
    vehicleType: 'TWO_WHEELER',
    vehicleNumber: 'KA-03-RD-8412',
    startLocation: { lat: 12.959624, lng: 77.697616, isOnline: false, speedKmh: 0, headingDeg: 90 },
  },
];

export const SEED_CUSTOMERS: readonly SeedUser[] = [
  {
    id: '40000000-0000-4000-8000-000000000001',
    role: 'CUSTOMER',
    fullName: 'Ananya Deshmukh',
    email: 'ananya@example.in',
    phone: '+91 99001 30101',
    password: SEED_PASSWORD_CUSTOMER,
    mustChangePassword: false,
    isActive: true,
  },
  {
    id: '40000000-0000-4000-8000-000000000002',
    role: 'CUSTOMER',
    fullName: 'Vikram Menon',
    email: 'vikram@example.in',
    phone: '+91 99001 30102',
    password: SEED_PASSWORD_CUSTOMER,
    mustChangePassword: false,
    isActive: true,
  },
  {
    id: '40000000-0000-4000-8000-000000000003',
    role: 'CUSTOMER',
    fullName: 'Priya Sundaram',
    email: 'priya@example.in',
    phone: '+91 99001 30103',
    password: SEED_PASSWORD_CUSTOMER,
    mustChangePassword: false,
    isActive: true,
  },
  {
    id: '40000000-0000-4000-8000-000000000004',
    role: 'CUSTOMER',
    fullName: 'Siddharth Joshi',
    email: 'siddharth@example.in',
    phone: '+91 99001 30104',
    password: SEED_PASSWORD_CUSTOMER,
    mustChangePassword: false,
    isActive: true,
  },
  {
    id: '40000000-0000-4000-8000-000000000005',
    role: 'CUSTOMER',
    fullName: 'Divya Krishnamurthy',
    email: 'divya@example.in',
    phone: '+91 99001 30105',
    password: SEED_PASSWORD_CUSTOMER,
    mustChangePassword: false,
    isActive: true,
  },
];

export const SEED_USERS: readonly SeedUser[] = [
  SEED_ADMIN,
  ...SEED_DRIVERS,
  ...SEED_CUSTOMERS,
];

function placeByCode(code: string) {
  const found = BENGALURU_LOCALITIES.find((p) => p.code === code);
  if (!found) throw new Error(`Missing Bengaluru locality: ${code}`);
  return found;
}

function buildSeedOrder(params: {
  id: string;
  orderNumber: string;
  customerIndex: number;
  driverIndex: number | null;
  pickupHubCode: string;
  dropCode: string;
  status: OrderStatus;
  packageType: PackageType;
  notes: string | null;
  distanceKm: number;
  estimatedDurationMin: number;
  deliveryOtp: string;
  cancelReason?: string | null;
  createdMinutesAgo: number;
  events: SeedOrder['events'];
}): SeedOrder {
  const pickup = placeByCode(params.pickupHubCode);
  const drop = placeByCode(params.dropCode);
  const pricing = calculateDeliveryPricing(params.distanceKm, params.packageType);
  const customer = SEED_CUSTOMERS[params.customerIndex]!;
  const driver = params.driverIndex !== null ? SEED_DRIVERS[params.driverIndex]! : null;

  return {
    id: params.id,
    orderNumber: params.orderNumber,
    customerId: customer.id,
    driverId: driver ? driver.id : null,
    hubId: pickup.id,
    status: params.status,
    packageType: params.packageType,
    notes: params.notes,
    pickupAddress: pickup.address,
    pickupLat: pickup.lat,
    pickupLng: pickup.lng,
    dropAddress: drop.address,
    dropLat: drop.lat,
    dropLng: drop.lng,
    distanceKm: params.distanceKm,
    estimatedDurationMin: params.estimatedDurationMin,
    priceInr: pricing.priceInr,
    driverPayoutInr: pricing.driverPayoutInr,
    deliveryOtp: params.deliveryOtp,
    cancelReason: params.cancelReason ?? null,
    createdMinutesAgo: params.createdMinutesAgo,
    events: params.events,
  };
}

/**
 * 8 realistic Bengaluru orders spanning all 12 core localities and multiple lifecycle states.
 * Guarantees at most 1 active order per driver.
 */
export const SEED_ORDERS: readonly SeedOrder[] = [
  // 1. IN_TRANSIT: Indiranagar -> Marathahalli (Driver 0: Arjun Rao)
  buildSeedOrder({
    id: '50000000-0000-4000-8000-000000000001',
    orderNumber: 'AT-BLR-1001',
    customerIndex: 0,
    driverIndex: 0,
    pickupHubCode: 'BLR-IND',
    dropCode: 'LOC-MAR',
    status: 'IN_TRANSIT',
    packageType: 'ELECTRONICS',
    notes: 'Call at security gate before entering tech park.',
    distanceKm: 7.4,
    estimatedDurationMin: 24,
    deliveryOtp: '4829',
    createdMinutesAgo: 42,
    events: [
      { actorId: SEED_CUSTOMERS[0]!.id, actorRole: 'CUSTOMER', fromStatus: null, toStatus: 'PLACED', note: 'Order placed by customer.', minutesAgo: 42 },
      { actorId: SEED_ADMIN.id, actorRole: 'ADMIN', fromStatus: 'PLACED', toStatus: 'ASSIGNED', note: 'Assigned to Arjun Rao.', minutesAgo: 38 },
      { actorId: SEED_DRIVERS[0]!.id, actorRole: 'DRIVER', fromStatus: 'ASSIGNED', toStatus: 'ACCEPTED', note: 'Driver accepted assignment.', minutesAgo: 36 },
      { actorId: SEED_DRIVERS[0]!.id, actorRole: 'DRIVER', fromStatus: 'ACCEPTED', toStatus: 'ARRIVED_AT_PICKUP', note: 'Driver arrived at Indiranagar Dispatch Hub.', minutesAgo: 26 },
      { actorId: SEED_DRIVERS[0]!.id, actorRole: 'DRIVER', fromStatus: 'ARRIVED_AT_PICKUP', toStatus: 'PICKED_UP', note: 'Package collected and verified.', minutesAgo: 22 },
      { actorId: SEED_DRIVERS[0]!.id, actorRole: 'DRIVER', fromStatus: 'PICKED_UP', toStatus: 'IN_TRANSIT', note: 'On the way via Old Airport Road.', minutesAgo: 18 },
    ],
  }),

  // 2. IN_TRANSIT: Koramangala -> BTM Layout (Driver 1: Karthik Gowda)
  buildSeedOrder({
    id: '50000000-0000-4000-8000-000000000002',
    orderNumber: 'AT-BLR-1002',
    customerIndex: 1,
    driverIndex: 1,
    pickupHubCode: 'BLR-KOR',
    dropCode: 'LOC-BTM',
    status: 'IN_TRANSIT',
    packageType: 'PARCEL',
    notes: 'Leave with reception desk if unavailable.',
    distanceKm: 4.1,
    estimatedDurationMin: 16,
    deliveryOtp: '7315',
    createdMinutesAgo: 34,
    events: [
      { actorId: SEED_CUSTOMERS[1]!.id, actorRole: 'CUSTOMER', fromStatus: null, toStatus: 'PLACED', note: 'Order placed by customer.', minutesAgo: 34 },
      { actorId: SEED_ADMIN.id, actorRole: 'ADMIN', fromStatus: 'PLACED', toStatus: 'ASSIGNED', note: 'Assigned to Karthik Gowda.', minutesAgo: 31 },
      { actorId: SEED_DRIVERS[1]!.id, actorRole: 'DRIVER', fromStatus: 'ASSIGNED', toStatus: 'ACCEPTED', note: 'Driver accepted assignment.', minutesAgo: 29 },
      { actorId: SEED_DRIVERS[1]!.id, actorRole: 'DRIVER', fromStatus: 'ACCEPTED', toStatus: 'ARRIVED_AT_PICKUP', note: 'Driver arrived at Koramangala Hub.', minutesAgo: 20 },
      { actorId: SEED_DRIVERS[1]!.id, actorRole: 'DRIVER', fromStatus: 'ARRIVED_AT_PICKUP', toStatus: 'PICKED_UP', note: 'Parcel loaded.', minutesAgo: 16 },
      { actorId: SEED_DRIVERS[1]!.id, actorRole: 'DRIVER', fromStatus: 'PICKED_UP', toStatus: 'IN_TRANSIT', note: 'Heading towards BTM 2nd Stage.', minutesAgo: 12 },
    ],
  }),

  // 3. ASSIGNED (awaiting driver accept): Hebbal -> Yelahanka (Driver 5: Kavya Hegde)
  buildSeedOrder({
    id: '50000000-0000-4000-8000-000000000003',
    orderNumber: 'AT-BLR-1003',
    customerIndex: 2,
    driverIndex: 5,
    pickupHubCode: 'BLR-HEB',
    dropCode: 'LOC-YEL',
    status: 'ASSIGNED',
    packageType: 'DOCUMENTS',
    notes: 'Signed legal dossier — hand directly to recipient.',
    distanceKm: 8.6,
    estimatedDurationMin: 22,
    deliveryOtp: '1940',
    createdMinutesAgo: 14,
    events: [
      { actorId: SEED_CUSTOMERS[2]!.id, actorRole: 'CUSTOMER', fromStatus: null, toStatus: 'PLACED', note: 'Order placed by customer.', minutesAgo: 14 },
      { actorId: SEED_ADMIN.id, actorRole: 'ADMIN', fromStatus: 'PLACED', toStatus: 'ASSIGNED', note: 'Assigned to Kavya Hegde.', minutesAgo: 8 },
    ],
  }),

  // 4. PLACED (unassigned — ready for admin assignment): HSR Layout -> Whitefield
  buildSeedOrder({
    id: '50000000-0000-4000-8000-000000000004',
    orderNumber: 'AT-BLR-1004',
    customerIndex: 3,
    driverIndex: null,
    pickupHubCode: 'BLR-HSR',
    dropCode: 'BLR-WFD',
    status: 'PLACED',
    packageType: 'FRAGILE',
    notes: 'Ceramic samples — keep upright.',
    distanceKm: 15.2,
    estimatedDurationMin: 42,
    deliveryOtp: '6052',
    createdMinutesAgo: 9,
    events: [
      { actorId: SEED_CUSTOMERS[3]!.id, actorRole: 'CUSTOMER', fromStatus: null, toStatus: 'PLACED', note: 'Order placed by customer.', minutesAgo: 9 },
    ],
  }),

  // 5. PLACED (unassigned): MG Road -> Malleshwaram
  buildSeedOrder({
    id: '50000000-0000-4000-8000-000000000005',
    orderNumber: 'AT-BLR-1005',
    customerIndex: 4,
    driverIndex: null,
    pickupHubCode: 'BLR-MGR',
    dropCode: 'LOC-MAL',
    status: 'PLACED',
    packageType: 'GROCERIES',
    notes: 'Fresh bakery box, deliver before 10 PM.',
    distanceKm: 5.9,
    estimatedDurationMin: 21,
    deliveryOtp: '3284',
    createdMinutesAgo: 5,
    events: [
      { actorId: SEED_CUSTOMERS[4]!.id, actorRole: 'CUSTOMER', fromStatus: null, toStatus: 'PLACED', note: 'Order placed by customer.', minutesAgo: 5 },
    ],
  }),

  // 6. DELIVERED (today): Electronic City -> HSR Layout (Driver 4: Deepak Verma)
  buildSeedOrder({
    id: '50000000-0000-4000-8000-000000000006',
    orderNumber: 'AT-BLR-1006',
    customerIndex: 0,
    driverIndex: 4,
    pickupHubCode: 'BLR-ECY',
    dropCode: 'BLR-HSR',
    status: 'DELIVERED',
    packageType: 'PARCEL',
    notes: 'Ring bell twice.',
    distanceKm: 9.8,
    estimatedDurationMin: 29,
    deliveryOtp: '8491',
    createdMinutesAgo: 185,
    events: [
      { actorId: SEED_CUSTOMERS[0]!.id, actorRole: 'CUSTOMER', fromStatus: null, toStatus: 'PLACED', note: 'Order placed by customer.', minutesAgo: 185 },
      { actorId: SEED_ADMIN.id, actorRole: 'ADMIN', fromStatus: 'PLACED', toStatus: 'ASSIGNED', note: 'Assigned to Deepak Verma.', minutesAgo: 180 },
      { actorId: SEED_DRIVERS[4]!.id, actorRole: 'DRIVER', fromStatus: 'ASSIGNED', toStatus: 'ACCEPTED', note: 'Driver accepted assignment.', minutesAgo: 178 },
      { actorId: SEED_DRIVERS[4]!.id, actorRole: 'DRIVER', fromStatus: 'ACCEPTED', toStatus: 'ARRIVED_AT_PICKUP', note: 'Arrived at Electronic City Hub.', minutesAgo: 168 },
      { actorId: SEED_DRIVERS[4]!.id, actorRole: 'DRIVER', fromStatus: 'ARRIVED_AT_PICKUP', toStatus: 'PICKED_UP', note: 'Package collected.', minutesAgo: 165 },
      { actorId: SEED_DRIVERS[4]!.id, actorRole: 'DRIVER', fromStatus: 'PICKED_UP', toStatus: 'IN_TRANSIT', note: 'In transit via Hosur Road.', minutesAgo: 162 },
      { actorId: SEED_DRIVERS[4]!.id, actorRole: 'DRIVER', fromStatus: 'IN_TRANSIT', toStatus: 'DELIVERED', note: 'Delivered and verified with customer OTP.', minutesAgo: 136 },
    ],
  }),

  // 7. DELIVERED (today): Jayanagar -> Koramangala (Driver 2: Meera Nair)
  buildSeedOrder({
    id: '50000000-0000-4000-8000-000000000007',
    orderNumber: 'AT-BLR-1007',
    customerIndex: 1,
    driverIndex: 2,
    pickupHubCode: 'BLR-JAY',
    dropCode: 'BLR-KOR',
    status: 'DELIVERED',
    packageType: 'FOOD',
    notes: 'Hot tiffin carrier — deliver promptly.',
    distanceKm: 5.4,
    estimatedDurationMin: 19,
    deliveryOtp: '5173',
    createdMinutesAgo: 260,
    events: [
      { actorId: SEED_CUSTOMERS[1]!.id, actorRole: 'CUSTOMER', fromStatus: null, toStatus: 'PLACED', note: 'Order placed by customer.', minutesAgo: 260 },
      { actorId: SEED_ADMIN.id, actorRole: 'ADMIN', fromStatus: 'PLACED', toStatus: 'ASSIGNED', note: 'Assigned to Meera Nair.', minutesAgo: 256 },
      { actorId: SEED_DRIVERS[2]!.id, actorRole: 'DRIVER', fromStatus: 'ASSIGNED', toStatus: 'ACCEPTED', note: 'Driver accepted assignment.', minutesAgo: 254 },
      { actorId: SEED_DRIVERS[2]!.id, actorRole: 'DRIVER', fromStatus: 'ACCEPTED', toStatus: 'ARRIVED_AT_PICKUP', note: 'Arrived at Jayanagar Hub.', minutesAgo: 247 },
      { actorId: SEED_DRIVERS[2]!.id, actorRole: 'DRIVER', fromStatus: 'ARRIVED_AT_PICKUP', toStatus: 'PICKED_UP', note: 'Collected package.', minutesAgo: 245 },
      { actorId: SEED_DRIVERS[2]!.id, actorRole: 'DRIVER', fromStatus: 'PICKED_UP', toStatus: 'IN_TRANSIT', note: 'In transit.', minutesAgo: 243 },
      { actorId: SEED_DRIVERS[2]!.id, actorRole: 'DRIVER', fromStatus: 'IN_TRANSIT', toStatus: 'DELIVERED', note: 'Delivered and verified with customer OTP.', minutesAgo: 225 },
    ],
  }),

  // 8. CANCELLED (before pickup): Whitefield -> Indiranagar
  buildSeedOrder({
    id: '50000000-0000-4000-8000-000000000008',
    orderNumber: 'AT-BLR-1008',
    customerIndex: 2,
    driverIndex: null,
    pickupHubCode: 'BLR-WFD',
    dropCode: 'BLR-IND',
    status: 'CANCELLED',
    packageType: 'PARCEL',
    notes: null,
    distanceKm: 13.6,
    estimatedDurationMin: 38,
    deliveryOtp: '9204',
    cancelReason: 'Customer rescheduled pickup for tomorrow morning.',
    createdMinutesAgo: 310,
    events: [
      { actorId: SEED_CUSTOMERS[2]!.id, actorRole: 'CUSTOMER', fromStatus: null, toStatus: 'PLACED', note: 'Order placed by customer.', minutesAgo: 310 },
      { actorId: SEED_CUSTOMERS[2]!.id, actorRole: 'CUSTOMER', fromStatus: 'PLACED', toStatus: 'CANCELLED', note: 'Customer rescheduled pickup for tomorrow morning.', minutesAgo: 302 },
    ],
  }),
];

export { BENGALURU_HUBS };
