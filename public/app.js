/**
 * AEROTRACK ENTERPRISE LOGISTICS PLATFORM
 * Multi-Role Decoupled Architecture:
 * 1. Customer View: Uber/Swiggy Simplicity & Dynamic Stepper
 * 2. Driver Cockpit: Action-Oriented Touch Targets, State Machine, Offline Dead-Reckoning
 * 3. Admin & Engineering Console: Redis Buffer Gauge, PostGIS GiST Visualizer, SDET Runner
 */

// ==========================================================
// 1. Waypoint Routes & Fleet Configuration
// ==========================================================
const SIM_ROUTES = {
  route_sf_downtown: [
    { lat: 37.7749, lng: -122.4194, speed: 42.0 },
    { lat: 37.7772, lng: -122.4158, speed: 38.5 },
    { lat: 37.7801, lng: -122.4120, speed: 35.0 },
    { lat: 37.7828, lng: -122.4082, speed: 32.0 },
    { lat: 37.7850, lng: -122.4048, speed: 28.5 },
    { lat: 37.7872, lng: -122.4025, speed: 24.0 }, // Enters 1000m Geofence
    { lat: 37.7885, lng: -122.4008, speed: 18.0 },
    { lat: 37.7901, lng: -122.3995, speed: 12.0 }, // Hub Arrival (450 Mission St)
    { lat: 37.7915, lng: -122.3980, speed: 15.0 },
    { lat: 37.7928, lng: -122.3965, speed: 25.0 },
    { lat: 37.7890, lng: -122.3930, speed: 35.0 },
    { lat: 37.7840, lng: -122.3970, speed: 40.0 },
    { lat: 37.7790, lng: -122.4050, speed: 42.0 },
    { lat: 37.7749, lng: -122.4194, speed: 42.0 }
  ],
  route_market_st: [
    { lat: 37.7600, lng: -122.4350, speed: 35.0 },
    { lat: 37.7670, lng: -122.4280, speed: 30.0 },
    { lat: 37.7749, lng: -122.4194, speed: 28.0 },
    { lat: 37.7810, lng: -122.4100, speed: 25.0 },
    { lat: 37.7890, lng: -122.4010, speed: 20.0 },
    { lat: 37.7901, lng: -122.3995, speed: 10.0 },
    { lat: 37.7940, lng: -122.3940, speed: 22.0 }
  ],
  route_waterfront: [
    { lat: 37.8080, lng: -122.4170, speed: 40.0 },
    { lat: 37.8020, lng: -122.4020, speed: 38.0 },
    { lat: 37.7955, lng: -122.3937, speed: 35.0 },
    { lat: 37.7901, lng: -122.3995, speed: 15.0 },
    { lat: 37.7845, lng: -122.3880, speed: 42.0 }
  ]
};

const FLEET_DRIVERS = {
  'DRV-904': { name: 'Alex Rivera (Express Van)', color: '#635BFF', routeKey: 'route_sf_downtown' },
  'DRV-302': { name: 'Maya Chen (Eco Cargo Bike)', color: '#059669', routeKey: 'route_market_st' },
  'DRV-518': { name: 'Liam Vance (Refrig. Truck)', color: '#D97706', routeKey: 'route_waterfront' }
};

const DESTINATION_ZONE = {
  name: '450 Mission St Fulfillment Hub',
  lat: 37.7901,
  lng: -122.3995,
  radiusMeters: 1000
};

// ==========================================================
// 2. Global State & App Variables
// ==========================================================
let activeRole = 'customer'; // 'customer', 'driver', 'admin'
const currentDriverId = 'DRV-904';
const currentOrderId = 'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
let currentOrderState = 'in_transit';

let isSimulating = false;
let simTimer = null;
const simIntervalMs = 1200;
let waypointIndex = 0;

// Offline Tunnel Resilience (Dead Reckoning)
let inTunnelMode = false;
let offlineQueue = [];

// Nearest Courier Interactive Tool
let isNearestToolActive = false;

// 60FPS Glide Interpolation State
const markerPositions = {
  'DRV-904': { lat: 37.7749, lng: -122.4194, heading: 45 },
  'DRV-302': { lat: 37.7833, lng: -122.4167, heading: 75 },
  'DRV-518': { lat: 37.7650, lng: -122.4200, heading: 30 }
};
const targetPositions = {
  'DRV-904': { lat: 37.7749, lng: -122.4194, heading: 45, startTime: Date.now(), duration: simIntervalMs },
  'DRV-302': { lat: 37.7833, lng: -122.4167, heading: 75, startTime: Date.now(), duration: simIntervalMs },
  'DRV-518': { lat: 37.7650, lng: -122.4200, heading: 30, startTime: Date.now(), duration: simIntervalMs }
};

