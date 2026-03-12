# How the Wave Survival Game Backend Works

This document explains the architecture, logic, and flow of the game backend.

---

## 1. What This Project Is

**This is a backend-only game server.** It has:
- ✅ Game logic (enemies, combat, waves, XP)
- ✅ Multiplayer room management
- ✅ WebSocket connections for real-time updates
- ✅ Test bots that simulate players via the console

**It does NOT have:**
- ❌ A visual game client (no graphics, no browser UI)
- ❌ A frontend to "see" the game

The test output you see (e.g., `[Bot_1] 💥 Hit for 5! HP left: 95`) is **console logging** from the bot simulation, not a visual game.

---

## 2. How to See Visuals

To see the game visually, you would need to build a **game client** (frontend) that:
1. Connects to this backend via WebSocket
2. Renders the map, players, enemies
3. Sends move/attack commands when the user clicks or presses keys

Options:
- **Simple web client**: HTML + Canvas/WebGL + Socket.IO client
- **Unity/Godot/Phaser**: A game engine that connects to this server
- **Existing clients**: If someone has built one for this backend

This repo only provides the server. The test bots are for verifying the backend works.

---

## 3. High-Level Architecture

```
                    ┌─────────────────────────────────────┐
                    │           GATEWAY (:8085)            │
                    │  • POST /join → assigns room         │
                    │  • GET /health → health check       │
                    │  • Polls Room Servers every 5s       │
                    └─────────────────┬───────────────────┘
                                      │
                    ┌─────────────────▼───────────────────┐
                    │      ROOM SERVER (:3001)             │
                    │  • Socket.IO WebSocket server        │
                    │  • Manages multiple rooms            │
                    │  • Each room = one battle session    │
                    └─────────────────┬───────────────────┘
                                      │
                    ┌─────────────────▼───────────────────┐
                    │            ROOM                      │
                    │  • Players (up to 50)                │
                    │  • Countdown → Battle                │
                    │  • Wraps GameEngine                  │
                    └─────────────────┬───────────────────┘
                                      │
                    ┌─────────────────▼───────────────────┐
                    │         GAME ENGINE                  │
                    │  • Pure logic (no I/O)               │
                    │  • Enemies, combat, waves, XP        │
                    │  • 10 ticks/second game loop         │
                    └──────────────────────────────────────┘
```

---

## 4. Connection Flow (How a Player Joins)

```
CLIENT                    GATEWAY                    ROOM SERVER
   │                         │                             │
   │  1. POST /join           │                             │
   │  { playerName }         │                             │
   │────────────────────────>│                             │
   │                         │  2. Pick least-loaded       │
   │                         │     server, POST            │
   │                         │     /internal/rooms         │
   │                         │────────────────────────────>│
   │                         │                             │
   │                         │  3. { roomId }              │
   │                         │<────────────────────────────│
   │                         │                             │
   │  4. { wsUrl, roomId }   │                             │
   │<────────────────────────│                             │
   │                         │                             │
   │  5. Connect WebSocket directly to Room Server         │
   │──────────────────────────────────────────────────────>│
   │                         │                             │
   │  6. c2s:join_room { roomId, playerName }              │
   │──────────────────────────────────────────────────────>│
   │                         │                             │
   │  7. s2c:room_joined { playerId, reconnectToken }     │
   │<──────────────────────────────────────────────────────│
```

**Important:** After step 4, the client talks **directly** to the Room Server. The Gateway is no longer in the data path (reduces latency).

---

## 5. Room Lifecycle

| State      | Description |
|------------|-------------|
| `waiting`  | Players joining. Need at least 2 to start. |
| `countdown`| 10-second countdown. If a player leaves and drops below 2, countdown cancels. |
| `battle`   | Game is running. GameEngine ticks 10×/sec. |
| `finished` | All players dead or game over. Room can be cleaned up. |

---

## 6. Game Engine (Pure Logic)

The `GameEngine` has **no I/O**. It only:
- Mutates state (player positions, HP, enemies)
- Calls `onEvent(type, payload)` to notify the Room

The Room listens to these events and broadcasts them to all connected clients via Socket.IO.

