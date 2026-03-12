// ============================================================
// shared/constants.js
// Central config & message types for both gateway and room servers
// ============================================================

// ── Room Config ──────────────────────────────────────────────
const ROOM_CONFIG = {
  MAX_PLAYERS: 50,          // See README for justification
  MIN_PLAYERS_TO_START: 2,
  COUNTDOWN_SECONDS: 10,
  TICK_RATE_MS: 100,        // 10 ticks/sec – enemy AI, wave logic
  RECONNECT_GRACE_MS: 30000 // 30s window to reconnect
};

// ── Game Config ───────────────────────────────────────────────
const GAME_CONFIG = {
  MAP_WIDTH: 2000,
  MAP_HEIGHT: 2000,
  PLAYER_SPEED: 5,
  PLAYER_MAX_HP: 100,
  PLAYER_ATTACK_RANGE: 150,
  PLAYER_ATTACK_DAMAGE: 10,
  PLAYER_ATTACK_COOLDOWN_MS: 500,
  ENEMY_SPEED: 2,
  ENEMY_BASE_HP: 30,
  ENEMY_BASE_DAMAGE: 5,
  ENEMY_ATTACK_RANGE: 40,
  ENEMY_ATTACK_COOLDOWN_MS: 1000,
  XP_PER_KILL: 20,
  WAVE_ENEMY_BASE: 5,           // enemies in wave 1
  WAVE_ENEMY_MULTIPLIER: 1.5,   // enemies grow each wave
  WAVE_INTERMISSION_MS: 5000    // 5s break between waves
};

// ── Client → Server Message Types ────────────────────────────
const C2S = {
  JOIN_ROOM:        'c2s:join_room',
  RECONNECT:        'c2s:reconnect',
  PLAYER_MOVE:      'c2s:player_move',
  PLAYER_ATTACK:    'c2s:player_attack',
  PLAYER_USE_SKILL: 'c2s:player_use_skill',
  PLAYER_READY:     'c2s:player_ready',
  PING:             'c2s:ping'
};

// ── Server → Client Message Types ────────────────────────────
const S2C = {
  // Connection & Room
  ROOM_JOINED:        's2c:room_joined',
  ROOM_STATE:         's2c:room_state',
  PLAYER_JOINED:      's2c:player_joined',
  PLAYER_LEFT:        's2c:player_left',
  PLAYER_RECONNECTED: 's2c:player_reconnected',
  COUNTDOWN:          's2c:countdown',
  ERROR:              's2c:error',
  PONG:               's2c:pong',

  // Battle
  GAME_START:         's2c:game_start',
  GAME_STATE_TICK:    's2c:game_state_tick',
  WAVE_START:         's2c:wave_start',
  WAVE_CLEAR:         's2c:wave_clear',
  WAVE_INTERMISSION:  's2c:wave_intermission',

  // Entity events
  PLAYER_MOVED:       's2c:player_moved',
  PLAYER_ATTACKED:    's2c:player_attacked',
  PLAYER_HIT:         's2c:player_hit',
  PLAYER_DIED:        's2c:player_died',
  PLAYER_REVIVED:     's2c:player_revived',
  PLAYER_LEVELED_UP:  's2c:player_leveled_up',

  ENEMY_SPAWNED:      's2c:enemy_spawned',
  ENEMY_MOVED:        's2c:enemy_moved',
  ENEMY_ATTACKED:     's2c:enemy_attacked',
  ENEMY_HIT:          's2c:enemy_hit',
  ENEMY_DIED:         's2c:enemy_died',

  // Round end
  GAME_OVER:          's2c:game_over',
  ROUND_RESULT:       's2c:round_result'
};

// ── Gateway → Room Internal HTTP ─────────────────────────────
const INTERNAL = {
  HEALTH_CHECK:   'GET  /internal/health',
  ROOM_LIST:      'GET  /internal/rooms',
  CREATE_ROOM:    'POST /internal/rooms',
  GET_ROOM:       'GET  /internal/rooms/:id'
};

module.exports = { ROOM_CONFIG, GAME_CONFIG, C2S, S2C, INTERNAL };
