// ============================================================
// room-server/Room.js
// Manages one battle room: player slots, reconnect tokens,
// countdown, and wraps the GameEngine.
// ============================================================

const { v4: uuidv4 } = require('uuid');
const { ROOM_CONFIG, S2C } = require('../shared/constants');
const GameEngine = require('../shared/GameEngine');

class Room {
  constructor(roomId, io) {
    this.id       = roomId;
    this.io       = io;              // socket.io server (for broadcasting)
    this.ns       = `room:${roomId}`; // socket.io room name

    this.players   = new Map();      // socketId → PlayerMeta
    this.tokenMap  = new Map();      // reconnectToken → playerId
    this.playerIds = new Map();      // playerId → socketId (current)

    this.state     = 'waiting';      // waiting | countdown | battle | finished
    this.engine    = null;
    this.countdownTimer = null;
    this.createdAt = Date.now();
  }

  // ── Join & Leave ─────────────────────────────────────────

  addPlayer(socket, playerName) {
    if (this.players.size >= ROOM_CONFIG.MAX_PLAYERS) {
      socket.emit(S2C.ERROR, { code: 'ROOM_FULL', message: 'Room is full.' });
      return false;
    }
    if (this.state !== 'waiting') {
      socket.emit(S2C.ERROR, { code: 'GAME_IN_PROGRESS', message: 'Game already started.' });
      return false;
    }

    const playerId = uuidv4();
    const token    = uuidv4();

    const meta = {
      playerId,
      name: playerName || `Player_${playerId.slice(0, 5)}`,
      socketId: socket.id,
      token,
      isReady: false,
      isConnected: true,
      disconnectedAt: null
    };

    this.players.set(socket.id, meta);
    this.tokenMap.set(token, playerId);
    this.playerIds.set(playerId, socket.id);

    socket.join(this.ns);

    // Ack to the joining player
    socket.emit(S2C.ROOM_JOINED, {
      roomId: this.id,
      playerId,
      reconnectToken: token,
      playerCount: this.players.size,
      maxPlayers: ROOM_CONFIG.MAX_PLAYERS
    });

    // Notify others
    socket.to(this.ns).emit(S2C.PLAYER_JOINED, {
      playerId,
      name: meta.name,
      playerCount: this.players.size
    });

    // Send current room state to newcomer
    socket.emit(S2C.ROOM_STATE, this._buildRoomState());

    this._maybeStartCountdown();
    return true;
  }

  removePlayer(socketId) {
    const meta = this.players.get(socketId);
    if (!meta) return;

    if (this.state === 'waiting') {
      this.players.delete(socketId);
      this.tokenMap.delete(meta.token);
      this.playerIds.delete(meta.playerId);
      this.io.to(this.ns).emit(S2C.PLAYER_LEFT, { playerId: meta.playerId });
      this._cancelCountdownIfNeeded();
    } else {
      // During battle: keep state, allow reconnect
      meta.isConnected = false;
      meta.disconnectedAt = Date.now();
      meta.socketId = null;
      this.playerIds.set(meta.playerId, null);
      this.io.to(this.ns).emit(S2C.PLAYER_LEFT, { playerId: meta.playerId, temporary: true });
      // Schedule cleanup after grace period
      setTimeout(() => this._pruneDisconnected(meta.playerId), ROOM_CONFIG.RECONNECT_GRACE_MS);
    }
  }

  reconnectPlayer(socket, token) {
    const playerId = this.tokenMap.get(token);
    if (!playerId) {
      socket.emit(S2C.ERROR, { code: 'INVALID_TOKEN', message: 'Invalid reconnect token.' });
      return false;
    }

    // Find meta by playerId
    let meta = null;
    for (const m of this.players.values()) {
      if (m.playerId === playerId) { meta = m; break; }
    }
    if (!meta) {
      socket.emit(S2C.ERROR, { code: 'PLAYER_NOT_FOUND' });
      return false;
    }

    // Remap socket
    this.players.delete(meta.socketId); // remove old socketId key
    meta.socketId    = socket.id;
    meta.isConnected = true;
    meta.disconnectedAt = null;
    this.players.set(socket.id, meta);
    this.playerIds.set(playerId, socket.id);

    socket.join(this.ns);
    socket.emit(S2C.PLAYER_RECONNECTED, {
      roomId: this.id,
      playerId,
      gameState: this.engine ? this.engine.getSnapshot() : null
    });

    this.io.to(this.ns).emit(S2C.PLAYER_RECONNECTED, { playerId, name: meta.name });
    return true;
  }

