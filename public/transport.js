(() => {
  'use strict';

  const FIREBASE_SDK_VERSION = '10.14.1';
  const MAX_MESSAGES_LOAD = 250;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(s);
    });
  }

  function hasFirebaseConfig() {
    const cfg = window.DOSTCHAT_FIREBASE_CONFIG;
    return Boolean(cfg && typeof cfg.databaseURL === 'string' && cfg.databaseURL.trim().startsWith('http'));
  }

  function isLocalHost() {
    const h = window.location.hostname;
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h.startsWith('192.168.') ||
      h.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
    );
  }

  function mapToKeys(obj) {
    if (!obj || typeof obj !== 'object') return [];
    return Object.keys(obj).filter((k) => obj[k]);
  }

  function normalizeReactions(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [emoji, val] of Object.entries(raw)) {
      if (Array.isArray(val)) {
        if (val.length > 0) out[emoji] = val;
      } else if (val && typeof val === 'object') {
        const list = mapToKeys(val);
        if (list.length > 0) out[emoji] = list;
      }
    }
    return out;
  }

  function normalizeMessage(id, raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.type === 'system') {
      return {
        id,
        type: 'system',
        text: raw.text || '',
        createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now()
      };
    }
    return {
      id,
      type: raw.type || 'text',
      clientId: raw.clientId || '',
      senderName: raw.senderName || 'Friend',
      senderAvatar: raw.senderAvatar || '😊',
      senderColor: raw.senderColor || '#7c3aed',
      text: raw.deleted ? '' : (raw.text || ''),
      image: raw.deleted ? null : (raw.image || null),
      audio: raw.deleted ? null : (raw.audio || null),
      audioDuration: raw.audioDuration || 0,
      replyTo: raw.replyTo || null,
      reactions: raw.deleted ? {} : normalizeReactions(raw.reactions),
      deliveredTo: Array.isArray(raw.deliveredTo) ? raw.deliveredTo : mapToKeys(raw.deliveredTo),
      seenBy: Array.isArray(raw.seenBy) ? raw.seenBy : mapToKeys(raw.seenBy),
      edited: Boolean(raw.edited),
      editedAt: raw.editedAt || null,
      deleted: Boolean(raw.deleted),
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now()
    };
  }

  async function sha256Hex(text) {
    if (!window.crypto?.subtle) {
      throw new Error('Room password HTTPS site par hi supported hai.');
    }
    const buf = new TextEncoder().encode(text);
    const hash = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function randomHex(bytes = 16) {
    const arr = new Uint8Array(bytes);
    crypto.getRandomValues(arr);
    return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function encodeEmojiKey(emoji) {
    // Firebase keys cannot contain . $ # [ ] /
    return Array.from(emoji)
      .map((ch) => ch.codePointAt(0).toString(16))
      .join('_');
  }

  function decodeEmojiKey(key) {
    if (!/^[0-9a-f]+(?:_[0-9a-f]+)*$/i.test(key)) return key;
    try {
      return String.fromCodePoint(...key.split('_').map((h) => parseInt(h, 16)));
    } catch {
      return key;
    }
  }

  function decodeReactions(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [k, val] of Object.entries(raw)) {
      const emoji = decodeEmojiKey(k);
      const list = Array.isArray(val) ? val : mapToKeys(val);
      if (list.length > 0) out[emoji] = list;
    }
    return out;
  }

  // ---------------- Firebase Transport ----------------
  function createFirebaseTransport() {
    const handlers = new Map();
    let db = null;
    let initPromise = null;
    let session = null; // { roomCode, clientId, name, avatar, color }
    let listeners = []; // { ref, event, fn }
    let knownMsgIds = new Set();
    let onlineMembers = new Set();
    let roomClearedAt = 0;

    function emitLocal(event, payload) {
      const list = handlers.get(event) || [];
      for (const fn of list) {
        try { fn(payload); } catch (err) { console.error(`handler ${event} error:`, err); }
      }
    }

    function trackListener(ref, event, fn) {
      ref.on(event, fn);
      listeners.push({ ref, event, fn });
    }

    function clearListeners() {
      for (const l of listeners) {
        try { l.ref.off(l.event, l.fn); } catch {}
      }
      listeners = [];
    }

    async function ensureDb() {
      if (db) return db;
      if (!initPromise) {
        initPromise = (async () => {
          await loadScript(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app-compat.js`);
          await loadScript(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-database-compat.js`);
          if (!window.firebase.apps.length) {
            window.firebase.initializeApp(window.DOSTCHAT_FIREBASE_CONFIG);
          }
          db = window.firebase.database();
          return db;
        })();
      }
      return initPromise;
    }

    function serverTime() {
      return window.firebase.database.ServerValue.TIMESTAMP;
    }

    function buildMembersList(raw) {
      if (!raw || typeof raw !== 'object') return [];
      return Object.entries(raw)
        .map(([clientId, meta]) => ({
          clientId,
          name: meta?.name || 'Friend',
          avatar: meta?.avatar || '😊',
          color: meta?.color || '#7c3aed',
          online: Boolean(meta?.online),
          lastSeen: typeof meta?.lastSeen === 'number' ? meta.lastSeen : null
        }))
        .sort((a, b) => {
          if (a.online !== b.online) return a.online ? -1 : 1;
          return (b.lastSeen || 0) - (a.lastSeen || 0);
        });
    }

    async function detachRoom() {
      clearListeners();
      if (db && session) {
        try {
          await db.ref(`rooms/${session.roomCode}/typing/${session.clientId}`).remove();
          await db.ref(`rooms/${session.roomCode}/members/${session.clientId}`).update({
            online: false,
            lastSeen: serverTime()
          });
        } catch {}
      }
      session = null;
      knownMsgIds.clear();
      onlineMembers.clear();
    }

    async function handleJoinRoom(payload, ack) {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        const database = await ensureDb();
        const roomCode = String(payload?.roomCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
        const name = String(payload?.name || '').trim().slice(0, 28);
        const clientId = String(payload?.clientId || '');
        const avatar = String(payload?.avatar || '😊');
        const color = String(payload?.color || '#7c3aed');
        const password = String(payload?.password || '').trim().slice(0, 64);

        if (!/^[A-Z0-9_-]{3,24}$/.test(roomCode)) {
          return reply({ ok: false, error: 'Room code 3–24 letters/numbers ka hona chahiye.' });
        }
        if (name.length < 2) {
          return reply({ ok: false, error: 'Apna naam kam se kam 2 letters ka likho.' });
        }

        const roomRef = database.ref(`rooms/${roomCode}`);
        const metaRef = roomRef.child('meta');
        const metaSnap = await metaRef.once('value');
        const meta = metaSnap.val();

        // Check / create room password
        let hasPassword = false;
        if (!meta) {
          const newMeta = { createdAt: serverTime(), clearedAt: 0, hasPassword: false };
          if (password) {
            const salt = randomHex(16);
            newMeta.salt = salt;
            newMeta.passwordHash = await sha256Hex(`${salt}:${password}`);
            newMeta.hasPassword = true;
            hasPassword = true;
          }
          await metaRef.set(newMeta);
        } else {
          hasPassword = Boolean(meta.hasPassword && meta.passwordHash && meta.salt);
          if (hasPassword) {
            if (!password) {
              return reply({ ok: false, error: 'Ye room password protected hai. Password daalo.', needsPassword: true });
            }
            const candidate = await sha256Hex(`${meta.salt}:${password}`);
            if (candidate !== meta.passwordHash) {
              return reply({ ok: false, error: 'Galat password! Sahi password try karo.', needsPassword: true });
            }
          }
        }

        // Cleanup old listeners if switching rooms
        if (session) await detachRoom();

        session = { roomCode, clientId, name, avatar, color };
        roomClearedAt = meta?.clearedAt || 0;

        // Check if member existed before
        const memberRef = roomRef.child(`members/${clientId}`);
        const memberSnap = await memberRef.once('value');
        const wasMember = memberSnap.exists();

        // Load initial messages & members
        const messagesRef = roomRef.child('messages');
        const [msgsSnap, membersSnap] = await Promise.all([
          messagesRef.limitToLast(MAX_MESSAGES_LOAD).once('value'),
          roomRef.child('members').once('value')
        ]);

        const messages = [];
        knownMsgIds = new Set();
        const deliveredUpdates = {};

        msgsSnap.forEach((child) => {
          const id = child.key;
          const raw = child.val();
          if (raw && raw.reactions) {
            raw.reactions = decodeReactions(raw.reactions);
          }
          const msg = normalizeMessage(id, raw);
          if (!msg) return;
          knownMsgIds.add(id);
          if (msg.type !== 'system' && !msg.deleted && msg.clientId !== clientId && !msg.deliveredTo.includes(clientId)) {
            msg.deliveredTo.push(clientId);
            deliveredUpdates[`${id}/deliveredTo/${clientId}`] = true;
          }
          messages.push(msg);
        });

        if (Object.keys(deliveredUpdates).length > 0) {
          messagesRef.update(deliveredUpdates).catch(() => {});
        }

        const membersObj = membersSnap.val() || {};
        membersObj[clientId] = { name, avatar, color, online: true, lastSeen: Date.now() };
        const members = buildMembersList(membersObj);
        onlineMembers = new Set(members.filter((m) => m.online).map((m) => m.clientId));

        // Presence + onDisconnect auto-offline
        const connRef = database.ref('.info/connected');
        const typingRef = roomRef.child(`typing/${clientId}`);

        trackListener(connRef, 'value', (snap) => {
          if (snap.val() === true) {
            emitLocal('connect');
            memberRef.onDisconnect().update({ online: false, lastSeen: serverTime() });
            typingRef.onDisconnect().remove();
            memberRef.set({ name, avatar, color, online: true, lastSeen: serverTime() });
          } else {
            emitLocal('disconnect');
          }
        });

        // Members live updates
        trackListener(roomRef.child('members'), 'value', (snap) => {
          const list = buildMembersList(snap.val());
          onlineMembers = new Set(list.filter((m) => m.online).map((m) => m.clientId));
          emitLocal('presence_update', { members: list });
        });

        // Typing live updates
        trackListener(roomRef.child('typing'), 'child_added', (snap) => {
          if (snap.key === clientId) return;
          const val = snap.val();
          emitLocal('typing_update', {
            clientId: snap.key,
            name: val?.name || 'Friend',
            isTyping: Boolean(val?.isTyping)
          });
        });
        trackListener(roomRef.child('typing'), 'child_changed', (snap) => {
          if (snap.key === clientId) return;
          const val = snap.val();
          emitLocal('typing_update', {
            clientId: snap.key,
            name: val?.name || 'Friend',
            isTyping: Boolean(val?.isTyping)
          });
        });
        trackListener(roomRef.child('typing'), 'child_removed', (snap) => {
          if (snap.key === clientId) return;
          emitLocal('typing_update', { clientId: snap.key, isTyping: false });
        });

        // Messages live updates
        const liveQuery = messagesRef.limitToLast(MAX_MESSAGES_LOAD);
        trackListener(liveQuery, 'child_added', (snap) => {
          const id = snap.key;
          if (knownMsgIds.has(id)) return;
          knownMsgIds.add(id);
          const raw = snap.val();
          if (raw && raw.reactions) raw.reactions = decodeReactions(raw.reactions);
          const msg = normalizeMessage(id, raw);
          if (!msg) return;
          if (msg.type !== 'system' && !msg.deleted && msg.clientId !== clientId) {
            if (!msg.deliveredTo.includes(clientId)) {
              msg.deliveredTo.push(clientId);
              messagesRef.child(`${id}/deliveredTo/${clientId}`).set(true).catch(() => {});
            }
          }
          emitLocal('new_message', msg);
        });

        trackListener(liveQuery, 'child_changed', (snap) => {
          const id = snap.key;
          const raw = snap.val();
          if (!raw) return;
          if (raw.deleted) {
            emitLocal('message_deleted', { messageId: id });
            return;
          }
          if (raw.reactions) raw.reactions = decodeReactions(raw.reactions);
          const msg = normalizeMessage(id, raw);
          if (!msg) return;

          if (msg.edited) {
            emitLocal('message_edited', { messageId: id, text: msg.text, editedAt: msg.editedAt });
          }
          emitLocal('reaction_update', { messageId: id, reactions: msg.reactions });
          for (const dId of msg.deliveredTo) {
            emitLocal('messages_delivered', { clientId: dId, messageIds: [id] });
          }
          for (const sId of msg.seenBy) {
            emitLocal('messages_seen', { clientId: sId, messageIds: [id] });
          }
        });

        // Clear chat broadcast sync
        trackListener(metaRef.child('clearedAt'), 'value', (snap) => {
          const val = snap.val() || 0;
          if (val && val > roomClearedAt) {
            roomClearedAt = val;
            knownMsgIds.clear();
            emitLocal('chat_cleared');
          }
        });

        // Add join system message for first-time joiners
        if (!wasMember) {
          messagesRef.push({
            type: 'system',
            text: `${avatar} ${name} joined the chat`,
            createdAt: serverTime()
          }).catch(() => {});
        }

        reply({ ok: true, roomCode, clientId, hasPassword, messages, members });
      } catch (err) {
        console.error('Firebase join_room error:', err);
        const msg = err?.code === 'PERMISSION_DENIED'
          ? 'Firebase Rules block kar rahi hain — VERCEL_SETUP.md mein rules check karo.'
          : (err?.message || 'Firebase se connect nahi ho paaya. Config check karo.');
        reply({ ok: false, error: msg });
      }
    }

    async function handleSendMessage(payload, ack) {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!db || !session) return reply({ ok: false, error: 'Pehle room join karo.' });

      const { roomCode, clientId, name, avatar, color } = session;
      const type = ['text', 'image', 'audio'].includes(payload?.type) ? payload.type : 'text';
      const text = typeof payload?.text === 'string' ? payload.text.trim().slice(0, 4000) : '';

      if (type === 'text' && !text) return reply({ ok: false, error: 'Khali message nahi bhej sakte.' });
      if (type === 'image' && (!payload?.image || payload.image.length > 2.6 * 1024 * 1024)) {
        return reply({ ok: false, error: 'Photo bahut badi hai — chhoti photo try karo.' });
      }
      if (type === 'audio' && (!payload?.audio || payload.audio.length > 2.6 * 1024 * 1024)) {
        return reply({ ok: false, error: 'Voice note bahut bada hai (max ~1.5 min).' });
      }

      try {
        const messagesRef = db.ref(`rooms/${roomCode}/messages`);
        let replyTo = null;
        if (payload?.replyTo) {
          const targetSnap = await messagesRef.child(payload.replyTo).once('value');
          const t = targetSnap.val();
          if (t && !t.deleted && t.type !== 'system') {
            replyTo = {
              id: payload.replyTo,
              senderName: t.senderName || 'Friend',
              type: t.type || 'text',
              preview: t.type === 'text'
                ? String(t.text || '').slice(0, 120)
                : t.type === 'image'
                  ? '📷 Photo'
                  : '🎤 Voice message'
            };
          }
        }

        const deliveredTo = { [clientId]: true };
        for (const id of onlineMembers) {
          deliveredTo[id] = true;
        }

        const newRef = messagesRef.push();
        const record = {
          type,
          clientId,
          senderName: name,
          senderAvatar: avatar,
          senderColor: color,
          text,
          image: type === 'image' ? payload.image : null,
          audio: type === 'audio' ? payload.audio : null,
          audioDuration: type === 'audio' ? Math.round(Number(payload.audioDuration) || 0) : null,
          replyTo,
          deliveredTo,
          seenBy: { [clientId]: true },
          edited: false,
          deleted: false,
          createdAt: serverTime()
        };

        await newRef.set(record);
        reply({ ok: true, message: { ...record, id: newRef.key, createdAt: Date.now() } });
      } catch (err) {
        console.error('Firebase send_message error:', err);
        reply({ ok: false, error: 'Message send nahi hua. Internet check karo.' });
      }
    }

    return {
      mode: 'firebase',
      on(event, fn) {
        if (!handlers.has(event)) handlers.set(event, []);
        handlers.get(event).push(fn);
      },
      emit(event, payload, ack) {
        if (event === 'join_room') return handleJoinRoom(payload, ack);
        if (event === 'send_message') return handleSendMessage(payload, ack);
        if (!db || !session) return;
        const { roomCode, clientId, name } = session;
        const roomRef = db.ref(`rooms/${roomCode}`);

        if (event === 'mark_seen') {
          const ids = Array.isArray(payload?.messageIds) ? payload.messageIds : [];
          if (ids.length === 0) return;
          const updates = {};
          for (const id of ids) {
            updates[`${id}/deliveredTo/${clientId}`] = true;
            updates[`${id}/seenBy/${clientId}`] = true;
          }
          roomRef.child('messages').update(updates).catch(() => {});
        } else if (event === 'typing') {
          const typingRef = roomRef.child(`typing/${clientId}`);
          if (payload?.isTyping) {
            typingRef.set({ name, isTyping: true, updatedAt: serverTime() }).catch(() => {});
          } else {
            typingRef.remove().catch(() => {});
          }
        } else if (event === 'toggle_reaction') {
          const { messageId, emoji } = payload || {};
          if (!messageId || !emoji) return;
          const rKey = encodeEmojiKey(emoji);
          const ref = roomRef.child(`messages/${messageId}/reactions/${rKey}/${clientId}`);
          ref.once('value').then((snap) => {
            if (snap.exists()) ref.remove();
            else ref.set(true);
          }).catch(() => {});
        } else if (event === 'edit_message') {
          const { messageId, text } = payload || {};
          const trimmed = String(text || '').trim().slice(0, 4000);
          if (!messageId || !trimmed) return ack?.({ ok: false, error: 'Khali message nahi ho sakta.' });
          roomRef.child(`messages/${messageId}`).update({
            text: trimmed,
            edited: true,
            editedAt: serverTime()
          }).then(() => ack?.({ ok: true })).catch(() => ack?.({ ok: false }));
        } else if (event === 'delete_message') {
          const { messageId } = payload || {};
          if (!messageId) return ack?.({ ok: false });
          roomRef.child(`messages/${messageId}`).update({
            deleted: true,
            text: '',
            image: null,
            audio: null,
            reactions: null
          }).then(() => ack?.({ ok: true })).catch(() => ack?.({ ok: false }));
        } else if (event === 'clear_chat') {
          Promise.all([
            roomRef.child('messages').remove(),
            roomRef.child('meta/clearedAt').set(serverTime())
          ]).then(() => {
            return roomRef.child('messages').push({
              type: 'system',
              text: `${name} cleared the chat`,
              createdAt: serverTime()
            });
          }).then(() => ack?.({ ok: true })).catch(() => ack?.({ ok: false }));
        } else if (event === 'update_profile') {
          const newName = String(payload?.name || name).trim().slice(0, 28);
          const newAvatar = String(payload?.avatar || session.avatar);
          const newColor = String(payload?.color || session.color);
          session.name = newName;
          session.avatar = newAvatar;
          session.color = newColor;
          roomRef.child(`members/${clientId}`).update({
            name: newName,
            avatar: newAvatar,
            color: newColor,
            online: true,
            lastSeen: serverTime()
          }).catch(() => {});
        } else if (event === 'leave_room') {
          detachRoom();
        }
      }
    };
  }

  // ---------------- Local Socket.IO Transport ----------------
  async function createSocketTransport() {
    await loadScript('/socket.io/socket.io.js');
    const s = window.io({
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000
    });
    s.mode = 'socketio';
    return s;
  }

  window.DostChatTransport = {
    hasFirebaseConfig,
    isLocalHost,
    async create() {
      if (hasFirebaseConfig()) {
        return createFirebaseTransport();
      }
      if (isLocalHost()) {
        return createSocketTransport();
      }
      throw new Error('Firebase config missing! public/firebase-config.js mein apna free Firebase config paste karo (VERCEL_SETUP.md dekho).');
    }
  };
})();
