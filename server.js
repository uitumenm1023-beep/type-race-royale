// Type Race Royale — zero-dependency multiplayer typing race server.
// Run:  node server.js   then open http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 30;
const COUNTDOWN_MS = 3000;
const RESULTS_MS = 5000;

const WORDS = {
  easy: ['house', 'water', 'happy', 'music', 'green', 'chair', 'table', 'bread', 'smile', 'phone', 'money', 'river', 'party', 'world', 'light', 'heart', 'beach', 'pizza', 'train', 'plant', 'horse', 'candy', 'dance', 'cloud', 'grass', 'sweet', 'night', 'storm', 'paper', 'shirt'],
  medium: ['friend', 'school', 'family', 'summer', 'flower', 'garden', 'orange', 'yellow', 'window', 'winter', 'doctor', 'animal', 'pencil', 'rabbit', 'monkey', 'bottle', 'jacket', 'button', 'basket', 'circle', 'forest', 'island', 'market', 'silver', 'candle', 'travel', 'planet', 'rocket', 'cookie', 'banana'],
  hard: ['kitchen', 'teacher', 'morning', 'weather', 'chicken', 'picture', 'holiday', 'brother', 'country', 'library', 'airport', 'dolphin', 'blanket', 'concert', 'diamond', 'example', 'freedom', 'balloon', 'football', 'birthday', 'computer', 'mountain', 'elephant', 'sunshine', 'business', 'hospital', 'question', 'sandwich', 'treasure', 'umbrella'],
};

const rooms = new Map(); // code -> room

function newId() { return crypto.randomBytes(8).toString('hex'); }

function getRoom(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (!code) return null;
  if (!rooms.has(code)) {
    rooms.set(code, {
      code,
      players: new Map(),
      hostId: null,
      phase: 'lobby', // lobby | countdown | typing | results | finished
      round: 0,
      word: null,
      roundStart: 0,
      phaseEnds: 0,
      submissions: new Map(), // id -> ms
      lastResults: null,
      winnerId: null,
      settings: { precision: 100, timeLimit: 15 }, // tie precision in ms, time limit seconds
      timers: [],
      usedWords: new Set(),
    });
  }
  return rooms.get(code);
}

function clearTimers(room) { room.timers.forEach(clearTimeout); room.timers = []; }
function later(room, ms, fn) { room.timers.push(setTimeout(fn, ms)); }

function publicState(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    round: room.round,
    word: room.phase === 'typing' || room.phase === 'results' || room.phase === 'finished' ? room.word : null,
    phaseEnds: room.phaseEnds,
    serverNow: Date.now(),
    settings: room.settings,
    lastResults: room.lastResults,
    winnerId: room.winnerId,
    maxPlayers: MAX_PLAYERS,
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, alive: p.alive, connected: p.connected, wins: p.wins,
      finished: room.submissions.has(p.id),
    })),
  };
}