  // ── Countdown ────────────────────────────────────────────

  _maybeStartCountdown() {
    if (this.state !== 'waiting') return;
    if (this.players.size < ROOM_CONFIG.MIN_PLAYERS_TO_START) return;
    if (this.countdownTimer) return;

    let seconds = ROOM_CONFIG.COUNTDOWN_SECONDS;
    this.state = 'countdown';

    const tick = () => {
      this.io.to(this.ns).emit(S2C.COUNTDOWN, { seconds });
      if (seconds <= 0) {
        this._startBattle();
      } else {
        seconds--;
        this.countdownTimer = setTimeout(tick, 1000);
      }
    };
    tick();
  }

  _cancelCountdownIfNeeded() {
    if (this.players.size < ROOM_CONFIG.MIN_PLAYERS_TO_START && this.state === 'countdown') {
      clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
      this.state = 'waiting';
      this.io.to(this.ns).emit(S2C.COUNTDOWN, { seconds: -1, cancelled: true });
    }
  }

  // ── Battle ────────────────────────────────────────────────

  _startBattle() {
    this.state = 'battle';
    const playerList = [...this.players.values()].map(m => ({
      id: m.playerId, name: m.name
    }));

    this.engine = new GameEngine(playerList, (eventType, payload) => {
      this._onEngineEvent(eventType, payload);
    });

    this.io.to(this.ns).emit(S2C.GAME_START, {
      players: playerList,
      mapWidth:  2000,
      mapHeight: 2000
    });

    this.engine.start();
  }

  _onEngineEvent(eventType, payload) {
    const eventMap = {
      PLAYER_MOVED:     S2C.PLAYER_MOVED,
      PLAYER_ATTACKED:  S2C.PLAYER_ATTACKED,
      PLAYER_HIT:       S2C.PLAYER_HIT,
      PLAYER_DIED:      S2C.PLAYER_DIED,
      PLAYER_LEVELED_UP:S2C.PLAYER_LEVELED_UP,
      SKILL_USED:       S2C.PLAYER_ATTACKED, // reuse event
      ENEMY_HIT:        S2C.ENEMY_HIT,
      ENEMY_DIED:       S2C.ENEMY_DIED,
      WAVE_START:       S2C.WAVE_START,
      WAVE_CLEAR:       S2C.WAVE_CLEAR,
      GAME_OVER:        S2C.GAME_OVER
    };
    const evt = eventMap[eventType];
    if (!evt) return;
    this.io.to(this.ns).emit(evt, payload);
    if (eventType === 'GAME_OVER') {
      this.state = 'finished';
    }
  }

  // ── Input Forwarding ─────────────────────────────────────

  handleMove(socketId, data) {
    if (!this.engine) return;
    const meta = this.players.get(socketId);
    if (!meta) return;
    this.engine.handleMove(meta.playerId, data);
  }

  handleAttack(socketId, data) {
    if (!this.engine) return;
    const meta = this.players.get(socketId);
    if (!meta) return;
    this.engine.handleAttack(meta.playerId, data);
  }

  handleSkill(socketId, data) {
    if (!this.engine) return;
    const meta = this.players.get(socketId);
    if (!meta) return;
    this.engine.handleSkill(meta.playerId, data);
  }

  // ── Helpers ───────────────────────────────────────────────

  _pruneDisconnected(playerId) {
    for (const [sid, meta] of this.players.entries()) {
      if (meta.playerId === playerId && !meta.isConnected) {
        this.players.delete(sid);
        this.tokenMap.delete(meta.token);
        this.playerIds.delete(playerId);
        // Kill their in-game character
        if (this.engine && this.engine.players[playerId]) {
          this.engine.players[playerId].isDead = true;
          this.io.to(this.ns).emit(S2C.PLAYER_DIED, { playerId, reason: 'disconnected' });
        }
      }
    }
  }

  _buildRoomState() {
    return {
      roomId: this.id,
      state: this.state,
      playerCount: this.players.size,
      maxPlayers: ROOM_CONFIG.MAX_PLAYERS,
      players: [...this.players.values()].map(m => ({
        playerId: m.playerId,
        name: m.name,
        isConnected: m.isConnected
      }))
    };
  }

  isFull()     { return this.players.size >= ROOM_CONFIG.MAX_PLAYERS; }
  isEmpty()    { return this.players.size === 0; }
  isFinished() { return this.state === 'finished'; }
  playerCount(){ return this.players.size; }
}

module.exports = Room;
