# Wave Survival — Game Backend

Multiplayer wave-survival shooter backend built with Node.js + Socket.IO.

## Quick Start (2 minutes)

```bash
npm install
npm start        # runs Gateway :8085 + Room Server :3001 in one process
```

Then in a second terminal:
```bash
npm test         # spawns 4 bot clients, plays a full game
```

---

## Running Tests

### Functional Test (recommended first)
```bash
# Terminal 1
npm start

# Terminal 2
npm test
```
You'll see 4 bots join, countdown, start battle, fight waves, take damage, level up.

### Load Test (100 bots)
```bash
# Terminal 1
npm start

# Terminal 2
npm run test:load
```

### Check Gateway Health
```bash
curl http://localhost:8085/health | json_pp
curl http://localhost:8085/servers | json_pp
```

---

## Running Multiple Room Servers (Scale Out)

```bash
# Terminal 1 — Gateway
GATEWAY_PORT=8085 ROOM_SERVERS=http://localhost:3001,http://localhost:3002 node src/gateway/index.js

# Terminal 2 — Room Server 1
ROOM_PORT=3001 SERVER_ID=room1 node src/room-server/index.js

# Terminal 3 — Room Server 2
ROOM_PORT=3002 SERVER_ID=room2 node src/room-server/index.js
```

---

## Docker

```bash
docker-compose up          # gateway + 3 room servers
docker-compose scale room1=3  # add more room servers
```

---

## Project Structure

```
src/
  gateway/
    index.js          HTTP gateway — routes JOIN requests, health polling
  room-server/
    index.js          Socket.IO server — handles all WS connections
    Room.js           Room lifecycle — players, countdown, reconnect
  shared/
    constants.js      All message types + game/room config
    GameEngine.js     Pure game logic — enemy AI, combat, waves, XP
  index.js            Dev convenience — runs both in one process
tests/
  client-sim.js       4-bot functional test
  load-test.js        100-bot stress test
```

---

## Key Design Decisions

| Decision | Rationale |
|---|---|
| **50 players/room** | Gameplay coherence + network budget (see PDF §4) |
| **Direct WS to Room Server** | Gateway NOT in game data path → zero proxy latency |
| **Server-authoritative** | All combat validated server-side → cheat prevention |
| **10 ticks/sec game loop** | Smooth enough for top-down shooter, low CPU cost |
| **30s reconnect grace** | Players can survive brief disconnects / mobile switching |
| **No DB in hot path** | All game state in-process → <1ms state access |

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `GATEWAY_PORT` | 8085 | Gateway HTTP port |
| `ROOM_PORT` | 3001 | Room Server port |
| `SERVER_ID` | room-server-{PORT} | Identifier for this instance |
| `MAX_ROOMS` | 100 | Max rooms per Room Server instance |
| `ROOM_SERVERS` | http://localhost:3001 | Comma-separated Room Server URLs |
