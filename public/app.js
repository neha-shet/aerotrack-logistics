/**
 * AEROTRACK ENTERPRISE LOGISTICS CONTROLLER
 * Decoupled PostGIS Spatial Storage • Redis Throttle • State Machine • Dead Reckoning
 */

// ==========================================
// 1. Waypoint Routes for Realistic Simulation
// ==========================================
const SIM_ROUTES = {
  route_sf_downtown: [
    { lat: 37.7749, lng: -122.4194, speed: 42.0 },
    { lat: 37.7772, lng: -122.4158, speed: 38.5 },
    { lat: 37.7801, lng: -122.4120, speed: 35.0 },
    { lat: 37.7828, lng: -122.4082, speed: 32.0 },
    { lat: 37.7850, lng: -122.4048, speed: 28.5 },
    { lat: 37.7872, lng: -122.4025, speed: 24.0 }, // Enters 1000m Geofence!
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
    { lat: 37.7600, lng: -122.4350, speed: 45.0 },
    { lat: 37.7670, lng: -122.4280, speed: 40.0 },
    { lat: 37.7749, lng: -122.4194, speed: 36.0 },
    { lat: 37.7810, lng: -122.4100, speed: 30.0 },
    { lat: 37.7890, lng: -122.4010, speed: 20.0 },
    { lat: 37.7901, lng: -122.3995, speed: 10.0 },
    { lat: 37.7940, lng: -122.3940, speed: 28.0 }
  ],
  route_waterfront: [
    { lat: 37.8080, lng: -122.4170, speed: 30.0 },
    { lat: 37.8020, lng: -122.4020, speed: 38.0 },
    { lat: 37.7955, lng: -122.3937, speed: 35.0 },
    { lat: 37.7901, lng: -122.3995, speed: 15.0 },
    { lat: 37.7845, lng: -122.3880, speed: 42.0 }
  ]
};

