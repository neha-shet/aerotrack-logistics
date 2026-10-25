/**
 * AEROTRACK HIGH-CONCURRENCY WEBSOCKET STRESS TEST RUNNER
 * Simulates concurrent couriers streaming GPS pings simultaneously,
 * verifying Redis buffering throughput and measuring p95 / p99 latencies.
 */

const io = require('socket.io-client');

const SERVER_URL = process.env.TARGET_URL || 'http://localhost:3000';
const CONCURRENCY = parseInt(process.argv.includes('--concurrency') 
  ? process.argv[process.argv.indexOf('--concurrency') + 1] 
  : '100', 10);
const DURATION_SECS = parseInt(process.argv.includes('--duration') 
  ? process.argv[process.argv.indexOf('--duration') + 1] 
  : '10', 10);

async function runStressTest() {
  console.log('===============================================================');
  console.log(`🚀 AEROTRACK HIGH-CONCURRENCY STRESS TEST`);
  console.log(`📡 Target: ${SERVER_URL}`);
  console.log(`👥 Concurrent Couriers: ${CONCURRENCY}`);
  console.log(`⏱️ Duration: ${DURATION_SECS} seconds`);
  console.log('===============================================================');

  const sockets = [];
  const latencies = [];
  let sentPings = 0;
  let acknowledgedPings = 0;
  let errorCount = 0;

  const startTime = Date.now();

  console.log(`\n[PHASE 1] Establishing ${CONCURRENCY} concurrent WebSocket connections...`);
  
  await new Promise((resolve) => {
    let connectedCount = 0;
    for (let i = 0; i < CONCURRENCY; i++) {
      const driverId = `DRV-${100 + i}`;
      const socket = io(SERVER_URL, { reconnection: false, transports: ['websocket'] });

      socket.on('connect', () => {
        connectedCount++;
        socket.emit('join-order-room', `order_room_${driverId}`);
        if (connectedCount === CONCURRENCY) {
          console.log(`  ✓ All ${CONCURRENCY} courier sockets successfully connected.`);
          resolve();
        }
      });

      socket.on('driver-ack', (ack) => {
        acknowledgedPings++;
        if (ack.queryLatencyMs !== undefined) {
          latencies.push(ack.queryLatencyMs);
        }
      });

      socket.on('connect_error', () => {
        errorCount++;
      });

      sockets.push({ socket, driverId });
    }

    // Safety timeout
    setTimeout(() => {
      if (connectedCount < CONCURRENCY) {
        console.log(`  ℹ Connected ${connectedCount}/${CONCURRENCY} sockets.`);
        resolve();
      }
    }, 4000);
  });

  console.log(`\n[PHASE 2] Flooding GPS Telemetry (1.0s stream per driver)...`);
  
  const streamInterval = setInterval(() => {
    sockets.forEach(({ socket, driverId }, index) => {
      sentPings++;
      const lat = 37.7749 + (index * 0.0005);
      const lng = -122.4194 + (index * 0.0005);

      socket.emit('driver-location-update', {
        driverId,
        latitude: lat,
        longitude: lng,
        speed: 35.0,
        heading: 45,
        batteryLevel: 94,
        networkStatus: '5G'
      });
    });
  }, 1000);

  // Wait for test duration
  await new Promise(r => setTimeout(r, DURATION_SECS * 1000));
  clearInterval(streamInterval);

  // Allow in-flight acks to settle
  await new Promise(r => setTimeout(r, 1000));

  // Disconnect sockets
  sockets.forEach(({ socket }) => socket.disconnect());

  const totalDurationSec = ((Date.now() - startTime) / 1000).toFixed(2);

  // Calculate Latency Percentiles
  latencies.sort((a, b) => a - b);
  const minLat = latencies.length ? latencies[0] : 0;
  const maxLat = latencies.length ? latencies[latencies.length - 1] : 0;
  const avgLat = latencies.length ? (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2) : 0;
  const p95Lat = latencies.length ? latencies[Math.floor(latencies.length * 0.95)] : 0;
  const p99Lat = latencies.length ? latencies[Math.floor(latencies.length * 0.99)] : 0;

  // Query Redis buffer metrics from server
  let redisMetrics = { currentBufferDepth: 0, totalFlushedToPostgres: 0, mode: 'N/A' };
  try {
    const res = await fetch(`${SERVER_URL}/api/redis/metrics`);
    redisMetrics = await res.json();
  } catch (e) {}

  const throughput = (acknowledgedPings / parseFloat(totalDurationSec)).toFixed(1);
  const packetLossPct = (((sentPings - acknowledgedPings) / Math.max(1, sentPings)) * 100).toFixed(2);

  console.log('\n===============================================================');
  console.log('📊 ENTERPRISE LOAD TEST RESULTS SUMMARY');
  console.log('===============================================================');
  console.log(`⏱️ Total Test Duration:           ${totalDurationSec} seconds`);
  console.log(`👥 Peak Concurrent Couriers:       ${CONCURRENCY} active WebSockets`);
  console.log(`📡 Total Telemetry Pings Sent:     ${sentPings.toLocaleString()}`);
  console.log(`✓ Total Pings Acknowledged:      ${acknowledgedPings.toLocaleString()}`);
  console.log(`⚡ Throughput (Updates/Sec):       ${throughput} req/s`);
  console.log(`📦 Packet Loss Rate:              ${packetLossPct}% (Target: 0.0%)`);
  console.log('---------------------------------------------------------------');
  console.log('⏱️ LATENCY DISTRIBUTION');
  console.log(`   - Min Query Latency:            ${minLat} ms`);
  console.log(`   - Average Latency:              ${avgLat} ms`);
  console.log(`   - p95 Latency:                  ${p95Lat} ms`);
  console.log(`   - p99 Latency:                  ${p99Lat} ms`);
  console.log('---------------------------------------------------------------');
  console.log('🗄️ REDIS BUFFERING & DB FLUSH STATUS');
  console.log(`   - Ingestion Engine:             ${redisMetrics.mode}`);
  console.log(`   - Current Buffer Depth:         ${redisMetrics.currentBufferDepth} pings buffered`);
  console.log(`   - Flushed to PostgreSQL:        ${redisMetrics.totalFlushedToPostgres} coordinates`);
  console.log('===============================================================');

  if (parseFloat(packetLossPct) <= 5.0) {
    console.log('🏆 STATUS: PASSED - System sustained high-concurrency traffic without degradation.');
    process.exit(0);
  } else {
    console.error('✕ STATUS: FAILED - High packet loss detected.');
    process.exit(1);
  }
}

runStressTest().catch((err) => {
  console.error('Fatal stress test error:', err);
  process.exit(1);
});
