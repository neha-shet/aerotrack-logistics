/**
 * Authentication & Role-Based Access Control (RBAC)
 * Enforces JWT verification for REST APIs and WebSocket handshake.
 */

const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'aerotrack-enterprise-supersecret-jwt-key-2026';

// Seed demo users matching enterprise personas
const SEED_USERS = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    role: 'admin',
    firstName: 'Elena',
    lastName: 'Rostova',
    email: 'admin@aerotrack.io',
    password: 'password123',
    title: 'Operations Director'
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    role: 'customer',
    firstName: 'Sophia',
    lastName: 'Mercer',
    email: 'sophia@techsf.com',
    password: 'password123',
    title: 'Enterprise Client'
  },
  {
    id: '44444444-4444-4444-4444-444444444444',
    role: 'driver',
    firstName: 'Alex',
    lastName: 'Rivera',
    email: 'alex.rivera@aerotrack.io',
    password: 'password123',
    vehiclePlate: 'CA-7XY912',
    title: 'Fleet Courier'
  }
];

function generateToken(user, expiresIn = '24h') {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role,
      name: `${user.firstName} ${user.lastName}`
    },
    JWT_SECRET,
    { expiresIn }
  );
}

function generateExpiredToken(user) {
  // Generate a token that expired 1 hour ago
  const payload = {
    id: user.id,
    email: user.email,
    role: user.role,
    name: `${user.firstName} ${user.lastName}`,
    iat: Math.floor(Date.now() / 1000) - 7200,
    exp: Math.floor(Date.now() / 1000) - 3600
  };
  return jwt.sign(payload, JWT_SECRET);
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return null;
  }
}

/**
 * Express Middleware for Role-Based Access Control
 * Enforces:
 * - 401 Unauthorized: Missing, invalid, or expired tokens
 * - 403 Forbidden: Authenticated user attempting cross-role privilege escalation
 */
function requireAuth(allowedRoles = []) {
  return (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = (authHeader && authHeader.split(' ')[1]) || req.query.token;

    if (!token) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Authentication token required (Bearer <token>)'
      });
    }

    const decoded = verifyToken(token);
    if (!decoded) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Invalid or expired authentication token'
      });
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(decoded.role)) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: `Access denied. Role '${decoded.role}' does not have permission. Required role(s): ${allowedRoles.join(', ')}`,
        userRole: decoded.role,
        requiredRoles: allowedRoles
      });
    }

    req.user = decoded;
    next();
  };
}

module.exports = {
  JWT_SECRET,
  SEED_USERS,
  generateToken,
  generateExpiredToken,
  verifyToken,
  requireAuth
};
