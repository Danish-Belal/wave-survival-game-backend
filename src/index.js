// ============================================================
// index.js  (dev convenience – runs everything in one process)
// For production: run gateway and room servers as separate processes
// ============================================================

process.env.GATEWAY_PORT  = process.env.GATEWAY_PORT  || '8085';
process.env.ROOM_PORT     = process.env.ROOM_PORT     || '3001';
process.env.ROOM_SERVERS  = `http://localhost:${process.env.ROOM_PORT}`;

console.log('=== Wave Survival Game Backend (dev mode) ===');
console.log(`Gateway  → :${process.env.GATEWAY_PORT}`);
console.log(`RoomSvr  → :${process.env.ROOM_PORT}`);
console.log('');

require('./gateway/index');
require('./room-server/index');