function send(p, event, data) {
  if (p.res) p.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
function broadcast(room) {
  const st = publicState(room);
  for (const p of room.players.values()) send(p, 'state', st);
}

function pickWord(room) {
  const tier = room.round <= 1 ? 'easy' : room.round === 2 ? 'medium' : 'hard';
  let pool = WORDS[tier].filter(w => !room.usedWords.has(w));
  if (!pool.length) { room.usedWords.clear(); pool = WORDS[tier]; }
  const w = pool[Math.floor(Math.random() * pool.length)];
  room.usedWords.add(w);
  return w;
}

function alivePlayers(room) { return [...room.players.values()].filter(p => p.alive); }

function startGame(room) {
  clearTimers(room);
  const present = [...room.players.values()].filter(p => p.connected);
  if (!present.length) return;
  for (const p of room.players.values()) p.alive = p.connected;
  room.round = 0;
  room.winnerId = null;
  room.lastResults = null;
  room.usedWords.clear();
  startRound(room, true);
}

function startRound(room, advance) {
  clearTimers(room);
  if (advance) room.round++;
  room.phase = 'countdown';
  room.word = null;
  room.submissions = new Map();
  room.phaseEnds = Date.now() + COUNTDOWN_MS;
  broadcast(room);
  later(room, COUNTDOWN_MS, () => {
    room.phase = 'typing';
    room.word = pickWord(room);
    room.roundStart = Date.now();
    room.phaseEnds = room.roundStart + room.settings.timeLimit * 1000;
    broadcast(room);
    later(room, room.settings.timeLimit * 1000 + 600, () => endRound(room));
  });
}

function maybeEndEarly(room) {
  if (room.phase !== 'typing') return;
  const waiting = alivePlayers(room).filter(p => p.connected && !room.submissions.has(p.id));
  if (!waiting.length) { clearTimers(room); later(room, 400, () => endRound(room)); }
}

function endRound(room) {
  if (room.phase !== 'typing') return;
  clearTimers(room);
  const prec = room.settings.precision;
  const alive = alivePlayers(room);
  const rows = alive.map(p => {
    const ms = room.submissions.get(p.id);
    return { id: p.id, name: p.name, ms: ms ?? null, bucket: ms == null ? null : Math.floor(ms / prec) };
  }).sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity));

  const finishers = rows.filter(r => r.ms != null);
  let outcome;
  if (!finishers.length) {
    outcome = 'nobody';
    rows.forEach(r => (r.status = 'retry'));
  } else {
    const best = Math.min(...finishers.map(r => r.bucket));
    const top = finishers.filter(r => r.bucket === best);
    const topIds = new Set(top.map(r => r.id));
    rows.forEach(r => (r.status = topIds.has(r.id) ? (top.length === 1 ? 'winner' : 'tied') : 'eliminated'));
    for (const p of alive) if (!topIds.has(p.id)) p.alive = false;
    if (top.length === 1) {
      outcome = 'winner';
      const w = room.players.get(top[0].id);
      if (w) w.wins++;
      room.winnerId = top[0].id;
    } else {
      outcome = 'tie';
    }
  }
  room.lastResults = { round: room.round, word: room.word, outcome, precision: prec, rows };

  if (outcome === 'winner') {
    room.phase = 'finished';
    room.phaseEnds = 0;
    broadcast(room);
    return;
  }
  room.phase = 'results';
  room.phaseEnds = Date.now() + RESULTS_MS;
  broadcast(room);
  later(room, RESULTS_MS, () => {
    // If every tied/remaining player left, fall back to lobby.
    if (!alivePlayers(room).some(p => p.connected)) { room.phase = 'lobby'; broadcast(room); return; }
    startRound(room, outcome === 'tie');
  });
}

function ensureHost(room) {
  // Keep the host through short disconnects (phone app switch, refresh); hand it over only once they're dropped.
  if (room.players.has(room.hostId)) return;
  const next = [...room.players.values()].find(p => p.connected);
  room.hostId = next ? next.id : null;
}

function removePlayer(room, id) {
  room.players.delete(id);
  room.submissions.delete(id);
  ensureHost(room);
  if (!room.players.size) { clearTimers(room); rooms.delete(room.code); return; }
  maybeEndEarly(room);
  broadcast(room);
}

// ---------- HTTP ----------
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise(resolve => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 1e4) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
}