const DRIVER_ASSIGNMENTS = {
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

// ==========================================
// 2. State & State Machine Variables
// ==========================================
let currentRole = 'admin'; // 'admin', 'customer', 'driver'
let currentDriverId = 'DRV-904';
let currentOrderId = 'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
let currentOrderState = 'in_transit';
let currentRouteKey = 'route_sf_downtown';
let viewMode = 'order'; // 'order' or 'fleet'
let simWaypointIndex = 0;
let isSimulating = false;
let simTimer = null;
let simIntervalMs = 1000;
let followDriver = true;
let showTrail = true;
let audioAlertsEnabled = true;
let isNearestCourierToolActive = false;

// Offline Tunnel Queue (Dead Reckoning Resilience)
let inTunnelMode = false;
let offlineQueue = [];

// Fleet indices
const fleetIndices = { 'DRV-904': 0, 'DRV-302': 0, 'DRV-518': 0 };

// Vehicle Marker Smooth Glide Interpolation Cache
const markerPositions = {};
const targetPositions = {};
let glideAnimationId = null;

// DOM Selectors
const roleTabs = document.querySelectorAll('.role-tab');
const adminPanel = document.getElementById('adminPanel');
const customerPanel = document.getElementById('customerPanel');
const driverPanel = document.getElementById('driverPanel');

// Driver Cockpit Elements
const currentOrderStateBadge = document.getElementById('currentOrderStateBadge');
const stateTransitionHint = document.getElementById('stateTransitionHint');
const toggleTunnelBtn = document.getElementById('toggleTunnelBtn');
const tunnelBtnText = document.getElementById('tunnelBtnText');
const tunnelBadge = document.getElementById('tunnelBadge');
const offlineQueueCount = document.getElementById('offlineQueueCount');

// Redis Elements
const redisBufferDepth = document.getElementById('redisBufferDepth');
const totalFlushedVal = document.getElementById('totalFlushedVal');
const manualFlushBtn = document.getElementById('manualFlushBtn');
const redisStatusText = document.getElementById('redisStatusText');

// Replay Elements
const replaySlider = document.getElementById('replaySlider');
const replayLabel = document.getElementById('replayLabel');
const replayPlayBtn = document.getElementById('replayPlayBtn');

// Standard UI
const driverSelect = document.getElementById('driverSelect');
const routeSelect = document.getElementById('routeSelect');
const toggleSimBtn = document.getElementById('toggleSimBtn');
const resetSimBtn = document.getElementById('resetSimBtn');
const simPlayIcon = document.getElementById('simPlayIcon');
const simBtnText = document.getElementById('simBtnText');
const simSpeedSlider = document.getElementById('simSpeedSlider');
const simSpeedLabel = document.getElementById('simSpeedLabel');
const gpsJitterToggle = document.getElementById('gpsJitterToggle');
const activeDriverChip = document.getElementById('activeDriverChip');
const socketStatusPill = document.getElementById('socketStatusPill');
const dbStatusPill = document.getElementById('dbStatusPill');

// Telemetry
const hudSpeed = document.getElementById('hudSpeed');
const hudHeading = document.getElementById('hudHeading');
const hudBearingCardinal = document.getElementById('hudBearingCardinal');
const hudEta = document.getElementById('hudEta');
const hudLatency = document.getElementById('hudLatency');
const speedBar = document.getElementById('speedBar');
const coordsDisplay = document.getElementById('coordsDisplay');
const copyCoordsBtn = document.getElementById('copyCoordsBtn');

// Geofence UI
const geofenceAlertBox = document.getElementById('geofenceAlertBox');
const geofenceStatusTag = document.getElementById('geofenceStatusTag');
const targetZoneName = document.getElementById('targetZoneName');
const geoDistanceVal = document.getElementById('geoDistanceVal');
const proximityBarFill = document.getElementById('proximityBarFill');
const geofenceBannerMsg = document.getElementById('geofenceBannerMsg');
const geofenceRadiusSlider = document.getElementById('geofenceRadiusSlider');
const geofenceRadiusLabel = document.getElementById('geofenceRadiusLabel');
const boundaryLabelText = document.getElementById('boundaryLabelText');

// Inspector & Buttons
const sqlLiveCode = document.getElementById('sqlLiveCode');
const wsLogConsole = document.getElementById('wsLogConsole');
const clearLogsBtn = document.getElementById('clearLogsBtn');
const audioAlertsToggle = document.getElementById('audioAlertsToggle');
const viewOrderModeBtn = document.getElementById('viewOrderModeBtn');
const viewFleetModeBtn = document.getElementById('viewFleetModeBtn');
const nearestCourierBtn = document.getElementById('nearestCourierBtn');
const centerDriverBtn = document.getElementById('centerDriverBtn');
const fitRouteBtn = document.getElementById('fitRouteBtn');
const toggleTrailBtn = document.getElementById('toggleTrailBtn');

// ==========================================
// 3. Leaflet Map Initialization (CartoDB Positron High-Trust Light Map)
// ==========================================
const map = L.map('logisticsMap', {
  center: [37.7820, -122.4080],
  zoom: 14,
  zoomControl: true
});

L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
  attribution: '&copy; <a href="https://carto.com/">CARTO</a> &copy; OpenStreetMap',
  maxZoom: 19,
  subdomains: 'abcd'
}).addTo(map);

// Destination Hub Marker & Geofence Circle
const hubIcon = L.divIcon({
  className: 'custom-hub-icon',
  html: `<div class="destination-hub-marker" title="450 Mission St Hub">🏢</div>`,
  iconSize: [38, 38],
  iconAnchor: [19, 19]
});

const hubMarker = L.marker([DESTINATION_ZONE.lat, DESTINATION_ZONE.lng], { icon: hubIcon })
  .addTo(map)
  .bindPopup(`<strong>${DESTINATION_ZONE.name}</strong><br>Geofence Radius: ${DESTINATION_ZONE.radiusMeters}m`);

