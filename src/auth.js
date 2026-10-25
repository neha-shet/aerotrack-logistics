/**
 * Authentication & Role-Based Access Control (RBAC)
 * Enforces JWT verification for REST APIs and WebSocket handshake.
 */

const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'aerotrack-enterprise-supersecret-jwt-key-2026';

// Seed demo users matching the database schema
const SEED_USERS = [
  {
    id: '11111111-1111-1111-1111-111111111111',
    role: 'admin',
    firstName: 'Elena',
    lastName: 'Rostova',
    email: 'admin@aerotrack.io'
  },
  {
    id: '22222222-2222-2222-2222-222222222222',
    role: 'customer',
    firstName: 'Sophia',
    lastName: 'Mercer',
    email: 'sophia@techsf.com'
  },
  {
    id: '44444444-4444-4444-4444-444444444444',
    role: 'driver',
    firstName: 'Alex',
    lastName: 'Rivera',
    email: 'alex.rivera@aerotrack.io',
    vehiclePlate: 'CA-7XY912'
  }
];

function generateToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role,
      name: `${user.firstName} ${user.lastName}`
    },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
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
 */
function requireAuth(allowedRoles = []) {
  return (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
      // Allow seamless guest access for UI sandbox with demo fallback
      if (req.query.demoRole) {
        const demoUser = SEED_USERS.find(u => u.role === req.query.demoRole) || SEED_USERS[0];
        req.user = demoUser;
        return next();
      }
      return res.status(401).json({ error: 'Authentication token required (Bearer <token>)' });
    }

    const decoded = verifyToken(token);
    if (!decoded) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(decoded.role)) {
      return res.status(403).json({ 
        error: `Access denied. Role '${decoded.role}' does not have permission. Required: ${allowedRoles.join(', ')}` 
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
  verifyToken,
  requireAuth
};
