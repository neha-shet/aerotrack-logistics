import type { OrderStatus, Role } from './types.ts';

export const CANCELLABLE_STATUSES: readonly OrderStatus[] = [
  'PLACED',
  'ASSIGNED',
  'ACCEPTED',
  'ARRIVED_AT_PICKUP',
];

export const TERMINAL_STATUSES: readonly OrderStatus[] = [
  'DELIVERED',
  'CANCELLED',
  'FAILED',
];

export const ALLOWED_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  PLACED: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['ACCEPTED', 'PLACED', 'CANCELLED'], // PLACED = driver declined assignment
  ACCEPTED: ['ARRIVED_AT_PICKUP', 'CANCELLED'],
  ARRIVED_AT_PICKUP: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['IN_TRANSIT', 'FAILED'], // Cancel strictly forbidden once picked up
  IN_TRANSIT: ['DELIVERED', 'FAILED'], // DELIVERED requires verified customer OTP
  DELIVERED: [],
  CANCELLED: [],
  FAILED: [],
};

export const STATUS_LABELS: Readonly<Record<OrderStatus, string>> = {
  PLACED: 'Placed',
  ASSIGNED: 'Assigned',
  ACCEPTED: 'Accepted',
  ARRIVED_AT_PICKUP: 'Arrived at pickup',
  PICKED_UP: 'Picked up',
  IN_TRANSIT: 'On the way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  FAILED: 'Delivery failed',
};

export class InvalidOrderTransitionError extends Error {
  readonly code = 'INVALID_STATE_TRANSITION';
  readonly statusCode = 422;
  readonly fromStatus: OrderStatus;
  readonly toStatus: OrderStatus;

  constructor(fromStatus: OrderStatus, toStatus: OrderStatus, message?: string) {
    super(
      message ??
        `Cannot transition order from ${fromStatus} to ${toStatus}. Allowed next states: ${
          ALLOWED_TRANSITIONS[fromStatus].join(', ') || 'none (terminal state)'
        }.`,
    );
    this.name = 'InvalidOrderTransitionError';
    this.fromStatus = fromStatus;
    this.toStatus = toStatus;
  }
}

export function canCancelOrder(status: OrderStatus): boolean {
  return CANCELLABLE_STATUSES.includes(status);
}

export function isTerminalStatus(status: OrderStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function validateOrderTransition(fromStatus: OrderStatus, toStatus: OrderStatus): void {
  const allowed = ALLOWED_TRANSITIONS[fromStatus];
  if (!allowed || !allowed.includes(toStatus)) {
    if (toStatus === 'CANCELLED' && !canCancelOrder(fromStatus)) {
      throw new InvalidOrderTransitionError(
        fromStatus,
        toStatus,
        `Order cannot be cancelled after pickup (current status: ${fromStatus}).`,
      );
    }
    throw new InvalidOrderTransitionError(fromStatus, toStatus);
  }
}

/**
 * Checks whether a given role is permitted to trigger a specific transition.
 */
export function canRoleTriggerTransition(
  role: Role,
  fromStatus: OrderStatus,
  toStatus: OrderStatus,
): boolean {
  validateOrderTransition(fromStatus, toStatus);

  if (role === 'CUSTOMER') {
    return toStatus === 'CANCELLED' && canCancelOrder(fromStatus);
  }

  if (role === 'DRIVER') {
    const driverTransitions: [OrderStatus, OrderStatus][] = [
      ['ASSIGNED', 'ACCEPTED'],
      ['ASSIGNED', 'PLACED'], // Decline
      ['ASSIGNED', 'CANCELLED'],
      ['ACCEPTED', 'ARRIVED_AT_PICKUP'],
      ['ACCEPTED', 'CANCELLED'],
      ['ARRIVED_AT_PICKUP', 'PICKED_UP'],
      ['ARRIVED_AT_PICKUP', 'CANCELLED'],
      ['PICKED_UP', 'IN_TRANSIT'],
      ['IN_TRANSIT', 'DELIVERED'],
      ['PICKED_UP', 'FAILED'],
      ['IN_TRANSIT', 'FAILED'],
    ];
    return driverTransitions.some(([f, t]) => f === fromStatus && t === toStatus);
  }

  // ADMIN can assign, cancel (before pickup), or mark failed
  if (role === 'ADMIN') {
    return (
      toStatus === 'ASSIGNED' ||
      toStatus === 'PLACED' ||
      (toStatus === 'CANCELLED' && canCancelOrder(fromStatus)) ||
      toStatus === 'FAILED'
    );
  }

  return false;
}