let geofenceCircle = L.circle([DESTINATION_ZONE.lat, DESTINATION_ZONE.lng], {
  radius: DESTINATION_ZONE.radiusMeters,
  color: '#635BFF',
  fillColor: '#635BFF',
  fillOpacity: 0.08,
  weight: 2,
  dashArray: '6, 8'
}).addTo(map);

function createVehicleIcon(heading = 0, driverId = 'DRV-904') {
  const driverClass = `driver-${driverId.toLowerCase()}`;
  return L.divIcon({
    className: `custom-vehicle-marker ${driverClass}`,
    html: `
      <div class="vehicle-icon-wrap" style="transform: rotate(${heading}deg);">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="12 2 19 21 12 17 5 21 12 2"></polygon>
        </svg>
      </div>
      <div class="vehicle-label-tag">${driverId}</div>
    `,
    iconSize: [40, 40],
    iconAnchor: [20, 20]
  });
}

const fleetMarkers = {};
const fleetTrails = {};
const initialPositions = {
  'DRV-904': [37.7749, -122.4194],
  'DRV-302': [37.7833, -122.4167],
  'DRV-518': [37.7650, -122.4200]
};

Object.keys(DRIVER_ASSIGNMENTS).forEach(id => {
  const pos = initialPositions[id];
  fleetMarkers[id] = L.marker(pos, { icon: createVehicleIcon(45, id), zIndexOffset: 1000 }).addTo(map);
  fleetTrails[id] = L.polyline([pos], {
    color: DRIVER_ASSIGNMENTS[id].color,
    weight: 3.5,
    opacity: 0.75,
    lineCap: 'round',
    lineJoin: 'round'
  }).addTo(map);

  markerPositions[id] = { lat: pos[0], lng: pos[1], heading: 45 };
  targetPositions[id] = { lat: pos[0], lng: pos[1], heading: 45, startTime: Date.now(), duration: 1000 };
});

let customerPickupMarker = null;
let nearestConnectingLine = null;

// ==========================================
// 4. Smooth Marker Glide Interpolation Engine
// ==========================================
function startGlideLoop() {
  function animate() {
    const now = Date.now();
    Object.keys(targetPositions).forEach(id => {
      const target = targetPositions[id];
      const current = markerPositions[id];
      if (!target || !current) return;

      const elapsed = now - target.startTime;
      const progress = Math.min(1, elapsed / target.duration);

      // Ease-out cubic interpolation
      const ease = 1 - Math.pow(1 - progress, 3);
      const curLat = current.lat + (target.lat - current.lat) * ease;
      const curLng = current.lng + (target.lng - current.lng) * ease;

      if (fleetMarkers[id]) {
        fleetMarkers[id].setLatLng([curLat, curLng]);
        if (progress >= 1) {
          current.lat = target.lat;
          current.lng = target.lng;
        }
      }
    });
    glideAnimationId = requestAnimationFrame(animate);
  }
  glideAnimationId = requestAnimationFrame(animate);
}
startGlideLoop();

// ==========================================
// 5. Audio Synthesizer
// ==========================================
let audioCtx = null;
function playGeofenceChime() {
  if (!audioAlertsEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc1 = audioCtx.createOscillator();
    const osc2 = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(880, now);
    osc1.frequency.exponentialRampToValueAtTime(1320, now + 0.2);

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(440, now);
    osc2.frequency.exponentialRampToValueAtTime(880, now + 0.2);

    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(audioCtx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.6);
    osc2.stop(now + 0.6);
  } catch (e) {}
}

// ==========================================
// 6. Socket.io Client Implementation
// ==========================================
const socket = io();

socket.on('connect', () => {
  logConsole('system', `✓ Connected to AeroTrack Enterprise (ID: ${socket.id})`);
  socketStatusPill.innerHTML = `<span class="pulse-dot online"></span><span class="label">Socket: Connected</span>`;
  socket.emit('join-order-room', `order_room_${currentDriverId}`);
  refreshMetrics();
});