// ==========================================================
// 3. Leaflet Map Icon Generators
// ==========================================================
function createVehicleIcon(heading = 0, color = '#635BFF', label = 'DRV-904', showLabel = true) {
  return L.divIcon({
    className: 'custom-vehicle-marker',
    html: `
      <div class="vehicle-icon-wrap" style="transform: rotate(${heading}deg); background: ${color};">
        <svg viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="12 2 19 21 12 17 5 21 12 2"></polygon>
        </svg>
      </div>
      ${showLabel ? `<div class="vehicle-label-tag" style="background:${color}">${label}</div>` : ''}
    `,
    iconSize: [40, 40],
    iconAnchor: [20, 20]
  });
}

function createHubIcon() {
  return L.divIcon({
    className: 'custom-hub-icon',
    html: `<div class="destination-hub-marker" title="450 Mission St Financial Hub">🏢</div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18]
  });
}

function createPickupPinIcon() {
  return L.divIcon({
    className: 'custom-pickup-icon',
    html: `<div style="font-size:24px; filter: drop-shadow(0 2px 4px rgba(0,0,0,0.3));">📦</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15]
  });
}

// ==========================================================
// 4. Initialize The 3 Dedicated Role Maps
// ==========================================================
const CARTO_URL = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
const CARTO_ATTR = '&copy; <a href="https://carto.com/">CARTO</a> &copy; OpenStreetMap';

// --- MAP 1: Customer View Map ---
const customerMap = L.map('customerMap', {
  center: [37.7820, -122.4080],
  zoom: 14,
  zoomControl: false
});
L.control.zoom({ position: 'bottomright' }).addTo(customerMap);
L.tileLayer(CARTO_URL, { attribution: CARTO_ATTR, maxZoom: 19, subdomains: 'abcd' }).addTo(customerMap);

const customerHubMarker = L.marker([DESTINATION_ZONE.lat, DESTINATION_ZONE.lng], { icon: createHubIcon() })
  .addTo(customerMap)
  .bindPopup(`<strong>${DESTINATION_ZONE.name}</strong><br>Delivery Destination`);

const customerVehicleMarker = L.marker([markerPositions['DRV-904'].lat, markerPositions['DRV-904'].lng], {
  icon: createVehicleIcon(45, '#635BFF', 'Alex Rivera', false),
  zIndexOffset: 1000
}).addTo(customerMap);

const customerRouteLine = L.polyline(SIM_ROUTES.route_sf_downtown.map(p => [p.lat, p.lng]), {
  color: '#635BFF',
  weight: 4,
  opacity: 0.7,
  dashArray: '8, 8'
}).addTo(customerMap);

// --- MAP 2: Driver Cockpit Map ---
const driverMap = L.map('driverMap', {
  center: [markerPositions['DRV-904'].lat, markerPositions['DRV-904'].lng],
  zoom: 16,
  zoomControl: true
});
L.tileLayer(CARTO_URL, { attribution: CARTO_ATTR, maxZoom: 19, subdomains: 'abcd' }).addTo(driverMap);

const driverHubMarker = L.marker([DESTINATION_ZONE.lat, DESTINATION_ZONE.lng], { icon: createHubIcon() })
  .addTo(driverMap)
  .bindPopup(`<strong>Delivery Destination</strong><br>${DESTINATION_ZONE.name}`);

const driverVehicleMarker = L.marker([markerPositions['DRV-904'].lat, markerPositions['DRV-904'].lng], {
  icon: createVehicleIcon(45, '#635BFF', 'MY VAN', true),
  zIndexOffset: 1000
}).addTo(driverMap);

const driverTrail = L.polyline([[markerPositions['DRV-904'].lat, markerPositions['DRV-904'].lng]], {
  color: '#635BFF',
  weight: 4,
  opacity: 0.8
}).addTo(driverMap);

// --- MAP 3: Admin & Engineering Map ---
const adminMap = L.map('adminMap', {
  center: [37.7820, -122.4080],
  zoom: 13,
  zoomControl: true
});
L.tileLayer(CARTO_URL, { attribution: CARTO_ATTR, maxZoom: 19, subdomains: 'abcd' }).addTo(adminMap);

const adminHubMarker = L.marker([DESTINATION_ZONE.lat, DESTINATION_ZONE.lng], { icon: createHubIcon() })
  .addTo(adminMap)
  .bindPopup(`<strong>PostGIS Geofence Target</strong><br>${DESTINATION_ZONE.name}`);

let adminGeofenceCircle = L.circle([DESTINATION_ZONE.lat, DESTINATION_ZONE.lng], {
  radius: DESTINATION_ZONE.radiusMeters,
  color: '#635BFF',
  fillColor: '#635BFF',
  fillOpacity: 0.08,
  weight: 2,
  dashArray: '6, 8'
}).addTo(adminMap);

const adminFleetMarkers = {};
const adminFleetTrails = {};

Object.keys(FLEET_DRIVERS).forEach(driverId => {
  const info = FLEET_DRIVERS[driverId];
  const pos = markerPositions[driverId];
  adminFleetMarkers[driverId] = L.marker([pos.lat, pos.lng], {
    icon: createVehicleIcon(pos.heading, info.color, driverId, true),
    zIndexOffset: 1000
  }).addTo(adminMap).bindPopup(`<strong>${info.name}</strong><br>Courier Code: ${driverId}`);

  adminFleetTrails[driverId] = L.polyline([[pos.lat, pos.lng]], {
    color: info.color,
    weight: 3,
    opacity: 0.7
  }).addTo(adminMap);
});