### Game Loop (every 100ms = 10 ticks/sec)

1. **Move enemies** – Each enemy moves toward the nearest living player
2. **Enemy attacks** – Enemies in range deal damage to players
3. **Check wave cleared** – If no enemies left → intermission → next wave

### Player Actions (handled when client sends messages)

- `c2s:player_move` → Update position, clamp to map
- `c2s:player_attack` → Hit nearest enemy (or specified target) if in range
- `c2s:player_use_skill` → AoE damage around a point

### Wave System

- Wave 1: 5 enemies
- Each wave: `base × (multiplier ^ (wave-1))` enemies
- Enemies spawn on map edges
- 5-second break between waves

---

## 7. Message Types (Client ↔ Server)

### Client → Server (C2S)

| Event              | Payload                    | Description        |
|--------------------|----------------------------|--------------------|
| `c2s:join_room`    | roomId?, playerName        | Join or create room|
| `c2s:reconnect`    | roomId, token              | Reconnect after DC |
| `c2s:player_move`  | x, y, direction            | Move character     |
| `c2s:player_attack`| targetId?                  | Attack enemy       |
| `c2s:player_use_skill` | skillId, x, y          | AoE skill          |
| `c2s:ping`         | —                          | Latency probe      |

### Server → Client (S2C)

| Event              | When                       |
|--------------------|----------------------------|
| `s2c:room_joined`  | After successful join       |
| `s2c:countdown`    | Countdown tick (10→0)       |
| `s2c:game_start`   | Battle begins               |
| `s2c:wave_start`   | New wave of enemies        |
| `s2c:player_moved` | Player position update      |
| `s2c:player_hit`   | Player took damage         |
| `s2c:player_died`  | Player HP = 0              |
| `s2c:enemy_hit`    | Enemy took damage          |
| `s2c:enemy_died`   | Enemy killed               |
| `s2c:wave_clear`   | All enemies dead           |
| `s2c:game_over`    | Game ended                 |

---

## 8. How the Test Bots Work

`tests/client-sim.js` spawns 4 bots:

1. **POST /join** – Each bot asks the Gateway for a room
2. **Connect** – Opens Socket.IO connection to the Room Server
3. **Join room** – Emits `c2s:join_room` with roomId
4. **Listen** – Handles `s2c:game_start`, `s2c:wave_start`, etc.
5. **Act** – Every 300ms: random move; every 600ms: attack random enemy

Bots 3 and 4 get `GAME_IN_PROGRESS` because they join **after** the countdown starts. The first 2 bots trigger the countdown; by the time 3 and 4 connect, the game is already in countdown/battle.

---

## 9. File Responsibilities

| File                    | Responsibility |
|-------------------------|----------------|
| `src/index.js`          | Dev mode: runs Gateway + Room Server in one process |
| `src/gateway/index.js`  | HTTP API: /join, /health; load-balances to Room Servers |
| `src/room-server/index.js` | Socket.IO server; room registry; routes events to Room |
| `src/room-server/Room.js`  | Room lifecycle: join, countdown, battle, reconnect |
| `src/shared/GameEngine.js` | Game logic: enemies, combat, waves, XP |
| `src/shared/constants.js`  | Config + C2S/S2C message type strings |
| `tests/client-sim.js`   | 4 bots that play a full game |
| `tests/load-test.js`    | 100 bots for stress testing |

---

## 10. Key Design Choices

| Choice                  | Reason |
|-------------------------|--------|
| Gateway not in data path | After /join, clients talk directly to Room Server → lower latency |
| Server-authoritative    | All combat validated on server → prevents cheating |
| 10 ticks/sec            | Good balance for top-down shooter; low CPU |
| 30s reconnect grace     | Players can briefly disconnect (e.g. mobile) and rejoin |
| 50 players/room         | Keeps gameplay coherent; limits network load |

---

## 11. Running & Testing

```bash
# Terminal 1: Start server
npm start

# Terminal 2: Run 4-bot test
npm test

# Or: 100-bot load test
npm run test:load
```

The console output is the only "visual" you get from this backend. For a real game UI, you’d build a separate client that connects to this server.