socket.on('disconnect', () => {
  logConsole('alert', `✕ Socket disconnected. Reconnecting...`);
  socketStatusPill.innerHTML = `<span class="pulse-dot offline"></span><span class="label">Socket: Offline</span>`;
});

socket.on('map-update', (data) => {
  handleTelemetryIncoming(data, true);
});

socket.on('fleet-telemetry', (data) => {
  if (viewMode === 'fleet' && data.driverId !== currentDriverId) {
    handleTelemetryIncoming(data, false);
  }
});

socket.on('geofence-alert', (alert) => {
  logConsole('alert', `🚨 [GEOFENCE] ${alert.driverId} ENTERED ${alert.zoneName}! Distance: ${alert.distanceMeters}m`);
});

socket.on('order-state-changed', (transition) => {
  logConsole('system', `📋 [STATE MACHINE] Order ${transition.orderCode} transitioned: ${transition.previousState.toUpperCase()} → ${transition.currentState.toUpperCase()}`);
  updateOrderStateUI(transition.currentState);
});

socket.on('offline-batch-synced', (data) => {
  logConsole('system', `⚡ [DEAD RECKONING] Recovered burst of ${data.batchCount} coordinates from tunnel queue!`);
});

// ==========================================
// 7. Telemetry & Gliding Handler
// ==========================================
function handleTelemetryIncoming(data, isTracked) {
  const { driverId, latitude, longitude, speed, heading, geofence, queryLatencyMs, dbMode } = data;

  // Set target position for smooth 60fps glide
  if (targetPositions[driverId]) {
    markerPositions[driverId] = { ...targetPositions[driverId] };
    targetPositions[driverId] = {
      lat: latitude,
      lng: longitude,
      heading: heading,
      startTime: Date.now(),
      duration: simIntervalMs
    };
    fleetMarkers[driverId].setIcon(createVehicleIcon(heading, driverId));
  }

  if (showTrail && fleetTrails[driverId]) {
    fleetTrails[driverId].addLatLng([latitude, longitude]);
  }

  if (isTracked) {
    logConsole('rx', `← RX [${driverId}]: ${latitude.toFixed(6)}, ${longitude.toFixed(6)} | ${speed.toFixed(1)} km/h | Dist: ${geofence.distanceMeters}m | Latency: ${queryLatencyMs}ms`);

    if (followDriver) {
      map.panTo([latitude, longitude], { animate: true, duration: 0.5 });
    }

    hudSpeed.textContent = speed.toFixed(1);
    speedBar.style.width = `${Math.min(100, (speed / 80) * 100)}%`;
    hudHeading.textContent = `${Math.round(heading)}°`;
    hudBearingCardinal.textContent = getCardinalBearing(heading);

    if (speed > 1) {
      const etaMin = Math.round((geofence.distanceMeters / (speed * 1000 / 60)));
      hudEta.textContent = etaMin <= 0 ? '< 1' : etaMin;
      const customerEta = document.getElementById('customerEtaText');
      if (customerEta) customerEta.textContent = `~${etaMin} mins`;
    }

    hudLatency.textContent = queryLatencyMs;
    coordsDisplay.textContent = `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;

    updateGeofenceUI(geofence);
    updateSqlTerminal(driverId, latitude, longitude, speed, heading, geofence);
  }
}

function updateGeofenceUI(geofence) {
  const { distanceMeters, isInside, radiusMeters, zoneName } = geofence;
  targetZoneName.textContent = zoneName;
  geoDistanceVal.textContent = `${distanceMeters.toLocaleString()} m`;

  const maxDist = 3500;
  const progressPct = 100 - (Math.max(0, Math.min(maxDist, distanceMeters)) / maxDist * 100);
  proximityBarFill.style.width = `${progressPct}%`;

  if (isInside) {
    geofenceStatusTag.textContent = 'INSIDE ZONE';
    geofenceStatusTag.className = 'status-indicator inside';
    geofenceAlertBox.classList.add('alert-active');
    geofenceBannerMsg.className = 'geofence-banner inside-banner';
    geofenceBannerMsg.innerHTML = `✓ Driver INSIDE perimeter (< ${radiusMeters}m). ST_DWithin = TRUE`;
    playGeofenceChime();
  } else {
    geofenceStatusTag.textContent = 'EN ROUTE';
    geofenceStatusTag.className = 'status-indicator outside';
    geofenceAlertBox.classList.remove('alert-active');
    geofenceBannerMsg.className = 'geofence-banner';
    geofenceBannerMsg.innerHTML = `Driver outside perimeter. Distance: ${distanceMeters}m (Threshold: ${radiusMeters}m).`;
  }
}

function updateSqlTerminal(driverId, lat, lng, speed, heading, geofence) {
  sqlLiveCode.innerHTML = `
<span style="color:#64748b">-- 1. Redis Buffer Ingestion (Decoupling 3s telemetry)</span>
<span style="color:#6366f1">RPUSH</span> telemetry:buffer '{"driverId":"${driverId}","lat":${lat.toFixed(6)},"lng":${lng.toFixed(6)},"speed":${speed.toFixed(1)}}'
<span style="color:#6366f1">SET</span> telemetry:latest:${driverId} '...'

<span style="color:#64748b">-- 2. GiST Geofence Check (ST_DWithin on spherical Geography)</span>
<span style="color:#f43f5e">SELECT</span> driver_id, 
       <span style="color:#38bdf8">ST_Distance</span>(location::geography, <span style="color:#38bdf8">ST_SetSRID</span>(<span style="color:#38bdf8">ST_MakePoint</span>(-122.3995, 37.7901), 4326)::geography) AS distance_meters,
       <span style="color:#38bdf8">ST_DWithin</span>(location::geography, <span style="color:#38bdf8">ST_SetSRID</span>(<span style="color:#38bdf8">ST_MakePoint</span>(-122.3995, 37.7901), 4326)::geography, ${DESTINATION_ZONE.radiusMeters}) AS is_within_radius
<span style="color:#f43f5e">FROM</span> driver_locations 
<span style="color:#f43f5e">WHERE</span> driver_id = <span style="color:#a7f3d0">'${driverId}'</span>;
<span style="color:#10b981">/* Result: distance = ${geofence.distanceMeters}m | is_within_radius = ${geofence.isInside ? 'TRUE' : 'FALSE'} */</span>`.trim();
}

// ==========================================
// 8. Driver Simulator & Offline Tunnel Mode
// ==========================================
function startSimulation() {
  if (isSimulating) return;
  isSimulating = true;
  toggleSimBtn.classList.add('btn-pause');
  simPlayIcon.textContent = '⏸';
  simBtnText.textContent = 'Pause Driving';

  simTimer = setInterval(simulateNextStep, simIntervalMs);
  logConsole('system', `▶ Simulation running.`);
}

function pauseSimulation() {
  if (!isSimulating) return;
  isSimulating = false;
  clearInterval(simTimer);
  simTimer = null;
  toggleSimBtn.classList.remove('btn-pause');
  simPlayIcon.textContent = '▶';
  simBtnText.textContent = 'Resume Driving';
  logConsole('system', `⏸ Simulation paused.`);
}

function resetSimulation() {
  pauseSimulation();
  simWaypointIndex = 0;
  offlineQueue = [];
  offlineQueueCount.textContent = '0';
  Object.keys(fleetIndices).forEach(k => { fleetIndices[k] = 0; });
  Object.keys(fleetTrails).forEach(id => {
    const pos = initialPositions[id];
    fleetTrails[id].setLatLngs([pos]);
    if (fleetMarkers[id]) fleetMarkers[id].setLatLng(pos);
  });
  logConsole('system', `↺ Reset.`);
}

function simulateNextStep() {
  const route = SIM_ROUTES[currentRouteKey];
  if (!route || route.length === 0) return;

  const currentPt = route[simWaypointIndex];
  simWaypointIndex = (simWaypointIndex + 1) % route.length;
  const nextPt = route[simWaypointIndex];
  const heading = calculateBearing(currentPt.lat, currentPt.lng, nextPt.lat, nextPt.lng);

  let lat = currentPt.lat;
  let lng = currentPt.lng;
  if (gpsJitterToggle.checked) {
    lat += (Math.random() - 0.5) * 0.0002;
    lng += (Math.random() - 0.5) * 0.0002;
  }

  // Check Tunnel / Offline Mode
  if (inTunnelMode) {
    offlineQueue.push({ latitude: lat, longitude: lng, speed: currentPt.speed, heading });
    offlineQueueCount.textContent = offlineQueue.length;
    logConsole('alert', `🚇 [TUNNEL OFFLINE] Ping cached locally (Queue size: ${offlineQueue.length})`);
    return;
  }

  socket.emit('driver-location-update', {
    driverId: currentDriverId,
    latitude: lat,
    longitude: lng,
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

function getCardinalBearing(deg) {
  const cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return cardinals[Math.round(deg / 45) % 8];
}

// ==========================================
// 9. Role Switching & UI Handlers
// ==========================================
roleTabs.forEach(tab => {
  tab.addEventListener('click', () => {
    roleTabs.forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    currentRole = tab.getAttribute('data-role');

    adminPanel.style.display = currentRole === 'admin' ? 'block' : 'none';
    customerPanel.style.display = currentRole === 'customer' ? 'block' : 'none';
    driverPanel.style.display = currentRole === 'driver' ? 'block' : 'none';

    logConsole('system', `🔄 Switched view to role: [${currentRole.toUpperCase()}]`);
  });
});

// Tunnel Toggle Button (Offline Resilience Demo)
toggleTunnelBtn.addEventListener('click', async () => {
  inTunnelMode = !inTunnelMode;
  if (inTunnelMode) {
    toggleTunnelBtn.classList.add('btn-exit-tunnel');
    tunnelBtnText.textContent = 'Exit Tunnel & Burst Sync';
    tunnelBadge.textContent = 'TUNNEL OFFLINE';
    tunnelBadge.classList.add('in-tunnel');
    logConsole('alert', '🚧 Entered underground tunnel. Network signal lost (Dead reckoning active).');
  } else {
    toggleTunnelBtn.classList.remove('btn-exit-tunnel');
    tunnelBtnText.textContent = 'Enter Tunnel (Go Offline)';
    tunnelBadge.textContent = '5G ONLINE';
    tunnelBadge.classList.remove('in-tunnel');

    if (offlineQueue.length > 0) {
      logConsole('system', `⚡ Exited tunnel. Burst-uploading ${offlineQueue.length} queued telemetry pings...`);
      try {
        const res = await fetch('/api/telemetry/batch-sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            driverId: currentDriverId,
            orderId: currentOrderId,
            coordinates: offlineQueue
          })
        });
        const data = await res.json();
        offlineQueue = [];
        offlineQueueCount.textContent = '0';
        logConsole('system', `✓ Batch sync complete: ${data.processedCount} pings ingested to Redis & PostGIS.`);
      } catch (err) {
        console.error('Batch sync error:', err);
      }
    }
  }
});

// State Machine Transition Buttons (Driver Cockpit)
document.querySelectorAll('.btn-state').forEach(btn => {
  btn.addEventListener('click', async () => {
    const targetState = btn.getAttribute('data-target');
    try {
      const res = await fetch(`/api/orders/${currentOrderId}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nextState: targetState })
      });
      const data = await res.json();

      if (!res.ok) {
        alert(`❌ Illegal State Transition: ${data.message || data.error}`);
        logConsole('alert', `❌ State Machine Blocked Jump to ${targetState.toUpperCase()}: ${data.message}`);
        return;
      }

      currentOrderState = targetState;
      updateOrderStateUI(targetState);
    } catch (err) {
      console.error('Transition error:', err);
    }
  });
});

