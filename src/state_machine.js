/**
 * Order State Machine Engine
 * Enforces strict enterprise state transitions for delivery lifecycles.
 */

const ORDER_STATES = {
  PENDING: 'pending',
  ACCEPTED: 'accepted',
  PICKED_UP: 'picked_up',
  IN_TRANSIT: 'in_transit',
  DELIVERED: 'delivered',
  CANCELLED: 'cancelled'
};

// Allowed directed state transitions graph
const ALLOWED_TRANSITIONS = {
  [ORDER_STATES.PENDING]: [ORDER_STATES.ACCEPTED, ORDER_STATES.CANCELLED],
  [ORDER_STATES.ACCEPTED]: [ORDER_STATES.PICKED_UP, ORDER_STATES.CANCELLED],
  [ORDER_STATES.PICKED_UP]: [ORDER_STATES.IN_TRANSIT, ORDER_STATES.CANCELLED],
  [ORDER_STATES.IN_TRANSIT]: [ORDER_STATES.DELIVERED, ORDER_STATES.CANCELLED],
  [ORDER_STATES.DELIVERED]: [], // Terminal state
  [ORDER_STATES.CANCELLED]: []  // Terminal state
};

class InvalidStateTransitionError extends Error {
  constructor(currentState, nextState, reason) {
    super(reason || `Illegal state transition from '${currentState}' to '${nextState}'. Order lifecycle rules violated.`);
    this.name = 'InvalidStateTransitionError';
    this.statusCode = 422;
    this.currentState = currentState;
    this.nextState = nextState;
  }
}

/**
 * Validates whether transitioning from currentState to nextState is permitted.
 */
function validateTransition(currentState, nextState) {
  const current = String(currentState).toLowerCase();
  const next = String(nextState).toLowerCase();

  if (!Object.values(ORDER_STATES).includes(current)) {
    throw new InvalidStateTransitionError(current, next, `Unknown starting order state '${currentState}'`);
  }

  if (!Object.values(ORDER_STATES).includes(next)) {
    throw new InvalidStateTransitionError(current, next, `Unknown target order state '${nextState}'`);
  }

  if (current === next) {
    return true; // No-op transition
  }

  const allowedNextStates = ALLOWED_TRANSITIONS[current] || [];
  if (!allowedNextStates.includes(next)) {
    throw new InvalidStateTransitionError(
      current, 
      next, 
      `Forbidden state transition: '${current}' cannot jump directly to '${next}'. Valid path requires: ${allowedNextStates.join(' or ')}.`
    );
  }

  return true;
}

module.exports = {
  ORDER_STATES,
  ALLOWED_TRANSITIONS,
  validateTransition,
  InvalidStateTransitionError
};
