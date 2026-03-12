// ============================================================
// room-server/index.js
// One Room Server process. Can run many instances behind the
// Gateway load-balancer.  Each instance manages N rooms.
// ============================================================

const express = require('express');
const http    = require('http');
const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');

const Room = require('./Room');
const { C2S, S2C } = require('../shared/constants');

const PORT         = process.env.ROOM_PORT || 3001;
const SERVER_ID    = process.env.SERVER_ID  || `room-server-${PORT}`;
const MAX_ROOMS    = parseInt(process.env.MAX_ROOMS || '100');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, {
  cors: { origin: '*' },
  pingTimeout:  20000,
  pingInterval: 10000
});

app.use(express.json());

// ── Room Registry ─────────────────────────────────────────────
const rooms = new Map(); // roomId → Room

function getOrCreateAvailableRoom() {
  // Find a waiting room that isn't full
  for (const room of rooms.values()) {
    if (room.state === 'waiting' && !room.isFull()) return room;
  }
  // Create new room
  if (rooms.size >= MAX_ROOMS) return null;
  const roomId = uuidv4();
  const room   = new Room(roomId, io);
  rooms.set(roomId, room);
  return room;
}

// ── Internal HTTP API (called by Gateway) ─────────────────────

app.get('/internal/health', (_, res) => {
  res.json({
    serverId: SERVER_ID,
    rooms: rooms.size,
    players: [...rooms.values()].reduce((s, r) => s + r.playerCount(), 0),
    maxRooms: MAX_ROOMS,
    load: rooms.size / MAX_ROOMS
  });
});

app.get('/internal/rooms', (_, res) => {
  const list = [...rooms.values()].map(r => ({
    roomId: r.id,
    state: r.state,
    playerCount: r.playerCount(),
    isFull: r.isFull()
  }));
  res.json({ serverId: SERVER_ID, rooms: list });
});

// GET /internal/rooms/:roomId - for Gateway to find which server has a room (reconnect)
app.get('/internal/rooms/:roomId', (req, res) => {
  const room = rooms.get(req.params.roomId);
  if (!room) return res.status(404).json({ error: 'Room not found' });
  res.json({
    roomId: room.id,
    state: room.state,
    playerCount: room.playerCount(),
    isFull: room.isFull()
  });
});

app.post('/internal/rooms', (_, res) => {
  const room = getOrCreateAvailableRoom();
  if (!room) return res.status(503).json({ error: 'Server at capacity' });
  res.json({ roomId: room.id, serverId: SERVER_ID });
});

// Periodic cleanup of finished/empty rooms
setInterval(() => {
  for (const [id, room] of rooms.entries()) {
    if ((room.isFinished() || room.isEmpty()) &&
        Date.now() - room.createdAt > 60_000) {
      rooms.delete(id);
      console.log(`[RoomServer] Cleaned up room ${id}`);
    }
  }
}, 30_000);

// ── Socket.IO Event Handlers ──────────────────────────────────

io.on('connection', (socket) => {
  console.log(`[RoomServer:${PORT}] Client connected: ${socket.id}`);

  // ── Join Room ───────────────────────────────────────
  socket.on(C2S.JOIN_ROOM, ({ roomId, playerName }) => {
    let room;
    if (roomId) {
      room = rooms.get(roomId);
      if (!room) {
        socket.emit(S2C.ERROR, { code: 'ROOM_NOT_FOUND', message: `Room ${roomId} not found.` });
        return;
      }
    } else {
      room = getOrCreateAvailableRoom();
      if (!room) {
        socket.emit(S2C.ERROR, { code: 'NO_ROOM_AVAILABLE', message: 'No rooms available.' });
        return;
      }
    }
    room.addPlayer(socket, playerName);
    socket._roomId = room.id;
  });

  // ── Reconnect ───────────────────────────────────────
  socket.on(C2S.RECONNECT, ({ roomId, token }) => {
    const room = rooms.get(roomId);
    if (!room) {
      socket.emit(S2C.ERROR, { code: 'ROOM_NOT_FOUND' });
      return;
    }
    const ok = room.reconnectPlayer(socket, token);
    if (ok) socket._roomId = roomId;
  });

  // ── Player Move ─────────────────────────────────────
  socket.on(C2S.PLAYER_MOVE, (data) => {
    const room = rooms.get(socket._roomId);
    if (room) room.handleMove(socket.id, data);
  });

  // ── Player Attack ───────────────────────────────────
  socket.on(C2S.PLAYER_ATTACK, (data) => {
    const room = rooms.get(socket._roomId);
    if (room) room.handleAttack(socket.id, data);
  });

  // ── Player Skill ────────────────────────────────────
  socket.on(C2S.PLAYER_USE_SKILL, (data) => {
    const room = rooms.get(socket._roomId);
    if (room) room.handleSkill(socket.id, data);
  });

  // ── Ping ────────────────────────────────────────────
  socket.on(C2S.PING, () => socket.emit(S2C.PONG, { ts: Date.now() }));

  // ── Disconnect ──────────────────────────────────────
  socket.on('disconnect', () => {
    const room = rooms.get(socket._roomId);
    if (room) room.removePlayer(socket.id);
    console.log(`[RoomServer:${PORT}] Client disconnected: ${socket.id}`);
  });
});

server.listen(PORT, () => {
  console.log(`[RoomServer] ${SERVER_ID} listening on :${PORT}`);
});

// ── Graceful Shutdown ─────────────────────────────────────────
process.on('SIGTERM', () => {
  console.log('[RoomServer] SIGTERM received – shutting down gracefully');
  io.to('*').emit(S2C.ERROR, { code: 'SERVER_SHUTDOWN', message: 'Server is restarting.' });
  server.close(() => process.exit(0));
});

module.exports = { app, server }; // for tests