function updateOrderStateUI(state) {
  const normState = state.toLowerCase();
  currentOrderStateBadge.textContent = `Status: ${normState.toUpperCase()}`;

  document.querySelectorAll('.btn-state').forEach(b => {
    b.classList.toggle('active', b.getAttribute('data-target') === normState);
  });

  // Update Customer Stepper
  const orderSteps = ['pending', 'accepted', 'picked_up', 'in_transit', 'delivered'];
  const curIdx = orderSteps.indexOf(normState);

  orderSteps.forEach((s, idx) => {
    const el = document.getElementById(`step${s.charAt(0).toUpperCase() + s.slice(1).replace(/_([a-z])/g, g => g[1].toUpperCase())}`);
    if (el) {
      el.className = 'step-item';
      if (idx < curIdx) el.classList.add('step-done');
      if (idx === curIdx) el.classList.add('step-current');
    }
  });
}

// Manual Redis Flush
manualFlushBtn.addEventListener('click', async () => {
  const res = await (await fetch('/api/redis/flush-now', { method: 'POST' })).json();
  logConsole('system', `⚡ Flushed batch of ${res.result.insertedCount} pings from Redis to PostgreSQL.`);
  refreshMetrics();
});

async function refreshMetrics() {
  try {
    const res = await fetch('/api/redis/metrics');
    const data = await res.json();
    redisBufferDepth.textContent = data.currentBufferDepth;
    totalFlushedVal.textContent = data.totalFlushedToPostgres;
    redisStatusText.textContent = `${data.mode}: Buffer ${data.currentBufferDepth}`;
  } catch (e) {}
}
setInterval(refreshMetrics, 3000);

