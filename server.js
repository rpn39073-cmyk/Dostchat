const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const MAX_MESSAGES_PER_ROOM = 500;
const MAX_TEXT_LENGTH = 4000;
const MAX_MEDIA_LENGTH = 4 * 1024 * 1024; // ~4MB base64 data URL string
const MAX_NAME_LENGTH = 28;
const ALLOWED_ROOM_CODE = /^[A-Z0-9_-]{3,24}$/;
const ALLOWED_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const ALLOWED_AUDIO_RE = /^data:audio\/(webm|ogg|mp4|mpeg|wav|x-m4a)(?:;[a-zA-Z0-9=+.-]+)*;base64,[A-Za-z0-9+/=]+$/;

const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get('/api/network-info', (_req, res) => {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push({ name, url: `http://${net.address}:${PORT}` });
      }
    }
  }
  res.json({ port: PORT, addresses });
});

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 5 * 1024 * 1024,
  pingInterval: 25000,
  pingTimeout: 20000,
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

// ---------------- Persistent Store ----------------
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

let roomsStore = {};
try {
  if (fs.existsSync(STORE_PATH)) {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      roomsStore = parsed;
    }
  }
} catch (err) {
  console.error('Could not load store.json, starting fresh:', err.message);
  roomsStore = {};
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmpPath = `${STORE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(roomsStore), 'utf8');
      fs.renameSync(tmpPath, STORE_PATH);
    } catch (err) {
      console.error('Failed to persist store:', err.message);
    }
  }, 400);
}

// Track live sockets per room: roomCode -> Map<clientId, Set<socketId>>
const livePresence = new Map();

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

function verifyPassword(password, stored) {
  if (!stored || !stored.salt || !stored.hash) return true;
  const candidate = hashPassword(password, stored.salt);
  const a = Buffer.from(candidate, 'hex');
  const b = Buffer.from(stored.hash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getOrCreateRoom(roomCode, password) {
  if (!roomsStore[roomCode]) {
    const room = {
      code: roomCode,
      createdAt: Date.now(),
      password: null,
      messages: [],
      membersMeta: {}
    };
    if (password) {
      const salt = crypto.randomBytes(16).toString('hex');
      room.password = { salt, hash: hashPassword(password, salt) };
    }
    roomsStore[roomCode] = room;
    scheduleSave();
  }
  return roomsStore[roomCode];
}

function getOnlineSet(roomCode) {
  if (!livePresence.has(roomCode)) {
    livePresence.set(roomCode, new Map());
  }
  return livePresence.get(roomCode);
}

function getPresenceList(roomCode) {
  const room = roomsStore[roomCode];
  if (!room) return [];
  const onlineMap = getOnlineSet(roomCode);
  return Object.entries(room.membersMeta)
    .map(([clientId, meta]) => {
      const sockets = onlineMap.get(clientId);
      const online = Boolean(sockets && sockets.size > 0);
      return {
        clientId,
        name: meta.name,
        avatar: meta.avatar,
        color: meta.color,
        online,
        lastSeen: meta.lastSeen || null
      };
    })
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return (b.lastSeen || 0) - (a.lastSeen || 0);
    });
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function sanitizeRoomCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function sanitizeColor(raw) {
  if (typeof raw !== 'string') return '#7c3aed';
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#7c3aed';
}

function sanitizeAvatar(raw) {
  if (typeof raw !== 'string') return '😊';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 8) return '😊';
  return trimmed;
}

function addSystemMessage(roomCode, text) {
  const room = roomsStore[roomCode];
  if (!room) return null;
  const msg = {
    id: crypto.randomUUID(),
    type: 'system',
    text,
    createdAt: Date.now()
  };
  room.messages.push(msg);
  if (room.messages.length > MAX_MESSAGES_PER_ROOM) {
    room.messages = room.messages.slice(-MAX_MESSAGES_PER_ROOM);
  }
  scheduleSave();
  io.to(roomCode).emit('new_message', msg);
  return msg;
}

// Simple per-socket rate limiter
function isRateLimited(socket) {
  const now = Date.now();
  if (!socket.data.rateWindow) {
    socket.data.rateWindow = [];
  }
  socket.data.rateWindow = socket.data.rateWindow.filter((ts) => now - ts < 3000);
  if (socket.data.rateWindow.length >= 15) {
    return true;
  }
  socket.data.rateWindow.push(now);
  return false;
}

function leaveCurrentRoom(socket, { silent = false } = {}) {
  const { roomCode, clientId } = socket.data;
  if (!roomCode || !clientId) return;

  socket.leave(roomCode);
  const onlineMap = getOnlineSet(roomCode);
  const sockets = onlineMap.get(clientId);
  if (sockets) {
    sockets.delete(socket.id);
    if (sockets.size === 0) {
      onlineMap.delete(clientId);
      const room = roomsStore[roomCode];
      if (room && room.membersMeta[clientId]) {
        room.membersMeta[clientId].lastSeen = Date.now();
        scheduleSave();
      }
      if (!silent) {
        io.to(roomCode).emit('typing_update', { clientId, isTyping: false });
      }
      io.to(roomCode).emit('presence_update', {
        members: getPresenceList(roomCode)
      });
    }
  }
  socket.data.roomCode = null;
}

// ---------------- Socket.IO Handlers ----------------
io.on('connection', (socket) => {
  socket.on('join_room', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      const roomCode = sanitizeRoomCode(payload?.roomCode);
      const name = sanitizeText(payload?.name, MAX_NAME_LENGTH);
      const clientId = typeof payload?.clientId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(payload.clientId)
        ? payload.clientId
        : crypto.randomUUID();
      const avatar = sanitizeAvatar(payload?.avatar);
      const color = sanitizeColor(payload?.color);
      const password = typeof payload?.password === 'string' ? payload.password.trim().slice(0, 64) : '';

      if (!ALLOWED_ROOM_CODE.test(roomCode)) {
        return reply({ ok: false, error: 'Room code 3–24 letters/numbers ka hona chahiye.' });
      }
      if (!name || name.length < 2) {
        return reply({ ok: false, error: 'Apna naam kam se kam 2 letters ka likho.' });
      }

      const existingRoom = roomsStore[roomCode];
      if (existingRoom && existingRoom.password) {
        if (!password) {
          return reply({ ok: false, error: 'Ye room password protected hai. Password daalo.', needsPassword: true });
        }
        if (!verifyPassword(password, existingRoom.password)) {
          return reply({ ok: false, error: 'Galat password! Sahi password try karo.', needsPassword: true });
        }
      }

      // If switching rooms, clean up previous one first
      if (socket.data.roomCode && socket.data.roomCode !== roomCode) {
        leaveCurrentRoom(socket);
      }

      const room = getOrCreateRoom(roomCode, password);
      const wasMemberBefore = Boolean(room.membersMeta[clientId]);

      room.membersMeta[clientId] = {
        name,
        avatar,
        color,
        lastSeen: Date.now()
      };

      socket.data.roomCode = roomCode;
      socket.data.clientId = clientId;
      socket.data.name = name;
      socket.data.avatar = avatar;
      socket.data.color = color;

      socket.join(roomCode);
      const onlineMap = getOnlineSet(roomCode);
      if (!onlineMap.has(clientId)) {
        onlineMap.set(clientId, new Set());
      }
      onlineMap.get(clientId).add(socket.id);

      // Mark previously undelivered messages from others as delivered now
      const deliveredIds = [];
      for (const msg of room.messages) {
        if (msg.type === 'system' || msg.deleted || msg.clientId === clientId) continue;
        if (!Array.isArray(msg.deliveredTo)) msg.deliveredTo = [msg.clientId];
        if (!msg.deliveredTo.includes(clientId)) {
          msg.deliveredTo.push(clientId);
          deliveredIds.push(msg.id);
        }
      }
      if (deliveredIds.length > 0) {
        scheduleSave();
        io.to(roomCode).emit('messages_delivered', { clientId, messageIds: deliveredIds });
      }

      scheduleSave();

      if (!wasMemberBefore) {
        addSystemMessage(roomCode, `${avatar} ${name} joined the chat`);
      }

      const members = getPresenceList(roomCode);
      io.to(roomCode).emit('presence_update', { members });

      reply({
        ok: true,
        roomCode,
        clientId,
        hasPassword: Boolean(room.password),
        messages: room.messages.slice(-250),
        members
      });
    } catch (err) {
      console.error('join_room error:', err);
      reply({ ok: false, error: 'Room join nahi ho paaya. Dobara try karo.' });
    }
  });

  socket.on('send_message', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const { roomCode, clientId, name, avatar, color } = socket.data;
    if (!roomCode || !clientId || !roomsStore[roomCode]) {
      return reply({ ok: false, error: 'Pehle room join karo.' });
    }
    if (isRateLimited(socket)) {
      return reply({ ok: false, error: 'Thoda dheere bhejo! 😊' });
    }

    const room = roomsStore[roomCode];
    const type = ['text', 'image', 'audio'].includes(payload?.type) ? payload.type : 'text';
    const text = sanitizeText(payload?.text, MAX_TEXT_LENGTH);

    let image = null;
    let audio = null;
    let audioDuration = null;

    if (type === 'image') {
      if (typeof payload?.image !== 'string' || payload.image.length > MAX_MEDIA_LENGTH || !ALLOWED_IMAGE_RE.test(payload.image)) {
        return reply({ ok: false, error: 'Photo valid nahi hai ya bahut badi hai.' });
      }
      image = payload.image;
    } else if (type === 'audio') {
      if (typeof payload?.audio !== 'string' || payload.audio.length > MAX_MEDIA_LENGTH || !ALLOWED_AUDIO_RE.test(payload.audio)) {
        return reply({ ok: false, error: 'Voice message valid nahi hai ya bahut bada hai.' });
      }
      audio = payload.audio;
      const dur = Number(payload?.audioDuration);
      audioDuration = Number.isFinite(dur) && dur >= 0 && dur <= 300 ? Math.round(dur) : 0;
    } else if (!text) {
      return reply({ ok: false, error: 'Khali message nahi bhej sakte.' });
    }

    // Validate replyTo snapshot against room history
    let replyTo = null;
    if (payload?.replyTo && typeof payload.replyTo === 'string') {
      const target = room.messages.find((m) => m.id === payload.replyTo && !m.deleted && m.type !== 'system');
      if (target) {
        replyTo = {
          id: target.id,
          senderName: target.senderName,
          type: target.type,
          preview: target.type === 'text'
            ? target.text.slice(0, 120)
            : target.type === 'image'
              ? '📷 Photo'
              : '🎤 Voice message'
        };
      }
    }

    // Mark delivered immediately to currently online members in this room
    const onlineMap = getOnlineSet(roomCode);
    const deliveredTo = Array.from(onlineMap.keys());
    if (!deliveredTo.includes(clientId)) deliveredTo.push(clientId);

    const message = {
      id: crypto.randomUUID(),
      type,
      clientId,
      senderName: name,
      senderAvatar: avatar,
      senderColor: color,
      text: type === 'text' ? text : text || '',
      image,
      audio,
      audioDuration,
      replyTo,
      reactions: {},
      deliveredTo,
      seenBy: [clientId],
      edited: false,
      deleted: false,
      createdAt: Date.now()
    };

    room.messages.push(message);
    if (room.messages.length > MAX_MESSAGES_PER_ROOM) {
      room.messages = room.messages.slice(-MAX_MESSAGES_PER_ROOM);
    }
    if (room.membersMeta[clientId]) {
      room.membersMeta[clientId].lastSeen = Date.now();
    }
    scheduleSave();

    io.to(roomCode).emit('new_message', message);
    reply({ ok: true, tempId: payload?.tempId || null, message });
  });

  socket.on('mark_seen', (payload) => {
    const { roomCode, clientId } = socket.data;
    if (!roomCode || !clientId || !roomsStore[roomCode]) return;
    const ids = Array.isArray(payload?.messageIds) ? payload.messageIds.slice(0, 250) : [];
    if (ids.length === 0) return;

    const idSet = new Set(ids);
    const room = roomsStore[roomCode];
    const updatedIds = [];

    for (const msg of room.messages) {
      if (!idSet.has(msg.id) || msg.type === 'system' || msg.clientId === clientId) continue;
      if (!Array.isArray(msg.seenBy)) msg.seenBy = [msg.clientId];
      if (!Array.isArray(msg.deliveredTo)) msg.deliveredTo = [msg.clientId];
      let changed = false;
      if (!msg.deliveredTo.includes(clientId)) {
        msg.deliveredTo.push(clientId);
        changed = true;
      }
      if (!msg.seenBy.includes(clientId)) {
        msg.seenBy.push(clientId);
        changed = true;
      }
      if (changed) updatedIds.push(msg.id);
    }

    if (updatedIds.length > 0) {
      scheduleSave();
      io.to(roomCode).emit('messages_seen', { clientId, messageIds: updatedIds });
    }
  });

  socket.on('typing', (payload) => {
    const { roomCode, clientId, name } = socket.data;
    if (!roomCode || !clientId) return;
    socket.to(roomCode).emit('typing_update', {
      clientId,
      name,
      isTyping: Boolean(payload?.isTyping)
    });
  });

  socket.on('toggle_reaction', (payload) => {
    const { roomCode, clientId } = socket.data;
    if (!roomCode || !clientId || !roomsStore[roomCode]) return;
    const messageId = typeof payload?.messageId === 'string' ? payload.messageId : '';
    const emoji = typeof payload?.emoji === 'string' ? payload.emoji.trim().slice(0, 8) : '';
    if (!messageId || !emoji) return;

    const room = roomsStore[roomCode];
    const msg = room.messages.find((m) => m.id === messageId && !m.deleted && m.type !== 'system');
    if (!msg) return;

    if (!msg.reactions || typeof msg.reactions !== 'object') msg.reactions = {};
    const list = Array.isArray(msg.reactions[emoji]) ? msg.reactions[emoji] : [];
    const idx = list.indexOf(clientId);
    if (idx >= 0) {
      list.splice(idx, 1);
      if (list.length === 0) delete msg.reactions[emoji];
      else msg.reactions[emoji] = list;
    } else {
      list.push(clientId);
      msg.reactions[emoji] = list;
    }

    scheduleSave();
    io.to(roomCode).emit('reaction_update', { messageId: msg.id, reactions: msg.reactions });
  });

  socket.on('edit_message', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const { roomCode, clientId } = socket.data;
    if (!roomCode || !clientId || !roomsStore[roomCode]) return reply({ ok: false });

    const messageId = typeof payload?.messageId === 'string' ? payload.messageId : '';
    const newText = sanitizeText(payload?.text, MAX_TEXT_LENGTH);
    if (!messageId || !newText) return reply({ ok: false, error: 'Khali message nahi ho sakta.' });

    const room = roomsStore[roomCode];
    const msg = room.messages.find((m) => m.id === messageId);
    if (!msg || msg.deleted || msg.type !== 'text' || msg.clientId !== clientId) {
      return reply({ ok: false, error: 'Ye message edit nahi ho sakta.' });
    }

    msg.text = newText;
    msg.edited = true;
    msg.editedAt = Date.now();
    scheduleSave();

    io.to(roomCode).emit('message_edited', {
      messageId: msg.id,
      text: msg.text,
      editedAt: msg.editedAt
    });
    reply({ ok: true });
  });

  socket.on('delete_message', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const { roomCode, clientId } = socket.data;
    if (!roomCode || !clientId || !roomsStore[roomCode]) return reply({ ok: false });

    const messageId = typeof payload?.messageId === 'string' ? payload.messageId : '';
    const room = roomsStore[roomCode];
    const msg = room.messages.find((m) => m.id === messageId);
    if (!msg || msg.deleted || msg.clientId !== clientId) {
      return reply({ ok: false });
    }

    msg.deleted = true;
    msg.text = '';
    msg.image = null;
    msg.audio = null;
    msg.reactions = {};
    scheduleSave();

    io.to(roomCode).emit('message_deleted', { messageId: msg.id });
    reply({ ok: true });
  });

  socket.on('clear_chat', (ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const { roomCode, name } = socket.data;
    if (!roomCode || !roomsStore[roomCode]) return reply({ ok: false });

    const room = roomsStore[roomCode];
    room.messages = [];
    scheduleSave();

    io.to(roomCode).emit('chat_cleared');
    addSystemMessage(roomCode, `${name} cleared the chat`);
    reply({ ok: true });
  });

  socket.on('update_profile', (payload) => {
    const { roomCode, clientId } = socket.data;
    if (!roomCode || !clientId || !roomsStore[roomCode]) return;
    const name = sanitizeText(payload?.name, MAX_NAME_LENGTH);
    const avatar = sanitizeAvatar(payload?.avatar);
    const color = sanitizeColor(payload?.color);
    if (!name || name.length < 2) return;

    socket.data.name = name;
    socket.data.avatar = avatar;
    socket.data.color = color;

    const room = roomsStore[roomCode];
    if (room.membersMeta[clientId]) {
      room.membersMeta[clientId].name = name;
      room.membersMeta[clientId].avatar = avatar;
      room.membersMeta[clientId].color = color;
      scheduleSave();
    }
    io.to(roomCode).emit('presence_update', { members: getPresenceList(roomCode) });
  });

  socket.on('leave_room', () => {
    leaveCurrentRoom(socket);
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom(socket);
  });
});

// Fallback SPA route
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Save cleanly on shutdown
function gracefulShutdown() {
  if (saveTimer) clearTimeout(saveTimer);
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(roomsStore), 'utf8');
  } catch (_) {}
  process.exit(0);
}
process.on('SIGINT', gracefulShutdown);
process.on('SIGTERM', gracefulShutdown);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 DostChat chal raha hai!`);
  console.log(`   Local:   http://localhost:${PORT}`);
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`   Wi-Fi:   http://${net.address}:${PORT}  (${name})`);
      }
    }
  }
  console.log('');
});
