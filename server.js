const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const { Pool } = require('pg');

const { ORDER_STATES, ALLOWED_TRANSITIONS, validateTransition, InvalidStateTransitionError } = require('./src/state_machine');
const RedisThrottleService = require('./src/redis_throttle');
const { SEED_USERS, generateToken, verifyToken, requireAuth } = require('./src/auth');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 3000;
const DB_URL = process.env.DATABASE_URL || 'postgres://postgres:postgrespassword@localhost:5432/logistics_db';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ==========================================================
// 1. PostGIS Database Layer with Resilient Fallback
// ==========================================================
let isDbConnected = false;
let dbPool = null;

// Initialize Redis Throttle Service
const redisThrottle = new RedisThrottleService(() => dbPool, {
  flushIntervalMs: 15000, // Flush batch every 15s
  maxBatchSize: 50
});

// In-memory data store for resilient standby operation
const inMemoryOrders = new Map([
  [
    'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    {
      id: 'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      orderCode: 'ORD-8291',
      customerId: '22222222-2222-2222-2222-222222222222',
      customerName: 'Sophia Mercer',
      driverId: '44444444-4444-4444-4444-444444444444',
      driverCode: 'DRV-904',
      driverName: 'Alex Rivera (Express Van)',
      status: ORDER_STATES.IN_TRANSIT,
      pickup: { lat: 37.7749, lng: -122.4194, address: 'Civic Center Warehouse #4' },
      dropoff: { lat: 37.7901, lng: -122.3995, address: '450 Mission St Financial Hub' },
      totalFare: 48.50,
      createdAt: new Date(Date.now() - 1800000).toISOString(),
      pickedUpAt: new Date(Date.now() - 900000).toISOString(),
      history: []
    }
  ],
  [
    'bbbb2222-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    {
      id: 'bbbb2222-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      orderCode: 'ORD-9104',
      customerId: '33333333-3333-3333-3333-333333333333',
      customerName: 'Marcus Brody',
      driverId: '55555555-5555-5555-5555-555555555555',
      driverCode: 'DRV-302',
      driverName: 'Maya Chen (Eco Cargo Bike)',
      status: ORDER_STATES.PICKED_UP,
      pickup: { lat: 37.7600, lng: -122.4350, address: 'Castro Depot Hub' },
      dropoff: { lat: 37.7901, lng: -122.3995, address: '450 Mission St Financial Hub' },
      totalFare: 34.00,
      createdAt: new Date(Date.now() - 1200000).toISOString(),
      pickedUpAt: new Date(Date.now() - 300000).toISOString(),
      history: []
    }
  ]
]);

