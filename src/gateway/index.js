// ============================================================
// gateway/index.js
// Single entry-point for all clients.
// • Discovers Room Servers via HTTP health-checks
// • Routes JOIN requests to least-loaded server
// • Proxies reconnect info back to clients
// • Horizontal scaling: just add more Room Server IPs to ROOM_SERVERS
// ============================================================

const express = require('express');
const http    = require('http');
const axios   = require('axios');

const PORT = process.env.GATEWAY_PORT || 8085;

// In production these come from service discovery / env vars
const ROOM_SERVERS = (process.env.ROOM_SERVERS || 'http://localhost:3001,http://localhost:3002')
  .split(',')
  .map(url => url.trim());

const app    = express();
const server = http.createServer(app);
app.use(express.json());

// ── Health Cache (poll every 5s) ─────────────────────────────
const serverHealth = new Map(); // url → { load, rooms, players, alive }

async function pollHealth() {
  for (const url of ROOM_SERVERS) {
    try {
      const { data } = await axios.get(`${url}/internal/health`, { timeout: 3000 });
      serverHealth.set(url, { ...data, alive: true, url });
    } catch {
      serverHealth.set(url, { alive: false, url, load: 1 });
    }
  }
}
pollHealth();
setInterval(pollHealth, 5000);

// ── Load Balancing ────────────────────────────────────────────
function pickLeastLoadedServer() {
  let best = null, bestLoad = Infinity;
  for (const info of serverHealth.values()) {
    if (info.alive && info.load < bestLoad) {
      best = info;
      bestLoad = info.load;
    }
  }
  return best;
}

// ── Public API ────────────────────────────────────────────────

/**
 * GET /health
 * Public health-check used by monitoring / LB probes.
 */
app.get('/health', (_, res) => {
  const servers = [...serverHealth.values()];
  res.json({
    status: 'ok',
    gateway: true,
    roomServers: servers
  });
});

/**
 * POST /join
 * Client asks: "which room server and room should I connect to?"
 * Returns the websocket URL + roomId so the client opens a direct
 * socket to the Room Server (Gateway is NOT in the data path after this).
 *
 * Body: { playerName?: string, roomId?: string }
 * Response: { wsUrl: string, roomId: string, serverId: string }
 */
app.post('/join', async (req, res) => {
  const { playerName, roomId } = req.body || {};

  // If client wants a specific room, find which server owns it
  if (roomId) {
    for (const [url, info] of serverHealth.entries()) {
      if (!info.alive) continue;
      try {
        const { data } = await axios.get(`${url}/internal/rooms/${roomId}`, { timeout: 3000 });
        if (data) {
          return res.json({
            wsUrl: url.replace(/^http/, 'ws'),
            roomId,
            serverId: info.serverId
          });
        }
      } catch { /* not on this server */ }
    }
    return res.status(404).json({ error: 'Room not found on any server' });
  }

  // Pick least-loaded server and ask it to prepare/return a room
  const target = pickLeastLoadedServer();
  if (!target) {
    return res.status(503).json({ error: 'No room servers available' });
  }

  try {
    const { data } = await axios.post(`${target.url}/internal/rooms`, {}, { timeout: 5000 });
    return res.json({
      wsUrl: target.url.replace(/^http/, 'ws'),
      roomId: data.roomId,
      serverId: data.serverId
    });
  } catch (err) {
    console.error('[Gateway] Room creation failed:', err.message);
    return res.status(502).json({ error: 'Failed to allocate room' });
  }
});

/**
 * GET /servers
 * Returns health of all room servers (admin/debug).
 */
app.get('/servers', (_, res) => {
  res.json([...serverHealth.values()]);
});

server.listen(PORT, () => {
  console.log(`[Gateway] Listening on :${PORT}`);
  console.log(`[Gateway] Room servers: ${ROOM_SERVERS.join(', ')}`);
});

module.exports = { app, server };