// Trip Replay Scrubber (Admin Audit Tool)
replaySlider.addEventListener('input', async (e) => {
  const pct = parseInt(e.target.value, 10);
  replayLabel.textContent = `Audit Replay: ${pct}%`;

  const orderRes = await (await fetch(`/api/audit/replay/${currentOrderId}`)).json();
  if (orderRes.breadcrumbs && orderRes.breadcrumbs.length > 0) {
    const targetIdx = Math.floor((pct / 100) * (orderRes.breadcrumbs.length - 1));
    const pt = orderRes.breadcrumbs[targetIdx];
    if (pt) {
      fleetMarkers[currentDriverId].setLatLng([pt.lat, pt.lng]);
      map.panTo([pt.lat, pt.lng]);
      hudSpeed.textContent = (pt.speed || 0).toFixed(1);
      coordsDisplay.textContent = `${pt.lat.toFixed(6)}, ${pt.lng.toFixed(6)}`;
    }
  }
});

// Controls & Ribbon
toggleSimBtn.addEventListener('click', () => isSimulating ? pauseSimulation() : startSimulation());
resetSimBtn.addEventListener('click', resetSimulation);

viewOrderModeBtn.addEventListener('click', () => {
  viewMode = 'order';
  viewOrderModeBtn.classList.add('active');
  viewFleetModeBtn.classList.remove('active');
  Object.keys(fleetMarkers).forEach(id => {
    if (id === currentDriverId) { fleetMarkers[id].addTo(map); fleetTrails[id].addTo(map); }
    else { map.removeLayer(fleetMarkers[id]); map.removeLayer(fleetTrails[id]); }
  });
});

