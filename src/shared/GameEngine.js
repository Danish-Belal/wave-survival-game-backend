// ============================================================
// shared/GameEngine.js
// Pure game-logic engine. No I/O – only state mutation.
// The RoomServer feeds inputs here and broadcasts outputs.
// ============================================================

const { GAME_CONFIG } = require('./constants');
const { v4: uuidv4 } = require('uuid');

class GameEngine {
  constructor(players, onEvent) {
    this.onEvent = onEvent; // callback(eventType, payload)
    this.players  = {};     // playerId → PlayerState
    this.enemies  = {};     // enemyId  → EnemyState
    this.wave     = 0;
    this.alive    = 0;
    this.phase    = 'waiting'; // waiting | in_wave | intermission | game_over
    this.tickInterval = null;

    for (const p of players) {
      this.players[p.id] = this._createPlayer(p.id, p.name);
    }
  }

  // ── Lifecycle ─────────────────────────────────────────────

  start() {
    this.phase = 'intermission';
    this._startNextWave();
    this.tickInterval = setInterval(() => this._tick(), GAME_CONFIG.TICK_RATE_MS);
  }

  stop() {
    clearInterval(this.tickInterval);
    this.tickInterval = null;
  }

  // ── Input Handlers ────────────────────────────────────────

  handleMove(playerId, { x, y, direction }) {
    const p = this.players[playerId];
    if (!p || p.isDead) return;
    // Clamp to map bounds
    p.x = Math.max(0, Math.min(GAME_CONFIG.MAP_WIDTH,  x));
    p.y = Math.max(0, Math.min(GAME_CONFIG.MAP_HEIGHT, y));
    p.direction = direction || p.direction;
    p.lastMoveAt = Date.now();
    this.onEvent('PLAYER_MOVED', { playerId, x: p.x, y: p.y, direction: p.direction });
  }

  handleAttack(playerId, { targetId }) {
    const p = this.players[playerId];
    if (!p || p.isDead) return;
    const now = Date.now();
    if (now - p.lastAttackAt < GAME_CONFIG.PLAYER_ATTACK_COOLDOWN_MS) return;
    p.lastAttackAt = now;

    // If targetId given, hit that enemy; otherwise auto-target nearest
    const enemy = targetId ? this.enemies[targetId] : this._nearestEnemy(p);
    if (!enemy) return;

    const dist = this._dist(p, enemy);
    if (dist > GAME_CONFIG.PLAYER_ATTACK_RANGE) return;

    const dmg = GAME_CONFIG.PLAYER_ATTACK_DAMAGE;
    this.onEvent('PLAYER_ATTACKED', { playerId, enemyId: enemy.id, damage: dmg });
    this._damageEnemy(enemy, dmg, playerId);
  }

  handleSkill(playerId, { skillId, x, y }) {
    const p = this.players[playerId];
    if (!p || p.isDead) return;
    // Area-of-effect attack around target point
    const radius = 200;
    const dmg = 25;
    const hit = [];
    for (const e of Object.values(this.enemies)) {
      if (this._distXY(e, { x, y }) <= radius) {
        hit.push(e.id);
        this._damageEnemy(e, dmg, playerId);
      }
    }
    this.onEvent('SKILL_USED', { playerId, skillId, x, y, hitEnemies: hit, damage: dmg });
  }

  // ── Tick ──────────────────────────────────────────────────

  _tick() {
    if (this.phase !== 'in_wave') return;
    this._moveEnemies();
    this._enemyAttack();
    this._checkWaveCleared();
  }

  _moveEnemies() {
    const alivePlayers = Object.values(this.players).filter(p => !p.isDead);
    if (alivePlayers.length === 0) return;

    for (const e of Object.values(this.enemies)) {
      if (e.isDead) continue;
      // Target nearest living player
      let nearest = alivePlayers[0];
      let nearDist = this._dist(e, nearest);
      for (const p of alivePlayers) {
        const d = this._dist(e, p);
        if (d < nearDist) { nearest = p; nearDist = d; }
      }
      if (nearDist <= GAME_CONFIG.ENEMY_ATTACK_RANGE) continue; // in range, don't move
      const dx = nearest.x - e.x;
      const dy = nearest.y - e.y;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      e.x += (dx / len) * GAME_CONFIG.ENEMY_SPEED;
      e.y += (dy / len) * GAME_CONFIG.ENEMY_SPEED;
    }
  }

  _enemyAttack() {
    const now = Date.now();
    for (const e of Object.values(this.enemies)) {
      if (e.isDead) continue;
      if (now - e.lastAttackAt < GAME_CONFIG.ENEMY_ATTACK_COOLDOWN_MS) continue;

      for (const p of Object.values(this.players)) {
        if (p.isDead) continue;
        if (this._dist(e, p) <= GAME_CONFIG.ENEMY_ATTACK_RANGE) {
          e.lastAttackAt = now;
          const dmg = e.damage;
          p.hp = Math.max(0, p.hp - dmg);
          this.onEvent('PLAYER_HIT', { playerId: p.id, enemyId: e.id, damage: dmg, hpLeft: p.hp });
          if (p.hp === 0 && !p.isDead) {
            p.isDead = true;
            p.diedAt = now;
            this.onEvent('PLAYER_DIED', { playerId: p.id });
            this._checkAllDead();
          }
          break; // one target per attack per tick
        }
      }
    }
  }