let adminPickupMarker = null;
let adminNearestLine = null;

// ==========================================================
// 5. 60 FPS Smooth Marker Glide Loop (Ease-Out Cubic)
// ==========================================================
function startGlideEngine() {
  function animate() {
    const now = Date.now();
    Object.keys(targetPositions).forEach(id => {
      const target = targetPositions[id];
      const current = markerPositions[id];
      if (!target || !current) return;

      const elapsed = now - target.startTime;
      const progress = Math.min(1, elapsed / target.duration);
      const ease = 1 - Math.pow(1 - progress, 3); // Cubic ease out

      const curLat = current.lat + (target.lat - current.lat) * ease;
      const curLng = current.lng + (target.lng - current.lng) * ease;

      // Update corresponding map markers
      if (id === currentDriverId) {
        customerVehicleMarker.setLatLng([curLat, curLng]);
        driverVehicleMarker.setLatLng([curLat, curLng]);
      }
      if (adminFleetMarkers[id]) {
        adminFleetMarkers[id].setLatLng([curLat, curLng]);
      }

      if (progress >= 1) {
        current.lat = target.lat;
        current.lng = target.lng;
        current.heading = target.heading;
      }
    });

    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
}
startGlideEngine();

// ==========================================================
// 6. Audio Notification Synthesizer (Web Audio API)
// ==========================================================
let audioContext = null;
function playGeofenceArrivalTone() {
  try {
    if (!audioContext) audioContext = new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === 'suspended') audioContext.resume();

    const now = audioContext.currentTime;
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now); // D5
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.15); // A5

    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

    osc.connect(gain);
    gain.connect(audioContext.destination);

    osc.start(now);
    osc.stop(now + 0.5);
  } catch (e) {}
}

// ==========================================================
// 7. Role Tab Navigation Controller
// ==========================================================
const roleTabButtons = document.querySelectorAll('.role-tab-btn');
const tabViews = {
  customer: document.getElementById('tabCustomerView'),
  driver: document.getElementById('tabDriverView'),
  admin: document.getElementById('tabAdminView')
};

roleTabButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    const targetTab = btn.getAttribute('data-tab');
    if (!targetTab || targetTab === activeRole) return;

    // Toggle Tab Button Active State
    roleTabButtons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');

    // Toggle Tab Views Visibility
    Object.keys(tabViews).forEach(tabKey => {
      tabViews[tabKey].classList.toggle('active', tabKey === targetTab);
    });

    activeRole = targetTab;
    logAdminWs('system', `🔄 Navigation role switched to: [${targetTab.toUpperCase()}]`);

    // Invalidate Leaflet Size to properly redraw tiles when unhidden
    setTimeout(() => {
      if (targetTab === 'customer') customerMap.invalidateSize();
      if (targetTab === 'driver') driverMap.invalidateSize();
      if (targetTab === 'admin') adminMap.invalidateSize();
    }, 50);
  });
});

// ==========================================================
// 8. Socket.io Client & Event Listeners
// ==========================================================
const socket = io();

const socketStatusPill = document.getElementById('socketStatusPill');
const redisStatusText = document.getElementById('redisStatusText');

socket.on('connect', () => {
  logAdminWs('system', `✓ Socket.io connected (ID: ${socket.id}). Subscribing to order room.`);
  socketStatusPill.innerHTML = `<span class="pulse-dot online"></span><span class="label">Socket: Live 60Hz</span>`;
  socket.emit('join-order-room', `order_room_${currentDriverId}`);
  fetchRedisMetrics();
});

socket.on('disconnect', () => {
  logAdminWs('alert', `✕ Socket disconnected. Reconnecting to backend...`);
  socketStatusPill.innerHTML = `<span class="pulse-dot offline" style="background:#EF4444"></span><span class="label">Socket: Offline</span>`;
});

socket.on('map-update', (data) => {
  handleLiveTelemetry(data);
});

socket.on('fleet-telemetry', (data) => {
  if (data.driverId !== currentDriverId) {
    updateFleetPosition(data);
  }
});

socket.on('geofence-alert', (alert) => {
  logAdminWs('alert', `🚨 [GEOFENCE TRIGGER] ${alert.driverId} ENTERED ${alert.zoneName}! Distance: ${alert.distanceMeters}m`);
  playGeofenceArrivalTone();
});

socket.on('order-state-changed', (transition) => {
  logAdminWs('system', `📋 [STATE MACHINE] Order ${transition.orderCode}: ${transition.previousState.toUpperCase()} ➔ ${transition.currentState.toUpperCase()}`);
  currentOrderState = transition.currentState;
  renderOrderStateAcrossViews(currentOrderState);
});

socket.on('offline-batch-synced', (data) => {
  logAdminWs('system', `⚡ [DEAD RECKONING] Burst sync ingested ${data.batchCount} cached telemetry points into Redis!`);
  fetchRedisMetrics();
});