viewFleetModeBtn.addEventListener('click', () => {
  viewMode = 'fleet';
  viewFleetModeBtn.classList.add('active');
  viewOrderModeBtn.classList.remove('active');
  Object.keys(fleetMarkers).forEach(id => { fleetMarkers[id].addTo(map); fleetTrails[id].addTo(map); });
});

nearestCourierBtn.addEventListener('click', () => {
  isNearestCourierToolActive = !isNearestCourierToolActive;
  nearestCourierBtn.classList.toggle('active', isNearestCourierToolActive);
  nearestCourierBtn.innerHTML = isNearestCourierToolActive ? `<span class="icon">🎯</span> Click Map for Pickup` : `<span class="icon">📍</span> Find Nearest Courier`;
  if (!isNearestCourierToolActive) {
    if (customerPickupMarker) map.removeLayer(customerPickupMarker);
    if (nearestConnectingLine) map.removeLayer(nearestConnectingLine);
  }
});

geofenceRadiusSlider.addEventListener('input', async (e) => {
  const newRadius = parseInt(e.target.value, 10);
  geofenceRadiusLabel.textContent = `${newRadius}m`;
  boundaryLabelText.textContent = `${newRadius}m Boundary`;
  geofenceCircle.setRadius(newRadius);
  DESTINATION_ZONE.radiusMeters = newRadius;
  await fetch('/api/zones/update-radius', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ radiusMeters: newRadius })
  });
});

