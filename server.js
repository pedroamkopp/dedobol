import express from 'express';
import http from 'node:http';
import { Server } from 'socket.io';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true },
  maxHttpBufferSize: 1e5
});

const PORT = Number(process.env.PORT) || 3000;
const rooms = new Map(); // code -> { players: [socketId], host: socketId, config, peers: Map<peerId, socketId> }

function getLanIPv4() {
  const candidates = Object.entries(os.networkInterfaces()).flatMap(([name, addresses]) =>
    (addresses || [])
      .filter((entry) => !entry.internal && (entry.family === 'IPv4' || entry.family === 4))
      .map((entry) => ({ name: name.toLowerCase(), address: entry.address }))
  );
  const isTailscale = (entry) => /^(tailscale|ts)/.test(entry.name) || entry.address.startsWith('100.');
  const priority = (entry) => {
    if (/^(docker|br-|veth|virbr|tun|tap|zt)/.test(entry.name)) return 4;
    if (isTailscale(entry)) return 0; // prefer Tailscale for cross-network sharing
    if (/^(wl|wlan|wifi)/.test(entry.name)) return 1;
    if (/^(en|eth)/.test(entry.name)) return 2;
    return 3;
  };
  candidates.sort((a, b) => priority(a) - priority(b));
  return candidates[0]?.address || null;
}

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
app.get('/api/network-address', (_req, res) => {
  const ip = getLanIPv4();
  if (!ip) return res.status(503).json({ error: 'Nenhum endereço IPv4 de rede local foi encontrado.' });
  res.json({ ip, port: PORT });
});

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[crypto.randomInt(chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function ensureRoom(code) {
  if (!rooms.has(code)) {
    rooms.set(code, { players: [], host: null, config: null, peers: new Map() });
  }
  return rooms.get(code);
}

function cleanup(socket) {
  for (const [code, room] of rooms) {
    const i = room.players.indexOf(socket.id);
    if (i !== -1) room.players.splice(i, 1);
    for (const [peerId, sid] of room.peers) {
      if (sid === socket.id) room.peers.delete(peerId);
    }
    if (room.host === socket.id) room.host = room.players[0] || null;
    io.to(code).emit('room-state', publicRoom(code, room));
    if (room.players.length === 0) rooms.delete(code);
  }
}

function publicRoom(code, room) {
  return {
    code,
    count: room.players.length,
    host: room.host,
    config: room.config,
    hostSocket: room.host
  };
}

io.on('connection', (socket) => {
  socket.on('create-room', (payload = {}, reply) => {
    const code = makeCode();
    const room = ensureRoom(code);
    room.config = payload.config || null;
    room.players.push(socket.id);
    room.host = socket.id;
    socket.join(code);
    const state = publicRoom(code, room);
    if (typeof reply === 'function') reply({ ok: true, state: { ...state, youAreHost: true } });
    else socket.emit('room-state', state);
  });

  socket.on('join-room', ({ code } = {}, reply) => {
    const normalized = String(code || '').trim().toUpperCase();
    const room = rooms.get(normalized);
    if (!room) {
      if (typeof reply === 'function') reply({ ok: false, error: 'Sala não encontrada.' });
      return;
    }
    if (room.players.length >= 2) {
      if (typeof reply === 'function') reply({ ok: false, error: 'A sala já está cheia.' });
      return;
    }
    room.players.push(socket.id);
    if (!room.host) room.host = socket.id;
    socket.join(normalized);
    io.to(normalized).emit('room-state', {
      ...publicRoom(normalized, room),
      youAreHost: null
    });
    if (typeof reply === 'function') {
      reply({ ok: true, state: { ...publicRoom(normalized, room), youAreHost: room.host === socket.id } });
    }
  });

  // PeerJS-style registration is not used; we keep an explicit map anyway.
  socket.on('signal-register', ({ code, peerId } = {}, reply) => {
    const room = rooms.get(String(code || '').toUpperCase());
    if (!room || !peerId) {
      if (typeof reply === 'function') reply({ ok: false });
      return;
    }
    room.peers.set(peerId, socket.id);
    if (typeof reply === 'function') reply({ ok: true });
  });

  socket.on('room-state-request', ({ code } = {}) => {
    const normalized = String(code || '').toUpperCase();
    const room = rooms.get(normalized);
    if (room) io.to(normalized).emit('room-state', publicRoom(normalized, room));
  });

  // Sinalização WebRTC: apenas retransmissão; os dados do jogo NÃO passam por aqui.
  socket.on('signal', ({ to, data } = {}, reply) => {
    const room = to ? rooms.get(String(to).toUpperCase()) : null;
    let targetSocket = null;
    if (room) {
      // 'to' é o código da sala: entrega ao outro participante.
      targetSocket = room.players.find((sid) => sid !== socket.id) || null;
    } else if (to) {
      targetSocket = to; // id de socket explícito
    }
    if (!targetSocket || !data) {
      if (typeof reply === 'function') reply({ ok: false });
      return;
    }
    io.to(targetSocket).emit('signal', { from: socket.id, data });
    if (typeof reply === 'function') reply({ ok: true });
  });

  // Fallback: mensagens curtas caso o WebRTC não conecte (NAT restritivo).
  socket.on('relay', ({ code, type, payload }) => {
    if (!code || !rooms.has(String(code).toUpperCase())) return;
    socket.to(String(code).toUpperCase()).emit('relay', { type, payload, from: socket.id });
  });

  socket.on('disconnect', () => cleanup(socket));
});

server.listen(PORT, () => {
  console.log(`Dedobol rodando em http://localhost:${PORT}`);
  console.log('Compartilhe o link da sala na mesma rede Wi-Fi.');
});
