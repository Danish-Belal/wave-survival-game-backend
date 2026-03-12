// ============================================================
// tests/load-test.js
// Stress test: spawn many bots to see how the server holds up.
// Run: node tests/load-test.js
// ============================================================

const { io } = require('socket.io-client');
const axios  = require('axios');

const GATEWAY   = 'http://localhost:8085';
const ROOM_SERVER = 'http://localhost:3001';
const TOTAL_BOTS = 100;      // total simulated players
const BATCH_SIZE =  10;       // spawn N at a time
const BATCH_DELAY = 500;      // ms between batches

let connected = 0, joined = 0, errors = 0;

async function spawnBot(name) {
  try {
    const { data } = await axios.post(`${GATEWAY}/join`, { playerName: name });
    const wsUrl = data.wsUrl || ROOM_SERVER;
    const roomId = data.roomId;
    const socket = io(wsUrl, { reconnection: false });

    socket.on('connect', () => {
      connected++;
      if (roomId) socket.emit('c2s:join_room', { roomId, playerName: name });
    });
    socket.on('s2c:room_joined', ({ roomId }) => {
      joined++;
    });
    socket.on('s2c:error', () => errors++);
    socket.on('connect_error', () => errors++);

    // Simulate activity
    socket.on('s2c:game_start', () => {
      setInterval(() => {
        socket.emit('c2s:player_move', {
          x: Math.random() * 2000,
          y: Math.random() * 2000
        });
        socket.emit('c2s:player_attack', {});
      }, 200);
    });

    setTimeout(() => socket.disconnect(), 30_000);
  } catch (e) {
    errors++;
  }
}

async function run() {
  console.log(`Load test: ${TOTAL_BOTS} bots, batches of ${BATCH_SIZE}`);
  await new Promise(r => setTimeout(r, 1500));

  for (let i = 0; i < TOTAL_BOTS; i += BATCH_SIZE) {
    const batch = [];
    for (let j = i; j < Math.min(i + BATCH_SIZE, TOTAL_BOTS); j++) {
      batch.push(spawnBot(`LoadBot_${j}`));
    }
    await Promise.all(batch);
    process.stdout.write(`  Spawned ${Math.min(i + BATCH_SIZE, TOTAL_BOTS)}/${TOTAL_BOTS} bots\r`);
    await new Promise(r => setTimeout(r, BATCH_DELAY));
  }

  // Report every 5s
  const report = setInterval(() => {
    console.log(`\n[LoadTest] connected=${connected} joined=${joined} errors=${errors}`);
    try {
      axios.get(`${GATEWAY}/health`).then(({ data }) => {
        data.roomServers?.forEach(s => {
          console.log(`  Server ${s.url}: alive=${s.alive} rooms=${s.rooms} players=${s.players}`);
        });
      });
    } catch {}
  }, 5000);

  setTimeout(() => {
    clearInterval(report);
    console.log('\n=== Load test complete ===');
    process.exit(0);
  }, 35_000);
}

run().catch(console.error);
