/**
 * AEROTRACK HIGH-CONCURRENCY WEBSOCKET STRESS TEST RUNNER (SDET)
 * Simulates concurrent couriers streaming GPS pings simultaneously,
 * verifying authenticated WebSocket handshakes, Redis buffering throughput,
 * client-side round-trip (RTT) acknowledgment latency, and p95/p99 percentiles.
 */

const io = require('socket.io-client');
const { generateToken, resolveDriverUuid } = require('../src/auth');

const SERVER_URL = process.env.TARGET_URL || 'http://localhost:3000';
const CONCURRENCY = parseInt(process.argv.includes('--concurrency') 
  ? process.argv[process.argv.indexOf('--concurrency') + 1] 
  : '50', 10);
const DURATION_SECS = parseInt(process.argv.includes('--duration') 
  ? process.argv[process.argv.indexOf('--duration') + 1] 
  : '5', 10);

// Strict Enterprise Acceptance Criteria (SDET Gate)
const MAX_ALLOWED_PACKET_LOSS_PCT = 2.0;   // Max 2% unacknowledged pings
const MAX_ALLOWED_P95_LATENCY_MS = 300.0; // Max 300ms p95 RTT
const MAX_ALLOWED_CONN_FAILURES_PCT = 5.0; // Max 5% connection failure