function handleAction(body) {
  const room = rooms.get(String(body.room || '').toUpperCase());
  const { type } = body;

  if (type === 'join') {
    const name = String(body.name || '').trim().slice(0, 16);
    if (!name) return [400, { error: 'Enter a name.' }];
    const r = getRoom(body.room);
    if (!r) return [400, { error: 'Enter a room code.' }];
    const active = [...r.players.values()];
    if (active.length >= MAX_PLAYERS) return [400, { error: `Room is full (${MAX_PLAYERS} players max).` }];
    if (active.some(p => p.name.toLowerCase() === name.toLowerCase())) return [400, { error: 'That name is taken in this room.' }];
    const id = newId();
    // Late joiners watch the current game and play from the next one.
    r.players.set(id, { id, name, alive: false, connected: false, wins: 0, res: null, dropTimer: null });
    if (!r.hostId) r.hostId = id;
    return [200, { id, room: r.code }];
  }

  if (!room) return [404, { error: 'Room not found.' }];
  const p = room.players.get(body.id);
  if (!p) return [404, { error: 'You are not in this room.' }];

  if (type === 'start') {
    if (room.hostId !== p.id) return [403, { error: 'Only the host can start.' }];
    if (!['lobby', 'finished'].includes(room.phase)) return [400, { error: 'Game already running.' }];
    startGame(room);
    return [200, { ok: true }];
  }
  if (type === 'lobby') {
    if (room.hostId !== p.id) return [403, { error: 'Only the host can do that.' }];
    clearTimers(room);
    room.phase = 'lobby';
    room.lastResults = null;
    room.winnerId = null;
    room.submissions = new Map();
    for (const q of room.players.values()) q.alive = false;
    broadcast(room);
    return [200, { ok: true }];
  }
  if (type === 'settings') {
    if (room.hostId !== p.id) return [403, { error: 'Only the host can change settings.' }];
    if ([10, 100, 500].includes(body.precision)) room.settings.precision = body.precision;
    if ([10, 15, 20, 30].includes(body.timeLimit)) room.settings.timeLimit = body.timeLimit;
    broadcast(room);
    return [200, { ok: true }];
  }
  if (type === 'submit') {
    if (room.phase !== 'typing') return [400, { error: 'Not typing time.' }];
    if (!p.alive) return [400, { error: 'You are spectating.' }];
    if (room.submissions.has(p.id)) return [400, { error: 'Already submitted.' }];
    if (String(body.typed) !== room.word) return [400, { error: 'Wrong word.' }];
    const serverElapsed = Date.now() - room.roundStart;
    let ms = Math.round(Number(body.ms));
    if (!Number.isFinite(ms)) ms = serverElapsed;
    // Client-measured time (fair regardless of ping), sanity-clamped by the server's view.
    const minHuman = 120 + room.word.length * 25;
    ms = Math.max(minHuman, Math.min(ms, serverElapsed + 250));
    if (serverElapsed > room.settings.timeLimit * 1000 + 500) return [400, { error: 'Too late.' }];
    room.submissions.set(p.id, ms);
    broadcast(room);
    maybeEndEarly(room);
    return [200, { ok: true, ms }];
  }
  if (type === 'leave') {
    removePlayer(room, p.id);
    return [200, { ok: true }];
  }
  return [400, { error: 'Unknown action.' }];
}

function handleEvents(req, res, url) {
  const room = rooms.get(String(url.searchParams.get('room') || '').toUpperCase());
  const p = room && room.players.get(url.searchParams.get('id'));
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // stop hosting proxies from buffering live updates
  });
  if (!p) { res.write(`event: gone\ndata: {}\n\n`); res.end(); return; }
  if (p.res) { try { p.res.end(); } catch {} }
  clearTimeout(p.dropTimer);
  p.res = res;
  p.connected = true;
  ensureHost(room);
  send(p, 'hello', { id: p.id });
  broadcast(room);
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => {
    clearInterval(ping);
    if (p.res !== res) return; // replaced by a newer connection
    p.res = null;
    p.connected = false;
    ensureHost(room);
    maybeEndEarly(room);
    broadcast(room);
    // Give people a moment to reconnect (refresh, flaky wifi) before dropping them.
    p.dropTimer = setTimeout(() => { if (!p.connected && room.players.has(p.id)) removePlayer(room, p.id); }, 20000);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/events') return handleEvents(req, res, url);
  if (url.pathname === '/api' && req.method === 'POST') {
    const [code, obj] = handleAction(await readBody(req));
    return json(res, code, obj);
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
  }
  res.writeHead(404); res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`\n  Type Race Royale is running!\n`);
  console.log(`  On this computer:   http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  Same Wi-Fi/network: http://${a.address}:${PORT}`);
    }
  }
  console.log('');
});
