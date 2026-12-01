export const ROLES = ['ADMIN', 'DRIVER', 'CUSTOMER'] as const;
export type Role = (typeof ROLES)[number];

export const ORDER_STATUSES = [
  'PLACED',
  'ASSIGNED',
  'ACCEPTED',
  'ARRIVED_AT_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
  'DELIVERED',
  'CANCELLED',
  'FAILED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ACTIVE_DRIVER_ORDER_STATUSES: readonly OrderStatus[] = [
  'ASSIGNED',
  'ACCEPTED',
  'ARRIVED_AT_PICKUP',
  'PICKED_UP',
  'IN_TRANSIT',
];

export const PACKAGE_TYPES = [
  'DOCUMENTS',
  'PARCEL',
  'FOOD',
  'ELECTRONICS',
  'GROCERIES',
  'FRAGILE',
] as const;
export type PackageType = (typeof PACKAGE_TYPES)[number];

export type VehicleType = 'TWO_WHEELER' | 'CARGO_AUTO' | 'MINI_TRUCK';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface UserPublic {
  id: string;
  role: Role;
  fullName: string;
  email: string;
  phone: string;
  mustChangePassword: boolean;
  isActive: boolean;
  vehicleType?: VehicleType | null;
  vehicleNumber?: string | null;
  createdAt: string;
}

export interface Hub {
  id: string;
  code: string;
  name: string;
  locality: string;
  address: string;
  lat: number;
  lng: number;
  isActive: boolean;
}

export interface OrderEvent {
  id: string;
  orderId: string;
  actorId: string | null;
  actorRole: Role | 'SYSTEM';
  actorName?: string | null;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  note: string | null;
  lat: number | null;
  lng: number | null;
  createdAt: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName?: string;
  customerPhone?: string;
  driverId: string | null;
  driverName?: string | null;
  driverPhone?: string | null;
  driverVehicleNumber?: string | null;
  driverVehicleType?: VehicleType | null;
  hubId: string | null;
  status: OrderStatus;
  packageType: PackageType;
  notes: string | null;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  dropAddress: string;
  dropLat: number;
  dropLng: number;
  distanceKm: number | null;
  estimatedDurationMin: number | null;
  priceInr: number;
  driverPayoutInr: number;
  deliveryOtp?: string | null; // Exposed ONLY to the owning customer
  cancelReason: string | null;
  routeCoordinates?: [number, number][] | null;
  createdAt: string;
  updatedAt: string;
  assignedAt: string | null;
  acceptedAt: string | null;
  arrivedAtPickupAt: string | null;
  pickedUpAt: string | null;
  inTransitAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  failedAt: string | null;
  events?: OrderEvent[];
  latestDriverPosition?: LiveDriverPosition | null;
}

export interface LiveDriverPosition {
  driverId: string;
  orderId: string | null;
  lat: number;
  lng: number;
  speedKmh: number;
  headingDeg: number;
  timestamp: string;
  isStale?: boolean;
  etaMin?: number | null;
  remainingKm?: number | null;
  estimatedArrivalIso?: string | null;
}

export interface GeofencePromptEvent {
  orderId: string;
  driverId: string;
  target: 'PICKUP' | 'DROP';
  distanceMeters: number;
  message: string;
  suggestedStatus: 'ARRIVED_AT_PICKUP' | 'DELIVERED';
  timestamp: string;
}

export interface AdminLiveFleetDriver extends AdminDriverSummary {
  speedKmh: number;
  headingDeg: number;
  isStale: boolean;
  etaMin: number | null;
  remainingKm: number | null;
  activeOrderPickupAddress: string | null;
  activeOrderDropAddress: string | null;
  activeOrderRouteCoordinates?: [number, number][] | null;
}

export interface AdminLiveFleetResponse {
  drivers: AdminLiveFleetDriver[];
  hubs: Hub[];
}

export interface DriverLocationState {
  driverId: string;
  isOnline: boolean;
  lat: number;
  lng: number;
  speedKmh: number;
  headingDeg: number;
  lastPingAt: string;
  isStale?: boolean;
}

export interface TelemetryPing {
  driverId: string;
  orderId?: string | null;
  lat: number;
  lng: number;
  speedKmh: number;
  headingDeg: number;
  timestamp: string;
}

export interface RouteEstimate {
  distanceKm: number;
  durationMin: number;
  priceInr: number;
  driverPayoutInr: number;
  estimatedArrivalIso?: string;
  coordinates: [number, number][];
  source: 'osrm' | 'corridor';
}

export interface GeocodeSuggestion {
  label: string;
  locality: string;
  address: string;
  lat: number;
  lng: number;
}

export interface EligibleDriver {
  id: string;
  fullName: string;
  phone: string;
  vehicleType: VehicleType | null;
  vehicleNumber: string | null;
  distanceKm: number;
  lat: number;
  lng: number;
  lastPingAt: string;
}

export interface AdminDriverSummary extends UserPublic {
  isOnline: boolean;
  lat: number | null;
  lng: number | null;
  lastPingAt: string | null;
  todayDeliveriesCount: number;
  activeOrderId?: string | null;
  activeOrderNumber?: string | null;
  activeOrderStatus?: OrderStatus | null;
}

export interface PaginatedOrdersResponse {
  orders: Order[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export const AUDIT_EVENT_TYPES = [
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
  'LOGIN_LOCKED',
  'LOGIN_LOCKOUT_CLEARED',
  'LOGOUT',
  'TOKEN_REUSE_DETECTED',
  'PASSWORD_CHANGED',
  'DRIVER_CREATED',
  'DRIVER_STATUS_CHANGED',
  'ORDER_ASSIGNED',
  'ORDER_CANCELLED',
  'ORDER_FAILED',
] as const;

export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number];

export interface AuditLogEntry {
  id: string;
  eventType: AuditEventType;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: Role | null;
  targetType: string | null;
  targetId: string | null;
  result: 'SUCCESS' | 'FAILURE' | 'BLOCKED';
  ipAddress: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface PaginatedAuditLogsResponse {
  logs: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface DailyDeliveryMetric {
  day: string;
  label: string;
  delivered: number;
  failed: number;
}

export interface TopDriverMetric {
  driverId: string;
  fullName: string;
  vehicleNumber: string | null;
  completedCount: number;
  avgDeliveryMin: number | null;
}

export interface AdminAnalyticsResponse {
  totalOrders: number;
  deliveredCount: number;
  failedCount: number;
  totalRevenueInr: number;
  totalDistanceKm: number;
  avgDeliveryMin: number | null;
  onTimePercent: number | null;
  deliveriesByDay: DailyDeliveryMetric[];
  topDrivers: TopDriverMetric[];
}

export interface DriverOrdersResponse {
  orders: Order[];
  isOnline: boolean;
  todayCompletedCount: number;
  todayEarningsInr: number;
}

export interface ApiErrorResponse {
  code: string;
  message: string;
  details?: unknown;
}