centerDriverBtn.addEventListener('click', () => {
  followDriver = !followDriver;
  centerDriverBtn.classList.toggle('active', followDriver);
});

fitRouteBtn.addEventListener('click', () => {
  map.fitBounds([[37.7600, -122.4350], [37.8080, -122.3900]], { padding: [40, 40] });
});

toggleTrailBtn.addEventListener('click', () => {
  showTrail = !showTrail;
  toggleTrailBtn.classList.toggle('active', showTrail);
  if (!showTrail) Object.keys(fleetTrails).forEach(id => fleetTrails[id].setLatLngs([]));
});

audioAlertsToggle.addEventListener('change', (e) => { audioAlertsEnabled = e.target.checked; });
clearLogsBtn.addEventListener('click', () => { wsLogConsole.innerHTML = '<div class="log-entry system">[SYSTEM] Cleared.</div>'; });

// Inspector Tab Switching
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.getAttribute('data-tab')).classList.add('active');
  });
});

// Map Click Handler (Nearest Courier or Teleport)
map.on('click', async (e) => {
  const { lat, lng } = e.latlng;
  if (isNearestCourierToolActive) {
    if (customerPickupMarker) map.removeLayer(customerPickupMarker);
    if (nearestConnectingLine) map.removeLayer(nearestConnectingLine);

    const pickupIcon = L.divIcon({
      className: 'custom-pickup-icon',
      html: `<div class="customer-pickup-pin">📦</div>`,
      iconSize: [32, 32],
      iconAnchor: [16, 16]
    });
    customerPickupMarker = L.marker([lat, lng], { icon: pickupIcon }).addTo(map);

    const res = await (await fetch(`/api/drivers/nearby?lat=${lat}&lng=${lng}&radius=4000`)).json();
    if (res.drivers && res.drivers.length > 0) {
      const closest = res.drivers[0];
      nearestConnectingLine = L.polyline([[lat, lng], [closest.latitude, closest.longitude]], {
        color: '#f43f5e',
        weight: 3,
        dashArray: '6, 8',
        opacity: 0.9
      }).addTo(map);

      customerPickupMarker.bindPopup(`
        <strong>📍 Customer Pickup Point</strong><br>
        <strong>Closest:</strong> ${closest.name || closest.driverCode}<br>
        <strong>Distance:</strong> ${closest.distanceMeters}m (via ST_Distance)<br>
        <strong>ETA:</strong> ~${Math.max(1, Math.round(closest.distanceMeters / 600))} min
      `).openPopup();
    }
    return;
  }

  socket.emit('driver-location-update', {
    driverId: currentDriverId,
    latitude: lat,
    longitude: lng,
    speed: 35.0,
    heading: 0,
    status: currentOrderState,
    orderId: currentOrderId
  });
});

function logConsole(type, message) {
  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;
  entry.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
  wsLogConsole.appendChild(entry);
  wsLogConsole.scrollTop = wsLogConsole.scrollHeight;
  while (wsLogConsole.children.length > 150) wsLogConsole.removeChild(wsLogConsole.firstChild);
}
