// ============================================================
// tests/client-sim.js
// Simulates N players joining the same room, playing a battle.
// Run: node tests/client-sim.js
// ============================================================

const { io } = require('socket.io-client');
const axios  = require('axios');

const GATEWAY  = 'http://localhost:8085';
const NUM_BOTS = 4;
const bots     = [];
let   roomId   = null;

const C2S = {
  JOIN_ROOM:   'c2s:join_room',
  PLAYER_MOVE: 'c2s:player_move',
  PLAYER_ATTACK:'c2s:player_attack',
  PING:        'c2s:ping'
};

const S2C = {
  ROOM_JOINED: 's2c:room_joined',
  GAME_START:  's2c:game_start',
  WAVE_START:  's2c:wave_start',
  WAVE_CLEAR:  's2c:wave_clear',
  ENEMY_DIED:  's2c:enemy_died',
  PLAYER_HIT:  's2c:player_hit',
  PLAYER_DIED: 's2c:player_died',
  GAME_OVER:   's2c:game_over',
  COUNTDOWN:   's2c:countdown',
  PONG:        's2c:pong',
  ERROR:       's2c:error'
};

async function spawnBot(name, delayMs = 0) {
  await new Promise(r => setTimeout(r, delayMs));

  // Ask Gateway where to connect
  const { data } = await axios.post(`${GATEWAY}/join`, { playerName: name, roomId });
  if (!roomId) roomId = data.roomId;

  const wsUrl = data.wsUrl || 'http://localhost:3001';
  const socket = io(wsUrl, { reconnection: true, reconnectionDelay: 2000 });

  const bot = { name, socket, playerId: null, token: null, enemyIds: [] };
  bots.push(bot);

  socket.on('connect', () => {
    console.log(`[${name}] Connected. Joining room ${roomId}`);
    socket.emit(C2S.JOIN_ROOM, { roomId, playerName: name });
  });

  socket.on(S2C.ROOM_JOINED, ({ playerId, reconnectToken }) => {
    bot.playerId = playerId;
    bot.token    = reconnectToken;
    console.log(`[${name}] Joined room. playerId=${playerId}`);
  });

  socket.on(S2C.COUNTDOWN, ({ seconds, cancelled }) => {
    if (cancelled) console.log(`[${name}] Countdown cancelled`);
    else           console.log(`[${name}] Countdown: ${seconds}s`);
  });

  socket.on(S2C.GAME_START, ({ players }) => {
    console.log(`[${name}] 🎮 GAME STARTED! ${players.length} players`);
    // Start random movement
    startBotBehavior(bot);
  });

  socket.on(S2C.WAVE_START, ({ wave, enemies }) => {
    bot.enemyIds = enemies.map(e => e.id);
    console.log(`[${name}] 🌊 Wave ${wave} started! ${enemies.length} enemies`);
  });

  socket.on(S2C.WAVE_CLEAR, ({ wave }) => {
    console.log(`[${name}] ✅ Wave ${wave} cleared!`);
  });

  socket.on(S2C.ENEMY_DIED, ({ enemyId }) => {
    bot.enemyIds = bot.enemyIds.filter(id => id !== enemyId);
  });

  socket.on(S2C.PLAYER_HIT, ({ playerId, damage, hpLeft }) => {
    if (playerId === bot.playerId)
      console.log(`[${name}] 💥 Hit for ${damage}! HP left: ${hpLeft}`);
  });

  socket.on(S2C.PLAYER_DIED, ({ playerId }) => {
    if (playerId === bot.playerId)
      console.log(`[${name}] 💀 I DIED`);
  });

  socket.on(S2C.GAME_OVER, ({ wave }) => {
    console.log(`[${name}] 🏁 GAME OVER at wave ${wave}`);
    socket.disconnect();
  });

  socket.on(S2C.ERROR, (err) => {
    console.error(`[${name}] ERROR: ${err.code} - ${err.message}`);
  });

  socket.on(S2C.PONG, ({ ts }) => {
    console.log(`[${name}] Pong latency: ${Date.now() - ts}ms`);
  });

  socket.on('disconnect', () => {
    console.log(`[${name}] Disconnected`);
  });

  return bot;
}

function startBotBehavior(bot) {
  let x = 900 + Math.random() * 200;
  let y = 900 + Math.random() * 200;

  // Move randomly every 300ms
  const moveInterval = setInterval(() => {
    x += (Math.random() - 0.5) * 20;
    y += (Math.random() - 0.5) * 20;
    x = Math.max(50, Math.min(1950, x));
    y = Math.max(50, Math.min(1950, y));
    bot.socket.emit(C2S.PLAYER_MOVE, { x, y, direction: 'right' });
  }, 300);

  // Attack nearest enemy every 600ms
  const attackInterval = setInterval(() => {
    if (bot.enemyIds.length > 0) {
      const targetId = bot.enemyIds[Math.floor(Math.random() * bot.enemyIds.length)];
      bot.socket.emit(C2S.PLAYER_ATTACK, { targetId });
    }
  }, 600);

  // Ping every 5s
  const pingInterval = setInterval(() => {
    bot.socket.emit(C2S.PING);
  }, 5000);

  bot.socket.on('disconnect', () => {
    clearInterval(moveInterval);
    clearInterval(attackInterval);
    clearInterval(pingInterval);
  });
}

// ── Main ──────────────────────────────────────────────────────
async function main() {
  console.log(`\n=== Client Simulation: ${NUM_BOTS} bots ===\n`);

  // Wait for servers to be ready
  await new Promise(r => setTimeout(r, 1500));

  // Check gateway health first
  try {
    const { data } = await axios.get(`${GATEWAY}/health`);
    console.log('Gateway healthy:', JSON.stringify(data.roomServers?.map(s => ({
      alive: s.alive, load: s.load
    }))));
  } catch (e) {
    console.error('Gateway not reachable. Is the server running? (npm start)');
    process.exit(1);
  }

  // Spawn bots with a small delay between each
  for (let i = 0; i < NUM_BOTS; i++) {
    await spawnBot(`Bot_${i + 1}`, i * 500);
  }

  // Let the game run for 60 seconds then exit
  setTimeout(() => {
    console.log('\n=== Simulation complete ===');
    process.exit(0);
  }, 60_000);
}

main().catch(console.error);