  _checkWaveCleared() {
    const aliveEnemies = Object.values(this.enemies).filter(e => !e.isDead);
    if (aliveEnemies.length === 0) {
      this.phase = 'intermission';
      this.onEvent('WAVE_CLEAR', { wave: this.wave });
      setTimeout(() => {
        if (this.phase === 'intermission') this._startNextWave();
      }, GAME_CONFIG.WAVE_INTERMISSION_MS);
    }
  }

  _checkAllDead() {
    const alive = Object.values(this.players).filter(p => !p.isDead);
    if (alive.length === 0) {
      this.phase = 'game_over';
      this.stop();
      this.onEvent('GAME_OVER', { wave: this.wave, reason: 'all_dead' });
    }
  }

  // ── Wave Management ───────────────────────────────────────

  _startNextWave() {
    this.wave += 1;
    this.enemies = {}; // clear old dead
    const count = Math.floor(
      GAME_CONFIG.WAVE_ENEMY_BASE * Math.pow(GAME_CONFIG.WAVE_ENEMY_MULTIPLIER, this.wave - 1)
    );
    const spawned = [];
    for (let i = 0; i < count; i++) {
      const e = this._spawnEnemy();
      spawned.push(e);
    }
    this.phase = 'in_wave';
    this.onEvent('WAVE_START', { wave: this.wave, enemies: spawned });
  }

  _spawnEnemy() {
    const id = uuidv4();
    const hp = Math.floor(GAME_CONFIG.ENEMY_BASE_HP * (1 + (this.wave - 1) * 0.2));
    const dmg = Math.floor(GAME_CONFIG.ENEMY_BASE_DAMAGE * (1 + (this.wave - 1) * 0.1));
    // Spawn on map edge
    const side = Math.floor(Math.random() * 4);
    let x, y;
    if (side === 0) { x = Math.random() * GAME_CONFIG.MAP_WIDTH; y = 0; }
    else if (side === 1) { x = GAME_CONFIG.MAP_WIDTH;  y = Math.random() * GAME_CONFIG.MAP_HEIGHT; }
    else if (side === 2) { x = Math.random() * GAME_CONFIG.MAP_WIDTH; y = GAME_CONFIG.MAP_HEIGHT; }
    else                 { x = 0; y = Math.random() * GAME_CONFIG.MAP_HEIGHT; }

    const enemy = { id, x, y, hp, maxHp: hp, damage: dmg, isDead: false,
                    lastAttackAt: 0, type: this._enemyType() };
    this.enemies[id] = enemy;
    return enemy;
  }

  _enemyType() {
    const types = ['zombie', 'runner', 'brute'];
    if (this.wave < 3) return 'zombie';
    if (this.wave < 6) return types[Math.floor(Math.random() * 2)];
    return types[Math.floor(Math.random() * 3)];
  }

  // ── Damage Helpers ────────────────────────────────────────

  _damageEnemy(enemy, dmg, attackerId) {
    enemy.hp = Math.max(0, enemy.hp - dmg);
    this.onEvent('ENEMY_HIT', { enemyId: enemy.id, damage: dmg, hpLeft: enemy.hp, attackerId });
    if (enemy.hp === 0 && !enemy.isDead) {
      enemy.isDead = true;
      this.onEvent('ENEMY_DIED', { enemyId: enemy.id, killedBy: attackerId });
      // Give XP to attacker
      const p = this.players[attackerId];
      if (p) {
        p.xp += GAME_CONFIG.XP_PER_KILL;
        const newLevel = Math.floor(p.xp / 100) + 1;
        if (newLevel > p.level) {
          p.level = newLevel;
          this.onEvent('PLAYER_LEVELED_UP', { playerId: attackerId, level: newLevel });
        }
      }
    }
  }

  // ── Snapshot ──────────────────────────────────────────────

  getSnapshot() {
    return {
      wave: this.wave,
      phase: this.phase,
      players: Object.values(this.players).map(p => ({
        id: p.id, name: p.name, x: p.x, y: p.y,
        hp: p.hp, maxHp: p.maxHp, isDead: p.isDead,
        level: p.level, xp: p.xp
      })),
      enemies: Object.values(this.enemies)
        .filter(e => !e.isDead)
        .map(e => ({ id: e.id, x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp, type: e.type }))
    };
  }

  // ── Util ──────────────────────────────────────────────────

  _createPlayer(id, name) {
    return {
      id, name,
      x: GAME_CONFIG.MAP_WIDTH / 2 + (Math.random() - 0.5) * 200,
      y: GAME_CONFIG.MAP_HEIGHT / 2 + (Math.random() - 0.5) * 200,
      hp: GAME_CONFIG.PLAYER_MAX_HP,
      maxHp: GAME_CONFIG.PLAYER_MAX_HP,
      isDead: false,
      level: 1,
      xp: 0,
      lastMoveAt: 0,
      lastAttackAt: 0,
      direction: 'down'
    };
  }

  _dist(a, b)          { return Math.sqrt((a.x-b.x)**2 + (a.y-b.y)**2); }
  _distXY(e, { x, y }) { return Math.sqrt((e.x-x)**2 + (e.y-y)**2); }

  _nearestEnemy(player) {
    let nearest = null, nearDist = Infinity;
    for (const e of Object.values(this.enemies)) {
      if (e.isDead) continue;
      const d = this._dist(player, e);
      if (d < nearDist) { nearest = e; nearDist = d; }
    }
    return nearest;
  }
}

module.exports = GameEngine;