// ==========================================================
// 9. Telemetry Ingestion & Multi-View Dispatcher
// ==========================================================
function handleLiveTelemetry(data) {
  const { driverId, latitude, longitude, speed, heading, geofence, queryLatencyMs } = data;

  // 1. Update target position for 60fps glide
  targetPositions[driverId] = {
    lat: latitude,
    lng: longitude,
    heading: heading,
    startTime: Date.now(),
    duration: simIntervalMs
  };

  // Rotate vehicle marker icons
  customerVehicleMarker.setIcon(createVehicleIcon(heading, '#635BFF', 'Alex Rivera', false));
  driverVehicleMarker.setIcon(createVehicleIcon(heading, '#635BFF', 'MY VAN', true));
  if (adminFleetMarkers[driverId]) {
    adminFleetMarkers[driverId].setIcon(createVehicleIcon(heading, FLEET_DRIVERS[driverId].color, driverId, true));
  }

  // Add trail points
  driverTrail.addLatLng([latitude, longitude]);
  if (adminFleetTrails[driverId]) {
    adminFleetTrails[driverId].addLatLng([latitude, longitude]);
  }

  // Smooth follow for driver map
  if (activeRole === 'driver') {
    driverMap.panTo([latitude, longitude], { animate: true, duration: 0.6 });
  }

  // --- DISPATCH TO TAB 1: CUSTOMER VIEW ---
  updateCustomerView(geofence, speed);

  // --- DISPATCH TO TAB 2: DRIVER COCKPIT ---
  updateDriverCockpit(speed, heading);

  // --- DISPATCH TO TAB 3: ADMIN CONSOLE ---
  updateAdminConsole(driverId, latitude, longitude, speed, heading, geofence, queryLatencyMs);

  // Log in WebSocket Inspector
  logAdminWs('rx', `← RX [${driverId}]: ${latitude.toFixed(5)}, ${longitude.toFixed(5)} | ${speed.toFixed(1)} km/h | Dist: ${geofence.distanceMeters}m | Latency: ${queryLatencyMs}ms`);
}

function updateFleetPosition(data) {
  const { driverId, latitude, longitude, heading } = data;
  if (!FLEET_DRIVERS[driverId]) return;

  targetPositions[driverId] = {
    lat: latitude,
    lng: longitude,
    heading: heading,
    startTime: Date.now(),
    duration: simIntervalMs
  };

  if (adminFleetMarkers[driverId]) {
    adminFleetMarkers[driverId].setIcon(createVehicleIcon(heading, FLEET_DRIVERS[driverId].color, driverId, true));
  }
  if (adminFleetTrails[driverId]) {
    adminFleetTrails[driverId].addLatLng([latitude, longitude]);
  }
}

// ==========================================================
// 10. TAB 1: CUSTOMER VIEW UPDATERS
// ==========================================================
const customerEtaDisplay = document.getElementById('customerEtaDisplay');
const customerArrivalBanner = document.getElementById('customerArrivalBanner');
const customerBannerText = document.getElementById('customerBannerText');
const custPlayBtn = document.getElementById('custPlayBtn');
const custPlayIcon = document.getElementById('custPlayIcon');
const custPlayText = document.getElementById('custPlayText');

function updateCustomerView(geofence, speed) {
  // Update ETA Pill
  if (speed > 2) {
    const minsRemaining = Math.max(1, Math.round(geofence.distanceMeters / (speed * 1000 / 60)));
    customerEtaDisplay.textContent = `~${minsRemaining} mins`;
  } else if (geofence.distanceMeters < 150) {
    customerEtaDisplay.textContent = 'Arrived';
  }

  // Update Arrival Banner (Geofence alert in simple consumer terms)
  if (geofence.isInside) {
    customerArrivalBanner.classList.add('arrived');
    customerBannerText.textContent = `🎉 Courier is arriving now at ${geofence.zoneName}! (Within ${geofence.radiusMeters}m perimeter)`;
  } else {
    customerArrivalBanner.classList.remove('arrived');
    customerBannerText.textContent = `Courier is on the way to ${geofence.zoneName}.`;
  }
}

custPlayBtn.addEventListener('click', toggleSimulation);

// ==========================================================
// 11. TAB 2: DRIVER COCKPIT UPDATERS & STATE MACHINE
// ==========================================================
const driverSpeedVal = document.getElementById('driverSpeedVal');
const driverHeadingVal = document.getElementById('driverHeadingVal');
const driverCardinalVal = document.getElementById('driverCardinalVal');
const driverCurrentStatePill = document.getElementById('driverCurrentStatePill');
const driverPrimaryActionBtn = document.getElementById('driverPrimaryActionBtn');
const driverActionPickedUp = document.getElementById('driverActionPickedUp');
const driverActionTransit = document.getElementById('driverActionTransit');
const driverActionCancel = document.getElementById('driverActionCancel');
const driverTransitionHint = document.getElementById('driverTransitionHint');
const driverSimPlayBtn = document.getElementById('driverSimPlayBtn');
const driverPlayIcon = document.getElementById('driverPlayIcon');
const driverPlayText = document.getElementById('driverPlayText');