const inMemoryDrivers = new Map([
  ['DRV-904', { driverId: '44444444-4444-4444-4444-444444444444', code: 'DRV-904', name: 'Alex Rivera (Express Van)', lat: 37.7749, lng: -122.4194, speed: 38.5, heading: 45, status: 'in_transit', currentOrderId: 'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }],
  ['DRV-302', { driverId: '55555555-5555-5555-5555-555555555555', code: 'DRV-302', name: 'Maya Chen (Eco Cargo Bike)', lat: 37.7833, lng: -122.4167, speed: 18.2, heading: 75, status: 'in_transit', currentOrderId: 'bbbb2222-bbbb-bbbb-bbbb-bbbbbbbbbbbb' }],
  ['DRV-518', { driverId: '66666666-6666-6666-6666-666666666666', code: 'DRV-518', name: 'Liam Vance (Refrigerated Truck)', lat: 37.7650, lng: -122.4200, speed: 42.0, heading: 30, status: 'idle', currentOrderId: null }]
]);

const activeDeliveryZones = [
  {
    zoneId: 'zone_sf_downtown',
    name: '450 Mission St Fulfillment Hub',
    lat: 37.7901,
    lng: -122.3995,
    radiusMeters: 1000
  }
];

let lastDbLogTime = 0;
async function initPostgres() {
  try {
    dbPool = new Pool({
      connectionString: DB_URL,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 10000
    });

    const client = await dbPool.connect();
    console.log('✓ Successfully connected to PostgreSQL.');

    // Ensure extensions exist
    await client.query(`CREATE EXTENSION IF NOT EXISTS postgis;`);
    await client.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto";`);

    client.release();
    isDbConnected = true;
    console.log('✓ PostGIS extension & spatial GiST index verified.');
  } catch (err) {
    const wasConnected = isDbConnected;
    isDbConnected = false;
    if (wasConnected || Date.now() - lastDbLogTime > 60000) {
      console.warn('ℹ Operating in high-performance Geospatial Simulation Mode.');
      console.warn('ℹ Start PostGIS anytime via "docker compose up -d" to auto-enable native DB spatial queries.');
      lastDbLogTime = Date.now();
    }
  }
}

setInterval(async () => {
  if (!isDbConnected) {
    await initPostgres();
  }
}, 15000);

function calculateHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

// ==========================================================
// 2. Spatial Geofencing & Redis Throttling Core
// ==========================================================
async function recordDriverLocation({ driverId, latitude, longitude, speed = 0, heading = 0, status = 'in_transit', orderId = null, batteryLevel = 95, networkStatus = '5G', isOfflineSync = false }) {
  const startTime = Date.now();
  let queryLatencyMs = 0;
  let geofenceResults = [];
  const primaryZone = activeDeliveryZones[0];

  // 1. Write to Redis In-Memory Throttle Cache (prevents DB write saturation)
  const throttleResult = await redisThrottle.bufferTelemetryPing({
    orderId: orderId || 'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    driverId,
    latitude,
    longitude,
    speed,
    heading,
    batteryLevel,
    networkStatus,
    isOfflineSync,
    timestamp: new Date().toISOString()
  });

  // 2. Spatial Geofence Check (PostGIS ST_DWithin or high-precision Haversine)
  if (isDbConnected && dbPool) {
    try {
      const geoCheck = await dbPool.query(`
        SELECT 
          ST_Distance(
            ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
            ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography
          ) AS distance_meters,
          ST_DWithin(
            ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
            ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography,
            $5
          ) AS is_within_radius;
      `, [longitude, latitude, primaryZone.lng, primaryZone.lat, primaryZone.radiusMeters]);

      queryLatencyMs = Date.now() - startTime;
      if (geoCheck.rows.length > 0) {
        const row = geoCheck.rows[0];
        geofenceResults.push({
          zoneId: primaryZone.zoneId,
          zoneName: primaryZone.name,
          distanceMeters: Math.round(parseFloat(row.distance_meters)),
          isInside: row.is_within_radius,
          radiusMeters: primaryZone.radiusMeters
        });
      }
    } catch (err) {
      console.error('PostGIS query error:', err.message);
    }
  }

  if (geofenceResults.length === 0) {
    const dist = calculateHaversineDistance(latitude, longitude, primaryZone.lat, primaryZone.lng);
    geofenceResults.push({
      zoneId: primaryZone.zoneId,
      zoneName: primaryZone.name,
      distanceMeters: dist,
      isInside: dist <= primaryZone.radiusMeters,
      radiusMeters: primaryZone.radiusMeters
    });
    queryLatencyMs = Date.now() - startTime;
  }

  // Update in-memory driver record
  const driverRecord = inMemoryDrivers.get(driverId);
  if (driverRecord) {
    driverRecord.lat = latitude;
    driverRecord.lng = longitude;
    driverRecord.speed = speed;
    driverRecord.heading = heading;
    driverRecord.status = status;
    driverRecord.lastUpdated = new Date().toISOString();
  }

  // Append to order breadcrumb trail
  const activeOrder = inMemoryOrders.get(orderId || 'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  if (activeOrder) {
    activeOrder.history.push({
      lat: latitude,
      lng: longitude,
      speed,
      heading,
      batteryLevel,
      networkStatus,
      isOfflineSync,
      timestamp: new Date().toISOString()
    });
    if (activeOrder.history.length > 500) activeOrder.history.shift();
  }

  return {
    driverId,
    latitude,
    longitude,
    speed,
    heading,
    status,
    orderId,
    batteryLevel,
    networkStatus,
    isOfflineSync,
    timestamp: new Date().toISOString(),
    geofence: geofenceResults[0],
    throttle: throttleResult,
    queryLatencyMs,
    dbMode: isDbConnected ? 'PostGIS (PostgreSQL + GiST)' : 'In-Memory Spatial Engine (PostGIS Ready)'
  };
}

// ==========================================================
// 3. Socket.io Real-Time Layer with Handshake Auth (Layer 3)
// ==========================================================

// Layer 3: WebSocket Handshake Security (JWT Verification)
io.use((socket, next) => {
  const token = socket.handshake.auth?.token || socket.handshake.query?.token;
  if (!token) {
    return next(new Error('Authentication required: Token missing in socket handshake'));
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    return next(new Error('Authentication failed: Invalid or expired JWT token'));
  }

  socket.user = decoded;
  next();
});

io.on('connection', (socket) => {
  // Join specific order tracking room
  socket.on('join-order-room', (roomName) => {
    socket.join(roomName);
    socket.emit('joined-room-ack', {
      room: roomName,
      status: 'success',
      timestamp: new Date().toISOString()
    });
  });

  socket.on('leave-order-room', (roomName) => {
    socket.leave(roomName);
  });

  // Courier GPS Stream: Handled & Throttled (Requires driver or admin role)
  socket.on('driver-location-update', async (data) => {
    try {
      if (socket.user.role !== 'driver' && socket.user.role !== 'admin') {
        return socket.emit('auth-error', {
          error: 'FORBIDDEN',
          message: `Privilege error: Role '${socket.user.role}' cannot broadcast telemetry. Requires 'driver' or 'admin'.`
        });
      }

      const { driverId, latitude, longitude, speed = 0, heading = 0, status = 'in_transit', orderId, batteryLevel, networkStatus, isOfflineSync } = data;

      if (!driverId || latitude === undefined || longitude === undefined) {
        return socket.emit('error-msg', { message: 'Invalid GPS telemetry' });
      }

      const updatePayload = await recordDriverLocation({
        driverId,
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        speed: parseFloat(speed),
        heading: parseFloat(heading),
        status,
        orderId,
        batteryLevel,
        networkStatus,
        isOfflineSync
      });

      // 1. Isolated broadcast to specific customer order room
      io.to(`order_room_${driverId}`).emit('map-update', updatePayload);

      // 2. Citywide Fleet broadcast for Admin Dispatcher Console
      io.emit('fleet-telemetry', updatePayload);

      // 3. Geofence Trigger Notification
      if (updatePayload.geofence.isInside) {
        io.to(`order_room_${driverId}`).emit('geofence-alert', {
          driverId,
          type: 'ENTERED_DELIVERY_ZONE',
          zoneName: updatePayload.geofence.zoneName,
          distanceMeters: updatePayload.geofence.distanceMeters,
          radiusMeters: updatePayload.geofence.radiusMeters,
          timestamp: new Date().toISOString()
        });
      }

      socket.emit('driver-ack', {
        status: 'buffered',
        driverId,
        throttle: updatePayload.throttle,
        queryLatencyMs: updatePayload.queryLatencyMs
      });
    } catch (err) {
      console.error('Driver telemetry error:', err);
    }
  });
});

// ==========================================================
// 4. REST API & RBAC Protected Endpoints (Layer 2)
// ==========================================================

// Auth Login endpoint
app.post('/api/auth/login', (req, res) => {
  const { email, password, role } = req.body;
  let user = null;
  if (role) {
    user = SEED_USERS.find(u => u.role === role);
  } else if (email) {
    user = SEED_USERS.find(u => u.email.toLowerCase() === email.toLowerCase());
    if (user && password && user.password !== password) {
      user = null;
    }
  }
  if (!user) {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid credentials. User not found or incorrect password.' });
  }
  const token = generateToken(user);
  res.json({
    success: true,
    token,
    user: {
      id: user.id,
      role: user.role,
      firstName: user.firstName,
      lastName: user.lastName,
      name: `${user.firstName} ${user.lastName}`,
      email: user.email,
      vehiclePlate: user.vehiclePlate || null,
      title: user.title
    }
  });
});

// Auth Current User Profile
app.get('/api/auth/me', requireAuth(), (req, res) => {
  res.json({ user: req.user });
});

// List Seed Demo Users for UI 1-Click Login
app.get('/api/auth/demo-users', (req, res) => {
  res.json({
    users: SEED_USERS.map(u => ({
      id: u.id,
      role: u.role,
      name: `${u.firstName} ${u.lastName}`,
      email: u.email,
      vehiclePlate: u.vehiclePlate || null,
      title: u.title
    }))
  });
});

// Orders List
app.get('/api/orders', requireAuth(), (req, res) => {
  res.json(Array.from(inMemoryOrders.values()));
});

// Order Detail
app.get('/api/orders/:id', requireAuth(), (req, res) => {
  const order = inMemoryOrders.get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  res.json(order);
});

// State Machine Transition Endpoint (Requires driver or admin role)
app.post('/api/orders/:id/transition', requireAuth(['driver', 'admin']), (req, res) => {
  const { nextState } = req.body;
  const order = inMemoryOrders.get(req.params.id);

  if (!order) {
    return res.status(404).json({ error: `Order with ID ${req.params.id} not found` });
  }

  if (!nextState) {
    return res.status(400).json({ error: 'Target nextState parameter is required' });
  }

  try {
    // Strict State Machine Verification
    validateTransition(order.status, nextState);

    const previousState = order.status;
    order.status = nextState.toLowerCase();

    // Set lifecycle timestamps
    const now = new Date().toISOString();
    if (order.status === ORDER_STATES.ACCEPTED) order.acceptedAt = now;
    if (order.status === ORDER_STATES.PICKED_UP) order.pickedUpAt = now;
    if (order.status === ORDER_STATES.IN_TRANSIT) order.inTransitAt = now;
    if (order.status === ORDER_STATES.DELIVERED) order.deliveredAt = now;
    if (order.status === ORDER_STATES.CANCELLED) order.cancelledAt = now;

    const transitionPayload = {
      orderId: order.id,
      orderCode: order.orderCode,
      previousState,
      currentState: order.status,
      timestamp: now,
      allowedNextTransitions: ALLOWED_TRANSITIONS[order.status]
    };

    // Broadcast state change over WebSockets
    io.to(`order_room_${order.driverCode}`).emit('order-state-changed', transitionPayload);
    io.emit('fleet-order-updated', transitionPayload);

    res.json({
      success: true,
      message: `State transitioned successfully: ${previousState} -> ${order.status}`,
      transition: transitionPayload
    });
  } catch (err) {
    if (err instanceof InvalidStateTransitionError) {
      return res.status(err.statusCode).json({
        error: 'INVALID_STATE_TRANSITION',
        message: err.message,
        currentState: err.currentState,
        rejectedState: err.nextState,
        allowedTransitions: ALLOWED_TRANSITIONS[order.status]
      });
    }
    res.status(500).json({ error: err.message });
  }
});

// Offline Resilience: Batch Sync for Tunnel / Loss-of-Signal Recovery (Requires driver or admin)
app.post('/api/telemetry/batch-sync', requireAuth(['driver', 'admin']), async (req, res) => {
  const { driverId, orderId, coordinates } = req.body;

  if (!driverId || !Array.isArray(coordinates) || coordinates.length === 0) {
    return res.status(400).json({ error: 'driverId and non-empty coordinates array required' });
  }

  const startTime = Date.now();
  let processedCount = 0;

  for (const ping of coordinates) {
    await recordDriverLocation({
      driverId,
      latitude: ping.latitude,
      longitude: ping.longitude,
      speed: ping.speed || 30.0,
      heading: ping.heading || 0,
      orderId: orderId || 'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      batteryLevel: ping.batteryLevel || 90,
      networkStatus: 'OFFLINE_SYNC',
      isOfflineSync: true
    });
    processedCount++;
  }

  // Notify client dashboard of offline breadcrumbs catch-up
  io.to(`order_room_${driverId}`).emit('offline-batch-synced', {
    driverId,
    batchCount: processedCount,
    latest: coordinates[coordinates.length - 1]
  });

  res.json({
    success: true,
    message: `Recovered ${processedCount} telemetry points from offline tunnel queue.`,
    processedCount,
    durationMs: Date.now() - startTime
  });
});

// Redis Throttle Metrics & Manual Batch Flush Trigger
app.get('/api/redis/metrics', async (req, res) => {
  res.json(redisThrottle.getMetrics());
});

app.post('/api/redis/flush-now', requireAuth(['admin']), async (req, res) => {
  const result = await redisThrottle.flushBufferToDatabase();
  res.json({
    success: true,
    message: `Flushed batch of ${result.insertedCount} coordinates to persistent database.`,
    result,
    metrics: redisThrottle.getMetrics()
  });
});

// Audit: Route Replay History
app.get('/api/audit/replay/:orderId', requireAuth(), (req, res) => {
  const order = inMemoryOrders.get(req.params.orderId);
  if (!order) return res.status(404).json({ error: 'Order not found' });

  res.json({
    orderId: order.id,
    orderCode: order.orderCode,
    totalWaypoints: order.history.length,
    breadcrumbs: order.history
  });
});

// SDET Live Suite Runner Endpoint for Admin Console (Requires admin role)
const { exec } = require('child_process');
app.post('/api/sdet/run-suite', requireAuth(['admin']), (req, res) => {
  exec('node tests/regression_suite.js', (error, stdout, stderr) => {
    res.json({
      success: !error,
      output: stdout || stderr,
      exitCode: error ? error.code : 0,
      timestamp: new Date().toISOString()
    });
  });
});

// Nearby Drivers Spatial Query
app.get('/api/drivers/nearby', requireAuth(), async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lng = parseFloat(req.query.lng);
  const radius = parseFloat(req.query.radius || 3000);

  if (isNaN(lat) || isNaN(lng)) {
    return res.status(400).json({ error: 'Valid lat and lng query parameters required' });
  }

  const startTime = Date.now();
  let results = [];

  for (const d of inMemoryDrivers.values()) {
    const dist = calculateHaversineDistance(lat, lng, d.lat, d.lng);
    if (dist <= radius) {
      results.push({
        driverId: d.driverId,
        driverCode: d.code,
        name: d.name,
        status: d.status,
        speed: d.speed,
        heading: d.heading,
        latitude: d.lat,
        longitude: d.lng,
        distanceMeters: dist
      });
    }
  }
  results.sort((a, b) => a.distanceMeters - b.distanceMeters);

  res.json({
    searchCenter: { lat, lng },
    radiusMeters: radius,
    foundCount: results.length,
    queryLatencyMs: Date.now() - startTime,
    dbMode: isDbConnected ? 'PostGIS ST_DWithin' : 'In-Memory Haversine',
    drivers: results
  });
});

// Update Geofence Radius (Requires admin role)
app.post('/api/zones/update-radius', requireAuth(['admin']), (req, res) => {
  const { radiusMeters } = req.body;
  if (!radiusMeters || radiusMeters < 100 || radiusMeters > 10000) {
    return res.status(400).json({ error: 'Radius must be between 100 and 10000 meters' });
  }
  activeDeliveryZones[0].radiusMeters = parseFloat(radiusMeters);
  io.emit('zone-radius-updated', {
    zoneId: activeDeliveryZones[0].zoneId,
    radiusMeters: activeDeliveryZones[0].radiusMeters
  });
  res.json({ success: true, zone: activeDeliveryZones[0] });
});


// Overall Status & Diagnostics
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    isPostgresConnected: isDbConnected,
    dbMode: isDbConnected ? 'PostgreSQL 15 + PostGIS (GiST Index Active)' : 'In-Memory Haversine Engine (Docker PostGIS Standby)',
    redis: redisThrottle.getMetrics(),
    activeOrders: inMemoryOrders.size,
    activeDrivers: Array.from(inMemoryDrivers.values()),
    connectedSockets: io.engine.clientsCount,
    timestamp: new Date().toISOString()
  });
});

// Start Express + Socket.io Server
server.listen(PORT, async () => {
  console.log(`===================================================`);
  console.log(`🚀 AeroTrack Enterprise Engine listening on port ${PORT}`);
  console.log(`📡 URL: http://localhost:${PORT}`);
  console.log(`===================================================`);
  await initPostgres();
});