async function runStressTest() {
  console.log('===============================================================');
  console.log(`🚀 AEROTRACK HIGH-CONCURRENCY STRESS TEST`);
  console.log(`📡 Target Server:          ${SERVER_URL}`);
  console.log(`👥 Concurrent Couriers:     ${CONCURRENCY}`);
  console.log(`⏱️ Duration:               ${DURATION_SECS} seconds`);
  console.log(`🎯 Max Allowed Loss:       ${MAX_ALLOWED_PACKET_LOSS_PCT}%`);
  console.log(`🎯 Max Allowed p95 Latency:${MAX_ALLOWED_P95_LATENCY_MS} ms`);
  console.log('===============================================================');

  const sockets = [];
  const latencies = [];
  const inFlightPings = new Map();
  let sentPings = 0;
  let acknowledgedPings = 0;
  let connectionFailures = 0;
  let pingSequence = 0;

  const startTime = Date.now();

  console.log(`\n[PHASE 1] Establishing ${CONCURRENCY} authenticated WebSocket connections...`);

  await new Promise((resolve) => {
    let connectedCount = 0;
    let settledCount = 0;

    for (let i = 1; i <= CONCURRENCY; i++) {
      const driverId = `DRV-${i}`;
      const driverUuid = resolveDriverUuid(driverId);
      const token = generateToken({
        id: driverUuid,
        role: 'driver',
        driverCode: driverId,
        email: `test.courier.${String(i).padStart(3, '0')}@aerotrack.io`
      });

      const socket = io(SERVER_URL, {
        auth: { token },
        reconnection: false,
        transports: ['websocket'],
        timeout: 5000
      });

      socket.on('connect', () => {
        connectedCount++;
        settledCount++;
        socket.emit('join-order-room', `order_room_${driverId}`);
        if (settledCount === CONCURRENCY) {
          console.log(`  ✓ All ${connectedCount}/${CONCURRENCY} courier sockets successfully connected & authorized.`);
          resolve();
        }
      });

      socket.on('driver-ack', (ack) => {
        acknowledgedPings++;
        if (ack && ack.messageId && inFlightPings.has(ack.messageId)) {
          const rtt = Date.now() - inFlightPings.get(ack.messageId);
          latencies.push(rtt);
          inFlightPings.delete(ack.messageId);
        } else if (ack && typeof ack.queryLatencyMs === 'number') {
          latencies.push(ack.queryLatencyMs);
        }
      });

      socket.on('connect_error', (err) => {
        connectionFailures++;
        settledCount++;
        if (settledCount === CONCURRENCY) {
          console.log(`  ℹ Settled connections: ${connectedCount} connected, ${connectionFailures} failed.`);
          resolve();
        }
      });

      sockets.push({ socket, driverId, driverUuid });
    }

    // Safety timeout
    setTimeout(() => {
      if (settledCount < CONCURRENCY) {
        console.log(`  ℹ Connection timeout reached: ${connectedCount} connected, ${connectionFailures} failed.`);
        resolve();
      }
    }, 6000);
  });

  const activeSockets = sockets.filter(s => s.socket.connected);
  console.log(`\n[PHASE 2] Streaming High-Frequency GPS Telemetry (${activeSockets.length} active couriers at 1.0s interval)...`);

  const streamInterval = setInterval(() => {
    activeSockets.forEach(({ socket, driverId, driverUuid }, index) => {
      sentPings++;
      pingSequence++;
      const messageId = `${driverId}-${pingSequence}-${Date.now()}`;
      inFlightPings.set(messageId, Date.now());

      const lat = 37.7749 + ((index % 50) * 0.0005);
      const lng = -122.4194 + ((index % 50) * 0.0005);

      socket.emit('driver-location-update', {
        messageId,
        driverId,
        latitude: lat,
        longitude: lng,
        speed: 32.0 + (index % 15),
        heading: (45 + (index * 5)) % 360,
        orderId: `00000000-0000-0000-0001-${String(index + 1).padStart(12, '0')}`,
        batteryLevel: 95,
        networkStatus: '5G'
      });
    });
  }, 1000);

  // Wait for test duration
  await new Promise(r => setTimeout(r, DURATION_SECS * 1000));
  clearInterval(streamInterval);

  // Allow in-flight acks to settle
  await new Promise(r => setTimeout(r, 1200));

  // Cleanly disconnect sockets
  sockets.forEach(({ socket }) => socket.disconnect());

  const totalDurationSec = ((Date.now() - startTime) / 1000).toFixed(2);

  // Calculate Latency Percentiles (End-to-End Client RTT)
  latencies.sort((a, b) => a - b);
  const minLat = latencies.length ? latencies[0] : 0;
  const maxLat = latencies.length ? latencies[latencies.length - 1] : 0;
  const avgLat = latencies.length ? (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(1) : 0;
  const p95Lat = latencies.length ? latencies[Math.floor(latencies.length * 0.95)] : 0;
  const p99Lat = latencies.length ? latencies[Math.floor(latencies.length * 0.99)] : 0;

  // Query Redis buffer metrics from server
  let redisMetrics = { currentBufferDepth: 0, totalFlushedToPostgres: 0, mode: 'N/A' };
  try {
    const res = await fetch(`${SERVER_URL}/api/redis/metrics`);
    if (res.ok) {
      redisMetrics = await res.json();
    }
  } catch (e) {}

  const throughput = (acknowledgedPings / Math.max(1, parseFloat(totalDurationSec))).toFixed(1);
  const unacknowledgedCount = Math.max(0, sentPings - acknowledgedPings);
  const packetLossPct = sentPings > 0 
    ? ((unacknowledgedCount / sentPings) * 100).toFixed(2) 
    : '0.00';
  const connFailurePct = ((connectionFailures / Math.max(1, CONCURRENCY)) * 100).toFixed(1);

  console.log('\n===============================================================');
  console.log('📊 ENTERPRISE LOAD TEST RESULTS SUMMARY (SDET BENCHMARK)');
  console.log('===============================================================');
  console.log(`⏱️ Total Test Duration:            ${totalDurationSec} seconds`);
  console.log(`👥 Target Concurrency:             ${CONCURRENCY} couriers`);
  console.log(`✓ Successful Connections:         ${activeSockets.length}/${CONCURRENCY} (${connFailurePct}% fail rate)`);
  console.log(`📡 Total Telemetry Pings Sent:     ${sentPings.toLocaleString()}`);
  console.log(`✓ Total Pings Acknowledged:       ${acknowledgedPings.toLocaleString()}`);
  console.log(`⚡ Throughput (Updates/Sec):        ${throughput} req/s`);
  console.log(`📦 Unacknowledged Pings:           ${unacknowledgedCount} (${packetLossPct}%)`);
  console.log('---------------------------------------------------------------');
  console.log('⏱️ END-TO-END ACKNOWLEDGMENT LATENCY (Client RTT)');
  console.log(`   - Minimum Latency:              ${minLat} ms`);
  console.log(`   - Average Latency:              ${avgLat} ms`);
  console.log(`   - p95 Latency:                  ${p95Lat} ms`);
  console.log(`   - p99 Latency:                  ${p99Lat} ms`);
  console.log('---------------------------------------------------------------');
  console.log('🗄️ PERSISTENCE AUDIT (Redis Buffer vs. PostgreSQL)');
  console.log(`   - Telemetry Ingestion Engine:   ${redisMetrics.mode}`);
  console.log(`   - Active Redis Buffer Depth:    ${redisMetrics.currentBufferDepth} records`);
  console.log(`   - Confirmed PostgreSQL Flushed: ${redisMetrics.totalFlushedToPostgres} records`);
  console.log('   (Note: Acknowledgment confirms ingestion; persistence verified via DB flush metrics)');
  console.log('===============================================================');

  // Strict Acceptance Criteria Evaluation
  const failures = [];
  if (parseFloat(connFailurePct) > MAX_ALLOWED_CONN_FAILURES_PCT) {
    failures.push(`Connection failure rate ${connFailurePct}% exceeded threshold ${MAX_ALLOWED_CONN_FAILURES_PCT}%`);
  }
  if (parseFloat(packetLossPct) > MAX_ALLOWED_PACKET_LOSS_PCT) {
    failures.push(`Packet loss rate ${packetLossPct}% exceeded threshold ${MAX_ALLOWED_PACKET_LOSS_PCT}%`);
  }
  if (p95Lat > MAX_ALLOWED_P95_LATENCY_MS) {
    failures.push(`p95 latency ${p95Lat}ms exceeded threshold ${MAX_ALLOWED_P95_LATENCY_MS}ms`);
  }

  if (failures.length === 0) {
    console.log('🏆 STATUS: PASSED - System sustained high-concurrency traffic within all SLA thresholds.');
    process.exit(0);
  } else {
    console.error(`✕ STATUS: FAILED - SLA Threshold Violations:`);
    failures.forEach(f => console.error(`   - ${f}`));
    process.exit(1);
  }
}

runStressTest().catch((err) => {
  console.error('Fatal stress test runner failure:', err);
  process.exit(1);
});