function updateDriverCockpit(speed, heading) {
  driverSpeedVal.textContent = speed.toFixed(1);
  driverHeadingVal.textContent = `${Math.round(heading)}°`;
  driverCardinalVal.textContent = getCardinalDirection(heading);
}

function getCardinalDirection(angle) {
  const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return directions[Math.round(angle / 45) % 8];
}

// Order State Machine Lifecycle Progression
const NEXT_STATE_MAP = {
  pending: { next: 'accepted', label: '✓ Accept Order' },
  accepted: { next: 'picked_up', label: '✓ Confirm Picked Up' },
  picked_up: { next: 'in_transit', label: '✓ Start Delivery (In Transit)' },
  in_transit: { next: 'delivered', label: '✓ Complete & Mark as Delivered' },
  delivered: { next: 'in_transit', label: '↺ Reset Demo to In Transit' }
};

async function executeStateTransition(targetState) {
  try {
    const res = await fetch(`/api/orders/${currentOrderId}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nextState: targetState })
    });
    const result = await res.json();

    if (!res.ok) {
      driverTransitionHint.style.color = '#DF1B41';
      driverTransitionHint.textContent = `❌ Rejected (${res.status}): ${result.message || result.error}`;
      return;
    }

    driverTransitionHint.style.color = 'var(--text-muted)';
    driverTransitionHint.textContent = `✓ Strict state transition verified: ${result.previousState} ➔ ${result.currentState}`;
    currentOrderState = result.currentState;
    renderOrderStateAcrossViews(currentOrderState);
  } catch (err) {
    console.error('State transition request failed:', err);
  }
}

driverPrimaryActionBtn.addEventListener('click', () => {
  const mapping = NEXT_STATE_MAP[currentOrderState] || NEXT_STATE_MAP.in_transit;
  executeStateTransition(mapping.next);
});

driverActionPickedUp.addEventListener('click', () => executeStateTransition('picked_up'));
driverActionTransit.addEventListener('click', () => executeStateTransition('in_transit'));
driverActionCancel.addEventListener('click', () => executeStateTransition('cancelled'));
driverSimPlayBtn.addEventListener('click', toggleSimulation);

// Tunnel / Offline Dead-Reckoning Resilience Simulator
const driverTunnelToggleBtn = document.getElementById('driverTunnelToggleBtn');
const driverTunnelBtnText = document.getElementById('driverTunnelBtnText');
const driverSignalBadge = document.getElementById('driverSignalBadge');
const driverOfflinePingsCount = document.getElementById('driverOfflinePingsCount');

driverTunnelToggleBtn.addEventListener('click', async () => {
  inTunnelMode = !inTunnelMode;

  if (inTunnelMode) {
    // Entered tunnel (5G disconnected)
    driverTunnelToggleBtn.classList.add('btn-exit-tunnel');
    driverTunnelBtnText.textContent = 'Exit Tunnel & Burst Sync';
    driverSignalBadge.textContent = 'TUNNEL OFFLINE';
    driverSignalBadge.classList.add('in-tunnel');
    logAdminWs('alert', '🚧 [DRIVER TUNNEL] 5G Network lost. Caching coordinates in local memory.');
  } else {
    // Exited tunnel (reconnected to 5G)
    driverTunnelToggleBtn.classList.remove('btn-exit-tunnel');
    driverTunnelBtnText.textContent = 'Enter Tunnel (Go Offline)';
    driverSignalBadge.textContent = '5G ONLINE';
    driverSignalBadge.classList.remove('in-tunnel');

    if (offlineQueue.length > 0) {
      logAdminWs('system', `⚡ [DEAD RECKONING] Exited tunnel. Bursting ${offlineQueue.length} coordinates to /api/telemetry/batch-sync...`);
      try {
        const response = await fetch('/api/telemetry/batch-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            driverId: currentDriverId,
            orderId: currentOrderId,
            coordinates: offlineQueue
          })
        });
        const resData = await response.json();
        offlineQueue = [];
        driverOfflinePingsCount.textContent = '0';
        logAdminWs('system', `✓ [DEAD RECKONING] Successfully synchronized ${resData.processedCount} queued telemetry pings!`);
        fetchRedisMetrics();
      } catch (err) {
        console.error('Batch sync failed:', err);
      }
    }
  }
});

// Stepper & State Synchronization Across Views
function renderOrderStateAcrossViews(state) {
  const norm = state.toLowerCase();
  driverCurrentStatePill.textContent = `CURRENT STATUS: ${norm.toUpperCase()}`;

  const mapping = NEXT_STATE_MAP[norm] || NEXT_STATE_MAP.in_transit;
  driverPrimaryActionBtn.textContent = mapping.label;

  // Customer Stepper UI
  const steps = [
    { id: 'custStepPending', line: 'line1', key: 'pending' },
    { id: 'custStepPickedUp', line: 'line2', key: 'picked_up' },
    { id: 'custStepInTransit', line: 'line3', key: 'in_transit' },
    { id: 'custStepDelivered', line: null, key: 'delivered' }
  ];

  const stateOrder = ['pending', 'accepted', 'picked_up', 'in_transit', 'delivered'];
  const curIdx = stateOrder.indexOf(norm);

  steps.forEach(s => {
    const el = document.getElementById(s.id);
    if (!el) return;
    const stepTargetIdx = stateOrder.indexOf(s.key);

    el.classList.remove('step-done', 'step-current');
    if (curIdx > stepTargetIdx) {
      el.classList.add('step-done');
      el.querySelector('.step-circle').textContent = '✓';
    } else if (curIdx === stepTargetIdx) {
      el.classList.add('step-current');
      el.querySelector('.step-circle').textContent = '●';
    } else {
      el.querySelector('.step-circle').textContent = '○';
    }

    if (s.line) {
      const lineEl = document.getElementById(s.line);
      if (lineEl) {
        lineEl.classList.toggle('active', curIdx > stepTargetIdx);
      }
    }
  });
}

// ==========================================================
// 12. TAB 3: ADMIN & ENGINEERING CONSOLE UPDATERS
// ==========================================================
const adminRedisDepth = document.getElementById('adminRedisDepth');
const adminTotalFlushed = document.getElementById('adminTotalFlushed');
const adminManualFlushBtn = document.getElementById('adminManualFlushBtn');
const adminGeofenceDist = document.getElementById('adminGeofenceDist');
const adminRadiusVal = document.getElementById('adminRadiusVal');
const adminGeofenceTag = document.getElementById('adminGeofenceTag');
const adminRunSuiteBtn = document.getElementById('adminRunSuiteBtn');
const adminNearestCourierBtn = document.getElementById('adminNearestCourierBtn');
const adminFitAllBtn = document.getElementById('adminFitAllBtn');
const adminReplaySlider = document.getElementById('adminReplaySlider');
const adminReplayPct = document.getElementById('adminReplayPct');
const adminSqlCode = document.getElementById('adminSqlCode');
const adminRadiusSlider = document.getElementById('adminRadiusSlider');
const adminRadiusDisplay = document.getElementById('adminRadiusDisplay');
const adminWsConsole = document.getElementById('adminWsConsole');
const sdetExecutionStatus = document.getElementById('sdetExecutionStatus');
const sdetOutputBox = document.getElementById('sdetOutputBox');

function updateAdminConsole(driverId, lat, lng, speed, heading, geofence, latency) {
  // PostGIS Distance & Boundary Tag
  adminGeofenceDist.textContent = `${geofence.distanceMeters.toLocaleString()} m`;
  adminRadiusVal.textContent = `${geofence.radiusMeters}m`;

  if (geofence.isInside) {
    adminGeofenceTag.textContent = 'INSIDE ZONE';
    adminGeofenceTag.classList.add('inside');
  } else {
    adminGeofenceTag.textContent = 'OUTSIDE';
    adminGeofenceTag.classList.remove('inside');
  }

  // Update Dynamic PostGIS SQL Query Display
  adminSqlCode.innerHTML = `
<span style="color:#64748B">-- 1. Redis Telemetry Ingestion (3s throttle buffer)</span>
<span style="color:#6366F1">RPUSH</span> telemetry:buffer '{"driverId":"${driverId}","lat":${lat.toFixed(5)},"lng":${lng.toFixed(5)},"speed":${speed.toFixed(1)}}'

<span style="color:#64748B">-- 2. PostGIS GiST Indexed Spatial Query (ST_DWithin spherical geography)</span>
<span style="color:#0A2540; font-weight:700;">SELECT</span> driver_id,
       <span style="color:#0284C7">ST_Distance</span>(location::geography, <span style="color:#0284C7">ST_SetSRID</span>(<span style="color:#0284C7">ST_MakePoint</span>(-122.3995, 37.7901), 4326)::geography) AS distance_meters,
       <span style="color:#0284C7">ST_DWithin</span>(location::geography, <span style="color:#0284C7">ST_SetSRID</span>(<span style="color:#0284C7">ST_MakePoint</span>(-122.3995, 37.7901), 4326)::geography, ${DESTINATION_ZONE.radiusMeters}) AS is_within_radius
<span style="color:#0A2540; font-weight:700;">FROM</span> driver_locations
<span style="color:#0A2540; font-weight:700;">WHERE</span> driver_id = <span style="color:#059669">'44444444-4444-4444-4444-444444444444'</span>;
<span style="color:#059669">/* Result: distance = ${geofence.distanceMeters}m | is_inside = ${geofence.isInside ? 'TRUE' : 'FALSE'} (Query Latency: ${latency}ms) */</span>`.trim();
}

// Fetch Redis Metrics
async function fetchRedisMetrics() {
  try {
    const res = await fetch('/api/redis/metrics');
    const metrics = await res.json();
    adminRedisDepth.textContent = metrics.currentBufferDepth;
    adminTotalFlushed.textContent = metrics.totalFlushedToPostgres;
    redisStatusText.textContent = `Redis: ${metrics.mode} (${metrics.currentBufferDepth} queued)`;
  } catch (e) {}
}
setInterval(fetchRedisMetrics, 2500);

// Manual Redis Batch Flush
adminManualFlushBtn.addEventListener('click', async () => {
  try {
    adminManualFlushBtn.textContent = 'Flushing...';
    const res = await fetch('/api/redis/flush-now', { method: 'POST' });
    const data = await res.json();
    logAdminWs('system', `⚡ Flushed batch of ${data.result.insertedCount} records from Redis to PostgreSQL.`);
    adminManualFlushBtn.textContent = 'Flush Batch Now';
    fetchRedisMetrics();
  } catch (err) {
    adminManualFlushBtn.textContent = 'Flush Batch Now';
  }
});

// Run SDET Automated Regression Suite from Admin Console
adminRunSuiteBtn.addEventListener('click', async () => {
  // Auto-switch to SDET inspector tab
  document.querySelectorAll('.insp-tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.insp-tab-content').forEach(c => c.classList.remove('active'));
  const sdetTabBtn = document.querySelector('.insp-tab-btn[data-target="adminSdetTab"]');
  const sdetTabContent = document.getElementById('adminSdetTab');
  if (sdetTabBtn && sdetTabContent) {
    sdetTabBtn.classList.add('active');
    sdetTabContent.classList.add('active');
  }

  adminRunSuiteBtn.disabled = true;
  adminRunSuiteBtn.textContent = '⏳ Executing 5 E2E Tests...';
  sdetExecutionStatus.textContent = 'Spawning regression suite process against live database & Redis pipeline...';
  sdetOutputBox.textContent = 'Running: node tests/regression_suite.js\nWaiting for test runner output...';

  try {
    const response = await fetch('/api/sdet/run-suite', { method: 'POST' });
    const data = await response.json();

    adminRunSuiteBtn.disabled = false;
    adminRunSuiteBtn.textContent = '▶ Re-run SDET Regression Suite';

    if (data.success) {
      sdetExecutionStatus.textContent = `✓ Automated Suite Passed (Exit Code 0 at ${new Date(data.timestamp).toLocaleTimeString()})`;
      sdetOutputBox.textContent = data.output || data.stdout;
    } else {
      sdetExecutionStatus.textContent = `❌ Suite Failed (Exit Code ${data.exitCode})`;
      sdetOutputBox.textContent = (data.output || data.stdout) + '\n' + (data.stderr || '');
    }
  } catch (err) {
    adminRunSuiteBtn.disabled = false;
    adminRunSuiteBtn.textContent = '▶ Re-run SDET Regression Suite';
    sdetExecutionStatus.textContent = `❌ Request failed: ${err.message}`;
  }
});

// Dynamic Geofence Radius Slider
adminRadiusSlider.addEventListener('input', async (e) => {
  const newRadius = parseInt(e.target.value, 10);
  adminRadiusDisplay.textContent = `${newRadius}m`;
  adminRadiusVal.textContent = `${newRadius}m`;
  DESTINATION_ZONE.radiusMeters = newRadius;
  adminGeofenceCircle.setRadius(newRadius);

  await fetch('/api/zones/update-radius', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ radiusMeters: newRadius })
  });
});

// Trip Replay Scrubber
adminReplaySlider.addEventListener('input', async (e) => {
  const pct = parseInt(e.target.value, 10);
  adminReplayPct.textContent = `${pct}% ${pct === 100 ? '(Live)' : '(Auditing)'}`;

  try {
    const res = await fetch(`/api/audit/replay/${currentOrderId}`);
    const data = await res.json();
    if (data.breadcrumbs && data.breadcrumbs.length > 0) {
      const targetIdx = Math.floor((pct / 100) * (data.breadcrumbs.length - 1));
      const pt = data.breadcrumbs[targetIdx];
      if (pt) {
        adminFleetMarkers[currentDriverId].setLatLng([pt.lat, pt.lng]);
        adminMap.panTo([pt.lat, pt.lng]);
      }
    }
  } catch (err) {}
});

// Find Nearest Courier Spatial Tool
adminNearestCourierBtn.addEventListener('click', () => {
  isNearestToolActive = !isNearestToolActive;
  adminNearestCourierBtn.classList.toggle('active', isNearestToolActive);
  adminNearestCourierBtn.textContent = isNearestToolActive ? '🎯 Click Map for Pickup Pin' : '📍 Find Nearest Courier';

  if (!isNearestToolActive) {
    if (adminPickupMarker) adminMap.removeLayer(adminPickupMarker);
    if (adminNearestLine) adminMap.removeLayer(adminNearestLine);
  }
});

adminMap.on('click', async (e) => {
  if (!isNearestToolActive) return;
  const { lat, lng } = e.latlng;

  if (adminPickupMarker) adminMap.removeLayer(adminPickupMarker);
  if (adminNearestLine) adminMap.removeLayer(adminNearestLine);

  adminPickupMarker = L.marker([lat, lng], { icon: createPickupPinIcon() }).addTo(adminMap);

  try {
    const res = await fetch(`/api/drivers/nearby?lat=${lat}&lng=${lng}&radius=5000`);
    const data = await res.json();

    if (data.drivers && data.drivers.length > 0) {
      const nearest = data.drivers[0];
      adminNearestLine = L.polyline([[lat, lng], [nearest.latitude, nearest.longitude]], {
        color: '#DF1B41',
        weight: 3,
        dashArray: '6, 8'
      }).addTo(adminMap);

      adminPickupMarker.bindPopup(`
        <strong>📍 Dispatch Point</strong><br>
        <strong>Nearest Courier:</strong> ${nearest.name}<br>
        <strong>Distance:</strong> ${nearest.distanceMeters}m (via ${data.dbMode})<br>
        <strong>ETA:</strong> ~${Math.max(1, Math.round(nearest.distanceMeters / 550))} min
      `).openPopup();
    }
  } catch (err) {}
});

adminFitAllBtn.addEventListener('click', () => {
  const points = Object.keys(markerPositions).map(k => [markerPositions[k].lat, markerPositions[k].lng]);
  points.push([DESTINATION_ZONE.lat, DESTINATION_ZONE.lng]);
  adminMap.fitBounds(points, { padding: [40, 40] });
});

// Inspector Sub-tabs
document.querySelectorAll('.insp-tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.insp-tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.insp-tab-content').forEach(c => c.classList.remove('active'));

    btn.classList.add('active');
    const targetId = btn.getAttribute('data-target');
    const targetContent = document.getElementById(targetId);
    if (targetContent) targetContent.classList.add('active');
  });
});

function logAdminWs(type, message) {
  if (!adminWsConsole) return;
  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;
  entry.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
  adminWsConsole.appendChild(entry);
  adminWsConsole.scrollTop = adminWsConsole.scrollHeight;
  while (adminWsConsole.children.length > 100) {
    adminWsConsole.removeChild(adminWsConsole.firstChild);
  }
}

// ==========================================================
// 13. Shared Route Simulation Engine
// ==========================================================
function toggleSimulation() {
  if (isSimulating) {
    pauseSimulation();
  } else {
    startSimulation();
  }
}

function startSimulation() {
  if (isSimulating) return;
  isSimulating = true;

  // Sync Customer View UI
  custPlayIcon.textContent = '⏸';
  custPlayText.textContent = 'Pause Delivery Ride';
  custPlayBtn.classList.add('btn-secondary');

  // Sync Driver Cockpit UI
  driverPlayIcon.textContent = '⏸';
  driverPlayText.textContent = 'Pause Driving Route';
  driverSimPlayBtn.classList.add('btn-secondary');

  simTimer = setInterval(stepSimulation, simIntervalMs);
  logAdminWs('system', `▶ Simulation loop started. Emitting telemetry every ${simIntervalMs}ms.`);
}

function pauseSimulation() {
  if (!isSimulating) return;
  isSimulating = false;
  clearInterval(simTimer);
  simTimer = null;

  // Sync Customer View UI
  custPlayIcon.textContent = '▶';
  custPlayText.textContent = 'Simulate Delivery Ride';
  custPlayBtn.classList.remove('btn-secondary');

  // Sync Driver Cockpit UI
  driverPlayIcon.textContent = '▶';
  driverPlayText.textContent = 'Start Driving Route';
  driverSimPlayBtn.classList.remove('btn-secondary');

  logAdminWs('system', `⏸ Simulation loop paused.`);
}

function stepSimulation() {
  const route = SIM_ROUTES.route_sf_downtown;
  if (!route || route.length === 0) return;

  const currentPt = route[waypointIndex];
  waypointIndex = (waypointIndex + 1) % route.length;
  const nextPt = route[waypointIndex];
  const heading = calculateBearing(currentPt.lat, currentPt.lng, nextPt.lat, nextPt.lng);

  // If in tunnel mode, buffer to offline queue
  if (inTunnelMode) {
    offlineQueue.push({
      latitude: currentPt.lat,
      longitude: currentPt.lng,
      speed: currentPt.speed,
      heading: heading
    });
    driverOfflinePingsCount.textContent = offlineQueue.length;
    logAdminWs('alert', `🚇 [TUNNEL OFFLINE] Cached ping #${offlineQueue.length} locally in memory.`);
    return;
  }

  // Normal mode: emit via WebSocket
  socket.emit('driver-location-update', {
    driverId: currentDriverId,
    latitude: currentPt.lat,
    longitude: currentPt.lng,
    speed: currentPt.speed,
    heading: heading,
    status: currentOrderState,
    orderId: currentOrderId
  });
}

function calculateBearing(lat1, lon1, lat2, lon2) {
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const y = Math.sin(dLon) * Math.cos(lat2 * Math.PI / 180);
  const x = Math.cos(lat1 * Math.PI / 180) * Math.sin(lat2 * Math.PI / 180) -
            Math.sin(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// Initial view invalidate
setTimeout(() => {
  customerMap.invalidateSize();
}, 200);
