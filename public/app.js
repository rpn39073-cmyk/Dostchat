(() => {
  'use strict';

  // ---------------- Constants ----------------
  const AVATARS = ['😊', '😎', '🥳', '🤩', '😄', '🦊', '🐼', '🐱', '🦁', '🐸', '🚀', '⚡'];
  const COLORS = ['#7c3aed', '#2563eb', '#059669', '#e11d48', '#ea580c', '#0891b2'];
  const QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '👍', '🔥'];
  const EMOJI_CATS = {
    smileys: ['😀','😁','😂','🤣','😊','😇','🙂','😉','😍','🥰','😘','😋','😎','🤩','🥳','😏','😒','🙄','😬','😌','😔','😴','🤤','🤔','🤗','🤭','🤫','😳','🥺','😢','😭','😤','😠','🤯','😱','🥶','🥵','🤪','🥴','😵','😷','🤠'],
    love: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','💖','💗','💓','💞','💕','💘','💝','💟','❣️','💔','🫂','💋','🌹','🌸','✨','💫','⭐','🌟','🔥','💯'],
    gestures: ['👍','👎','👌','✌️','🤞','🤟','🤘','🤙','👋','🤚','👏','🙌','👐','🤲','🤝','🙏','💪','🫶','👊','✊','🫡','🤦','🤷'],
    fun: ['🎉','🎊','🎁','🎂','🍕','🍔','🍟','☕',' Chai','🍿','🍦','🎮','🎧','🎵','🎶','📱','💻','⚽','🏏','🏆','🚗','✈️','🌙','☀️','🌈','📸','💬','🚀']
  };
  // Clean accidental space in fun list
  EMOJI_CATS.fun = EMOJI_CATS.fun.map((e) => e.trim()).filter((e) => e !== 'Chai');
  EMOJI_CATS.fun.splice(7, 0, '🍵');

  const STORAGE = {
    clientId: 'dostchat_client_id',
    profile: 'dostchat_profile',
    theme: 'dostchat_theme',
    accent: 'dostchat_accent',
    sound: 'dostchat_sound',
    lastRoom: 'dostchat_last_room'
  };

  // ---------------- State ----------------
  function getOrCreateClientId() {
    let id = localStorage.getItem(STORAGE.clientId);
    if (!id || !/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
      id = (crypto.randomUUID ? crypto.randomUUID() : `dc_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`);
      localStorage.setItem(STORAGE.clientId, id);
    }
    return id;
  }

  function loadProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE.profile) || '{}');
      return {
        name: typeof saved.name === 'string' ? saved.name : '',
        avatar: AVATARS.includes(saved.avatar) ? saved.avatar : AVATARS[0],
        color: COLORS.includes(saved.color) ? saved.color : COLORS[0]
      };
    } catch {
      return { name: '', avatar: AVATARS[0], color: COLORS[0] };
    }
  }

  const state = {
    clientId: getOrCreateClientId(),
    profile: loadProfile(),
    roomCode: '',
    roomPassword: '',
    hasPassword: false,
    inRoom: false,
    messages: [],
    members: [],
    typingUsers: new Map(), // clientId -> name
    replyTo: null,          // { id, senderName, preview }
    editingId: null,
    pendingPhotoDataUrl: null,
    unreadCount: 0,
    soundEnabled: localStorage.getItem(STORAGE.sound) !== 'off',
    theme: localStorage.getItem(STORAGE.theme) || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'),
    accent: localStorage.getItem(STORAGE.accent) || 'purple',
    searchMatches: [],
    searchIndex: -1,
    activeReactionMsgId: null,
    activeAudio: null,
    activeAudioBtn: null,
    mediaRecorder: null,
    recordingChunks: [],
    recordingTimer: null,
    recordingStartTs: 0,
    recordingCancelled: false
  };

  let socket = null;
  let socketPromise = null;
  let typingTimeout = null;
  let isCurrentlyTyping = false;
  let audioCtx = null;
  let lastSendTs = 0;

  // ---------------- DOM ----------------
  const $ = (id) => document.getElementById(id);

  const els = {
    joinScreen: $('join-screen'),
    chatScreen: $('chat-screen'),
    toastContainer: $('toast-container'),
    joinThemeToggle: $('join-theme-toggle'),
    inviteBanner: $('invite-banner'),
    inviteRoomLabel: $('invite-room-label'),
    joinForm: $('join-form'),
    avatarPreview: $('avatar-preview'),
    avatarPicker: $('avatar-picker'),
    colorPicker: $('color-picker'),
    inputName: $('input-name'),
    inputRoom: $('input-room'),
    btnRandomRoom: $('btn-random-room'),
    btnTogglePassword: $('btn-toggle-password'),
    passwordField: $('password-field'),
    inputPassword: $('input-password'),
    joinError: $('join-error'),
    btnJoin: $('btn-join'),

    // Header
    btnLeaveQuick: $('btn-leave-quick'),
    btnRoomInfo: $('btn-room-info'),
    headerAvatar: $('header-avatar'),
    headerStatusDot: $('header-status-dot'),
    headerTitle: $('header-title'),
    headerLockBadge: $('header-lock-badge'),
    headerStatus: $('header-status'),
    btnInvite: $('btn-invite'),
    btnSearchToggle: $('btn-search-toggle'),
    btnMenuToggle: $('btn-menu-toggle'),

    // Search
    searchBar: $('search-bar'),
    searchInput: $('search-input'),
    searchCount: $('search-count'),
    searchPrev: $('search-prev'),
    searchNext: $('search-next'),
    searchClose: $('search-close'),

    connectionBanner: $('connection-banner'),

    // Popovers
    membersPopover: $('members-popover'),
    popRoomCode: $('pop-room-code'),
    popMemberCount: $('pop-member-count'),
    btnCopyRoomCode: $('btn-copy-room-code'),
    membersList: $('members-list'),
    menuPopover: $('menu-popover'),
    menuProfile: $('menu-profile'),
    menuCopyWifi: $('menu-copy-wifi'),
    menuTheme: $('menu-theme'),
    menuThemeIcon: $('menu-theme-icon'),
    menuThemeLabel: $('menu-theme-label'),
    menuSound: $('menu-sound'),
    menuSoundIcon: $('menu-sound-icon'),
    menuSoundLabel: $('menu-sound-label'),
    menuNotify: $('menu-notify'),
    menuNotifyLabel: $('menu-notify-label'),
    accentSwatches: $('accent-swatches'),
    menuClear: $('menu-clear'),
    menuLeave: $('menu-leave'),

    // Messages
    messagesArea: $('messages-area'),
    emptyState: $('empty-state'),
    emptyInviteBtn: $('empty-invite-btn'),
    messagesList: $('messages-list'),
    typingIndicator: $('typing-indicator'),
    typingText: $('typing-text'),
    scrollBottomBtn: $('scroll-bottom-btn'),
    unreadBadge: $('unread-badge'),
    dropOverlay: $('drop-overlay'),
    reactionPicker: $('reaction-picker'),
    emojiPopover: $('emoji-popover'),
    emojiGrid: $('emoji-grid'),

    // Composer
    composerContext: $('composer-context'),
    contextTitle: $('context-title'),
    contextText: $('context-text'),
    contextClose: $('context-close'),
    composerNormal: $('composer-normal'),
    photoInput: $('photo-input'),
    btnEmoji: $('btn-emoji'),
    btnPhoto: $('btn-photo'),
    messageInput: $('message-input'),
    btnAction: $('btn-action'),
    composerRecording: $('composer-recording'),
    btnRecCancel: $('btn-rec-cancel'),
    recTimer: $('rec-timer'),
    btnRecSend: $('btn-rec-send'),

    // Modals
    photoModal: $('photo-modal'),
    photoModalImg: $('photo-modal-img'),
    photoCaptionInput: $('photo-caption-input'),
    photoModalClose: $('photo-modal-close'),
    photoModalCancel: $('photo-modal-cancel'),
    photoModalSend: $('photo-modal-send'),

    lightboxModal: $('lightbox-modal'),
    lightboxImg: $('lightbox-img'),
    lightboxDownload: $('lightbox-download'),
    lightboxClose: $('lightbox-close'),

    profileModal: $('profile-modal'),
    profileAvatarPreview: $('profile-avatar-preview'),
    profileAvatarPicker: $('profile-avatar-picker'),
    profileColorPicker: $('profile-color-picker'),
    profileNameInput: $('profile-name-input'),
    profileModalClose: $('profile-modal-close'),
    profileModalCancel: $('profile-modal-cancel'),
    profileModalSave: $('profile-modal-save'),

    confirmModal: $('confirm-modal'),
    confirmTitle: $('confirm-title'),
    confirmText: $('confirm-text'),
    confirmCancel: $('confirm-cancel'),
    confirmOk: $('confirm-ok')
  };

  // ---------------- Theme & Preferences ----------------
  function applyTheme(theme) {
    state.theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    localStorage.setItem(STORAGE.theme, state.theme);
    els.menuThemeIcon.textContent = state.theme === 'dark' ? '☀️' : '🌙';
    els.menuThemeLabel.textContent = state.theme === 'dark' ? 'Light Mode' : 'Dark Mode';
  }

  function applyAccent(accent) {
    const valid = ['purple', 'blue', 'emerald', 'sunset'].includes(accent) ? accent : 'purple';
    state.accent = valid;
    document.documentElement.setAttribute('data-accent', valid);
    localStorage.setItem(STORAGE.accent, valid);
    els.accentSwatches.querySelectorAll('.accent-swatch').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.accent === valid);
    });
  }

  function updateSoundUI() {
    els.menuSoundIcon.textContent = state.soundEnabled ? '🔔' : '🔕';
    els.menuSoundLabel.textContent = state.soundEnabled ? 'Sound: On' : 'Sound: Off';
  }

  function updateNotifyUI() {
    if (!('Notification' in window)) {
      els.menuNotifyLabel.textContent = 'Alerts N/A';
      return;
    }
    if (Notification.permission === 'granted') {
      els.menuNotifyLabel.textContent = 'Alerts: On ✓';
    } else if (Notification.permission === 'denied') {
      els.menuNotifyLabel.textContent = 'Alerts: Blocked';
    } else {
      els.menuNotifyLabel.textContent = 'Enable Alerts';
    }
  }

  // ---------------- Sound Effects (Web Audio) ----------------
  function ensureAudioCtx() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }

  function playTone(type) {
    if (!state.soundEnabled) return;
    try {
      ensureAudioCtx();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === 'send') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(540, now);
        osc.frequency.exponentialRampToValueAtTime(760, now + 0.08);
        gain.gain.setValueAtTime(0.06, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.start(now);
        osc.stop(now + 0.12);
      } else {
        // Incoming two-note pop
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.setValueAtTime(880, now + 0.075);
        gain.gain.setValueAtTime(0.09, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.23);
      }
    } catch {}
  }

  // ---------------- Helpers ----------------
  let lastToastMsg = '';
  let lastToastTs = 0;
  function showToast(message) {
    const now = Date.now();
    if (message === lastToastMsg && now - lastToastTs < 1200) return;
    lastToastMsg = message;
    lastToastTs = now;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    els.toastContainer.appendChild(el);
    setTimeout(() => el.remove(), 2750);
  }

  function generateRoomCode() {
    const words = ['DOST', 'YAAR', 'CHAI', 'VIBE', 'GUPP', 'BAAT', 'COOL'];
    const word = words[Math.floor(Math.random() * words.length)];
    const num = Math.floor(10 + Math.random() * 90);
    return `${word}${num}`;
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMessageText(text) {
    const escaped = escapeHtml(text || '');
    const withLinks = escaped.replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    return withLinks.replace(/\n/g, '<br>');
  }

  function isEmojiOnly(text) {
    if (!text) return false;
    const stripped = text.replace(/\s+/g, '');
    if (!stripped) return false;
    // Remove emojis, ZWJ, variation selectors, skin tones
    const withoutEmoji = stripped.replace(/[\p{Extended_Pictographic}\u200D\uFE0F\u{1F3FB}-\u{1F3FF}]/gu, '');
    if (withoutEmoji.length > 0) return false;
    // Count grapheme-ish emoji clusters (max 3)
    const count = (stripped.match(/\p{Extended_Pictographic}/gu) || []).length;
    return count >= 1 && count <= 3;
  }

  function formatTime(ts) {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem.toString().padStart(2, '0')}`;
  }

  function getDateKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  }

  function formatDateLabel(ts) {
    const d = new Date(ts);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (getDateKey(d) === getDateKey(today)) return 'Today';
    if (getDateKey(d) === getDateKey(yesterday)) return 'Yesterday';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function formatLastSeen(ts) {
    if (!ts) return 'Offline';
    const now = Date.now();
    const diffMin = Math.floor((now - ts) / 60000);
    if (diffMin < 1) return 'Last seen just now';
    if (diffMin < 60) return `Last seen ${diffMin}m ago`;
    const d = new Date(ts);
    if (getDateKey(d) === getDateKey(now)) return `Last seen today at ${formatTime(ts)}`;
    return `Last seen ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${formatTime(ts)}`;
  }

  function isNearBottom() {
    const { scrollTop, scrollHeight, clientHeight } = els.messagesArea;
    return scrollHeight - scrollTop - clientHeight < 120;
  }

  function scrollToBottom(smooth = true) {
    requestAnimationFrame(() => {
      els.messagesArea.scrollTo({
        top: els.messagesArea.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto'
      });
    });
    state.unreadCount = 0;
    updateUnreadBadge();
  }

  function updateUnreadBadge() {
    if (state.unreadCount > 0) {
      els.unreadBadge.textContent = state.unreadCount > 99 ? '99+' : String(state.unreadCount);
      els.unreadBadge.classList.remove('hidden');
      els.scrollBottomBtn.classList.remove('hidden');
    } else {
      els.unreadBadge.classList.add('hidden');
      if (isNearBottom()) els.scrollBottomBtn.classList.add('hidden');
    }
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast(successMsg);
      } catch {
        showToast('Copy failed — manually copy karo');
      }
      ta.remove();
    }
  }

  function getInviteUrl() {
    const url = new URL(window.location.href);
    url.search = `?room=${encodeURIComponent(state.roomCode)}`;
    url.hash = '';
    return url.toString();
  }

  function confirmDialog({ title, text, okText = 'Confirm' }) {
    return new Promise((resolve) => {
      els.confirmTitle.textContent = title;
      els.confirmText.textContent = text;
      els.confirmOk.textContent = okText;
      els.confirmModal.classList.remove('hidden');

      const cleanup = (result) => {
        els.confirmModal.classList.add('hidden');
        els.confirmOk.onclick = null;
        els.confirmCancel.onclick = null;
        els.confirmModal.onclick = null;
        resolve(result);
      };
      els.confirmOk.onclick = () => cleanup(true);
      els.confirmCancel.onclick = () => cleanup(false);
      els.confirmModal.onclick = (e) => {
        if (e.target === els.confirmModal) cleanup(false);
      };
    });
  }

  function closePopovers() {
    els.membersPopover.classList.add('hidden');
    els.menuPopover.classList.add('hidden');
    els.emojiPopover.classList.add('hidden');
    els.reactionPicker.classList.add('hidden');
    state.activeReactionMsgId = null;
    document.querySelectorAll('.msg-row.actions-open').forEach((el) => el.classList.remove('actions-open'));
  }

  // ---------------- Avatar Picker Builder ----------------
  function buildAvatarStudio(gridEl, colorEl, previewEl, current, onChange) {
    previewEl.textContent = current.avatar;
    previewEl.style.background = current.color;

    gridEl.innerHTML = '';
    AVATARS.forEach((em) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'avatar-opt' + (em === current.avatar ? ' selected' : '');
      btn.textContent = em;
      btn.addEventListener('click', () => {
        current.avatar = em;
        previewEl.textContent = em;
        gridEl.querySelectorAll('.avatar-opt').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        onChange?.();
      });
      gridEl.appendChild(btn);
    });

    colorEl.innerHTML = '';
    COLORS.forEach((col) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-opt' + (col === current.color ? ' selected' : '');
      btn.style.background = col;
      btn.addEventListener('click', () => {
        current.color = col;
        previewEl.style.background = col;
        colorEl.querySelectorAll('.color-opt').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        onChange?.();
      });
      colorEl.appendChild(btn);
    });
  }

  // ---------------- Emoji Picker ----------------
  function renderEmojiCategory(cat) {
    els.emojiGrid.innerHTML = '';
    (EMOJI_CATS[cat] || EMOJI_CATS.smileys).forEach((em) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emoji-cell';
      btn.textContent = em;
      btn.addEventListener('click', () => {
        insertAtCursor(els.messageInput, em);
        updateActionButton();
        els.messageInput.focus();
      });
      els.emojiGrid.appendChild(btn);
    });
  }

  function insertAtCursor(textarea, value) {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    textarea.value = textarea.value.slice(0, start) + value + textarea.value.slice(end);
    const pos = start + value.length;
    textarea.setSelectionRange(pos, pos);
    autoResizeTextarea();
  }

  function autoResizeTextarea() {
    if (!els.messageInput.value) {
      els.messageInput.style.height = '42px';
      els.messageInput.style.overflowY = 'hidden';
      return;
    }
    els.messageInput.style.height = 'auto';
    const nextH = Math.min(els.messageInput.scrollHeight, 130);
    els.messageInput.style.height = nextH + 'px';
    els.messageInput.style.overflowY = els.messageInput.scrollHeight > 130 ? 'auto' : 'hidden';
  }

  function updateActionButton() {
    const hasText = els.messageInput.value.trim().length > 0;
    els.btnAction.classList.toggle('active-send', hasText || Boolean(state.editingId));
    els.btnAction.setAttribute('aria-label', hasText || state.editingId ? 'Send Message' : 'Voice Message');
    els.btnAction.title = state.editingId ? 'Save Edit' : hasText ? 'Send Message' : 'Record Voice Message';
  }

  // ---------------- Socket / Firebase Setup ----------------
  async function initSocket() {
    if (socket) return socket;
    if (!socketPromise) {
      socketPromise = window.DostChatTransport.create().then((t) => {
        socket = t;
        bindSocketEvents(socket);
        return socket;
      }).catch((err) => {
        socketPromise = null;
        throw err;
      });
    }
    return socketPromise;
  }

  function bindSocketEvents(s) {
    s.on('connect', () => {
      els.connectionBanner.classList.add('hidden');
      if (state.inRoom && state.roomCode && s.mode === 'socketio') {
        s.emit('join_room', {
          roomCode: state.roomCode,
          clientId: state.clientId,
          name: state.profile.name,
          avatar: state.profile.avatar,
          color: state.profile.color,
          password: state.roomPassword
        }, (res) => {
          if (res?.ok) {
            state.messages = res.messages || [];
            state.members = res.members || [];
            state.hasPassword = Boolean(res.hasPassword);
            renderAllMessages();
            updateHeader();
            markVisibleMessagesSeen();
          }
        });
      }
    });

    s.on('disconnect', () => {
      if (state.inRoom) {
        els.connectionBanner.classList.remove('hidden');
      }
    });

    s.on('presence_update', ({ members }) => {
      state.members = members || [];
      updateHeader();
      renderMembersPopover();
    });

    s.on('typing_update', ({ clientId, name, isTyping }) => {
      if (clientId === state.clientId) return;
      if (isTyping) {
        state.typingUsers.set(clientId, name || 'Friend');
      } else {
        state.typingUsers.delete(clientId);
      }
      updateTypingUI();
    });

    s.on('new_message', (msg) => {
      if (msg.type !== 'system' && msg.clientId === state.clientId) {
        const existingIdx = state.messages.findIndex((m) => m.id === msg.id);
        if (existingIdx >= 0) return;
      }
      const wasNearBottom = isNearBottom();
      state.messages.push(msg);
      appendMessageToDOM(msg);
      els.emptyState.classList.toggle('hidden', state.messages.some((m) => m.type !== 'system'));

      if (msg.type !== 'system' && msg.clientId !== state.clientId) {
        playTone('receive');
        maybeShowBrowserNotification(msg);
        if (wasNearBottom && document.visibilityState === 'visible') {
          scrollToBottom(true);
          markVisibleMessagesSeen();
        } else {
          state.unreadCount += 1;
          updateUnreadBadge();
        }
      } else if (wasNearBottom || msg.clientId === state.clientId) {
        scrollToBottom(true);
      }
    });

    s.on('messages_delivered', ({ clientId, messageIds }) => {
      const idSet = new Set(messageIds || []);
      for (const msg of state.messages) {
        if (!idSet.has(msg.id)) continue;
        if (!Array.isArray(msg.deliveredTo)) msg.deliveredTo = [msg.clientId];
        if (!msg.deliveredTo.includes(clientId)) msg.deliveredTo.push(clientId);
        updateMessageTicksDOM(msg);
      }
    });

    s.on('messages_seen', ({ clientId, messageIds }) => {
      const idSet = new Set(messageIds || []);
      for (const msg of state.messages) {
        if (!idSet.has(msg.id)) continue;
        if (!Array.isArray(msg.deliveredTo)) msg.deliveredTo = [msg.clientId];
        if (!Array.isArray(msg.seenBy)) msg.seenBy = [msg.clientId];
        if (!msg.deliveredTo.includes(clientId)) msg.deliveredTo.push(clientId);
        if (!msg.seenBy.includes(clientId)) msg.seenBy.push(clientId);
        updateMessageTicksDOM(msg);
      }
    });

    s.on('reaction_update', ({ messageId, reactions }) => {
      const msg = state.messages.find((m) => m.id === messageId);
      if (!msg) return;
      msg.reactions = reactions || {};
      updateMessageReactionsDOM(msg);
    });

    s.on('message_edited', ({ messageId, text, editedAt }) => {
      const msg = state.messages.find((m) => m.id === messageId);
      if (!msg) return;
      msg.text = text;
      msg.edited = true;
      msg.editedAt = editedAt;
      replaceMessageElement(msg);
    });

    s.on('message_deleted', ({ messageId }) => {
      const msg = state.messages.find((m) => m.id === messageId);
      if (!msg) return;
      msg.deleted = true;
      msg.text = '';
      msg.image = null;
      msg.audio = null;
      msg.reactions = {};
      replaceMessageElement(msg);
    });

    s.on('chat_cleared', () => {
      state.messages = [];
      renderAllMessages();
      showToast('Chat clear ho gayi 🧹');
    });
  }

  // ---------------- Presence & Header ----------------
  function getOthers() {
    return state.members.filter((m) => m.clientId !== state.clientId);
  }

  function updateHeader() {
    const others = getOthers();
    const onlineOthers = others.filter((m) => m.online);
    const isTyping = state.typingUsers.size > 0;

    els.headerLockBadge.classList.toggle('hidden', !state.hasPassword);

    if (others.length === 1) {
      const friend = others[0];
      els.headerTitle.textContent = friend.name;
      els.headerAvatar.textContent = friend.avatar;
      els.headerAvatar.style.background = friend.color;
      els.headerStatusDot.classList.toggle('online', friend.online);
      if (isTyping) {
        els.headerStatus.textContent = `${friend.name} likh raha hai…`;
        els.headerStatus.className = 'header-status typing';
      } else if (friend.online) {
        els.headerStatus.textContent = 'Online';
        els.headerStatus.className = 'header-status online';
      } else {
        els.headerStatus.textContent = formatLastSeen(friend.lastSeen);
        els.headerStatus.className = 'header-status';
      }
    } else if (others.length > 1) {
      els.headerTitle.textContent = `Room ${state.roomCode}`;
      els.headerAvatar.textContent = '💬';
      els.headerAvatar.style.background = '';
      els.headerStatusDot.classList.toggle('online', onlineOthers.length > 0);
      if (isTyping) {
        const names = Array.from(state.typingUsers.values()).join(', ');
        els.headerStatus.textContent = `${names} likh raha hai…`;
        els.headerStatus.className = 'header-status typing';
      } else {
        els.headerStatus.textContent = `${onlineOthers.length + 1} online • ${others.length + 1} members`;
        els.headerStatus.className = onlineOthers.length > 0 ? 'header-status online' : 'header-status';
      }
    } else {
      els.headerTitle.textContent = `Room ${state.roomCode}`;
      els.headerAvatar.textContent = state.profile.avatar;
      els.headerAvatar.style.background = state.profile.color;
      els.headerStatusDot.classList.add('online');
      els.headerStatus.textContent = 'Friend ka wait kar rahe hain… Invite bhejo!';
      els.headerStatus.className = 'header-status';
    }
  }

  function updateTypingUI() {
    if (state.typingUsers.size === 0) {
      els.typingIndicator.classList.add('hidden');
    } else {
      const names = Array.from(state.typingUsers.values());
      els.typingText.textContent = names.length === 1
        ? `${names[0]} likh raha hai…`
        : `${names.join(', ')} likh rahe hain…`;
      els.typingIndicator.classList.remove('hidden');
      if (isNearBottom()) scrollToBottom(true);
    }
    updateHeader();
  }

  function renderMembersPopover() {
    els.popRoomCode.textContent = state.roomCode;
    const onlineCount = state.members.filter((m) => m.online).length;
    els.popMemberCount.textContent = `${onlineCount} online / ${state.members.length} total`;
    els.membersList.innerHTML = '';

    state.members.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'member-item';

      const av = document.createElement('div');
      av.className = 'member-avatar';
      av.style.background = m.color;
      av.textContent = m.avatar;
      const dot = document.createElement('span');
      dot.className = 'status-dot' + (m.online ? ' online' : '');
      av.appendChild(dot);

      const info = document.createElement('div');
      info.className = 'member-info';
      const name = document.createElement('div');
      name.className = 'member-name';
      name.textContent = m.name + (m.clientId === state.clientId ? ' (You)' : '');
      const sub = document.createElement('div');
      sub.className = 'member-sub' + (m.online ? ' online' : '');
      sub.textContent = m.online ? 'Online' : formatLastSeen(m.lastSeen);
      info.append(name, sub);

      row.append(av, info);
      els.membersList.appendChild(row);
    });
  }

  // ---------------- Notifications ----------------
  function maybeShowBrowserNotification(msg) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible') return;
    const body = msg.type === 'image'
      ? '📷 Sent a photo'
      : msg.type === 'audio'
        ? '🎤 Sent a voice message'
        : msg.text.slice(0, 120);
    try {
      const n = new Notification(`${msg.senderAvatar || '💬'} ${msg.senderName}`, {
        body,
        tag: `dostchat-${state.roomCode}`
      });
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch {}
  }

  // ---------------- Read Receipts ----------------
  function markVisibleMessagesSeen() {
    if (!socket || !state.inRoom || document.visibilityState !== 'visible') return;
    const ids = [];
    for (const msg of state.messages) {
      if (msg.type === 'system' || msg.deleted || msg.clientId === state.clientId) continue;
      if (!Array.isArray(msg.seenBy) || !msg.seenBy.includes(state.clientId)) {
        ids.push(msg.id);
        if (!Array.isArray(msg.seenBy)) msg.seenBy = [msg.clientId];
        msg.seenBy.push(state.clientId);
      }
    }
    if (ids.length > 0) {
      socket.emit('mark_seen', { messageIds: ids });
    }
  }

  // ---------------- Message Rendering ----------------
  function getTickInfo(msg) {
    if (msg.pending) return { text: '◷', seen: false, title: 'Sending…' };
    const deliveredOthers = (msg.deliveredTo || []).filter((id) => id !== msg.clientId);
    const seenOthers = (msg.seenBy || []).filter((id) => id !== msg.clientId);
    if (seenOthers.length > 0) return { text: '✓✓', seen: true, title: 'Seen' };
    if (deliveredOthers.length > 0) return { text: '✓✓', seen: false, title: 'Delivered' };
    return { text: '✓', seen: false, title: 'Sent' };
  }

  function renderAllMessages() {
    els.messagesList.innerHTML = '';
    let lastDateKey = '';
    let prevMsg = null;

    state.messages.forEach((msg) => {
      const dateKey = getDateKey(msg.createdAt);
      if (dateKey !== lastDateKey) {
        const pill = document.createElement('div');
        pill.className = 'date-separator';
        pill.textContent = formatDateLabel(msg.createdAt);
        els.messagesList.appendChild(pill);
        lastDateKey = dateKey;
        prevMsg = null;
      }
      const el = createMessageElement(msg, prevMsg);
      els.messagesList.appendChild(el);
      prevMsg = msg.type === 'system' ? null : msg;
    });

    const hasRealMsgs = state.messages.some((m) => m.type !== 'system');
    els.emptyState.classList.toggle('hidden', hasRealMsgs);
    scrollToBottom(false);
  }

  function appendMessageToDOM(msg) {
    const idx = state.messages.length - 1;
    const prev = idx > 0 ? state.messages[idx - 1] : null;
    const dateKey = getDateKey(msg.createdAt);
    const prevDateKey = prev ? getDateKey(prev.createdAt) : '';

    if (dateKey !== prevDateKey) {
      const pill = document.createElement('div');
      pill.className = 'date-separator';
      pill.textContent = formatDateLabel(msg.createdAt);
      els.messagesList.appendChild(pill);
    }
    const prevNonSystem = prev && prev.type !== 'system' && dateKey === prevDateKey ? prev : null;
    els.messagesList.appendChild(createMessageElement(msg, prevNonSystem));
  }

  function replaceMessageElement(msg) {
    const oldEl = els.messagesList.querySelector(`[data-msg-id="${CSS.escape(msg.id)}"]`);
    if (!oldEl) return;
    const idx = state.messages.findIndex((m) => m.id === msg.id);
    const prev = idx > 0 && state.messages[idx - 1].type !== 'system' ? state.messages[idx - 1] : null;
    const newEl = createMessageElement(msg, prev);
    oldEl.replaceWith(newEl);
  }

  function updateMessageTicksDOM(msg) {
    const el = els.messagesList.querySelector(`[data-msg-id="${CSS.escape(msg.id)}"] .msg-ticks`);
    if (!el) return;
    const tick = getTickInfo(msg);
    el.textContent = tick.text;
    el.title = tick.title;
    el.classList.toggle('seen', tick.seen);
  }

  function updateMessageReactionsDOM(msg) {
    const stack = els.messagesList.querySelector(`[data-msg-id="${CSS.escape(msg.id)}"] .msg-stack`);
    if (!stack) return;
    const existing = stack.querySelector('.msg-reactions');
    if (existing) existing.remove();
    const row = buildReactionsElement(msg);
    if (row) stack.appendChild(row);
  }

  function buildReactionsElement(msg) {
    const reactions = msg.reactions || {};
    const entries = Object.entries(reactions).filter(([, list]) => Array.isArray(list) && list.length > 0);
    if (entries.length === 0) return null;

    const wrap = document.createElement('div');
    wrap.className = 'msg-reactions';
    entries.forEach(([emoji, list]) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'reaction-chip' + (list.includes(state.clientId) ? ' mine' : '');
      chip.textContent = list.length > 1 ? `${emoji} ${list.length}` : emoji;
      chip.title = 'Click to toggle reaction';
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        socket?.emit('toggle_reaction', { messageId: msg.id, emoji });
      });
      wrap.appendChild(chip);
    });
    return wrap;
  }

  function buildAudioPlayer(msg) {
    const player = document.createElement('div');
    player.className = 'audio-player';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'audio-play-btn';
    const playIcon = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
    const pauseIcon = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
    playBtn.innerHTML = playIcon;

    const track = document.createElement('div');
    track.className = 'audio-track';
    const bar = document.createElement('div');
    bar.className = 'audio-progress-bar';
    const fill = document.createElement('div');
    fill.className = 'audio-progress-fill';
    bar.appendChild(fill);

    const durLabel = document.createElement('div');
    durLabel.className = 'audio-duration';
    durLabel.textContent = formatDuration(msg.audioDuration || 0);
    track.append(bar, durLabel);

    let audio = null;
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!audio) {
        audio = new Audio(msg.audio);
        audio.addEventListener('timeupdate', () => {
          const pct = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
          fill.style.width = `${pct}%`;
          durLabel.textContent = formatDuration(audio.currentTime);
        });
        audio.addEventListener('ended', () => {
          playBtn.innerHTML = playIcon;
          fill.style.width = '0%';
          durLabel.textContent = formatDuration(msg.audioDuration || audio.duration || 0);
          state.activeAudio = null;
          state.activeAudioBtn = null;
        });
      }

      if (state.activeAudio && state.activeAudio !== audio) {
        state.activeAudio.pause();
        if (state.activeAudioBtn) state.activeAudioBtn.innerHTML = playIcon;
      }

      if (audio.paused) {
        audio.play().catch(() => showToast('Voice note play nahi hua'));
        playBtn.innerHTML = pauseIcon;
        state.activeAudio = audio;
        state.activeAudioBtn = playBtn;
      } else {
        audio.pause();
        playBtn.innerHTML = playIcon;
      }
    });

    bar.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!audio || !audio.duration) return;
      const rect = bar.getBoundingClientRect();
      const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      audio.currentTime = pct * audio.duration;
    });

    player.append(playBtn, track);
    return player;
  }

  function createMessageElement(msg, prevMsg) {
    if (msg.type === 'system') {
      const el = document.createElement('div');
      el.className = 'system-msg';
      el.dataset.msgId = msg.id;
      el.textContent = msg.text;
      return el;
    }

    const isSelf = msg.clientId === state.clientId;
    const isSameGroup = prevMsg && prevMsg.clientId === msg.clientId && (msg.createdAt - prevMsg.createdAt < 180000);
    const isGroupChat = getOthers().length > 1;

    const row = document.createElement('div');
    row.className = `msg-row ${isSelf ? 'out' : 'in'}${isSameGroup ? '' : ' new-group'}`;
    row.dataset.msgId = msg.id;

    // Incoming avatar
    if (!isSelf) {
      const av = document.createElement('div');
      av.className = 'msg-avatar' + (isSameGroup ? ' spacer' : '');
      av.style.background = msg.senderColor || '#7c3aed';
      av.textContent = msg.senderAvatar || '😊';
      av.title = msg.senderName || '';
      row.appendChild(av);
    }

    const stack = document.createElement('div');
    stack.className = 'msg-stack';

    // Show sender name in multi-person rooms
    if (!isSelf && !isSameGroup && isGroupChat) {
      const senderLabel = document.createElement('div');
      senderLabel.className = 'msg-sender-name';
      senderLabel.textContent = msg.senderName;
      stack.appendChild(senderLabel);
    }

    const bubbleWrap = document.createElement('div');
    bubbleWrap.className = 'bubble-wrap';

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';

    if (msg.deleted) {
      bubble.classList.add('deleted');
      const t = document.createElement('div');
      t.textContent = isSelf ? 'You deleted this message' : 'This message was deleted';
      bubble.appendChild(t);
    } else {
      // Reply quote
      if (msg.replyTo) {
        const quote = document.createElement('div');
        quote.className = 'reply-quote';
        const qName = document.createElement('div');
        qName.className = 'reply-quote-name';
        qName.textContent = msg.replyTo.senderName;
        const qText = document.createElement('div');
        qText.className = 'reply-quote-text';
        qText.textContent = msg.replyTo.preview;
        quote.append(qName, qText);
        quote.addEventListener('click', (e) => {
          e.stopPropagation();
          jumpToMessage(msg.replyTo.id);
        });
        bubble.appendChild(quote);
      }

      if (msg.type === 'image' && msg.image) {
        bubble.classList.add('has-image');
        const img = document.createElement('img');
        img.className = 'msg-image';
        img.src = msg.image;
        img.alt = msg.text || 'Shared photo';
        img.loading = 'lazy';
        img.addEventListener('click', (e) => {
          e.stopPropagation();
          openLightbox(msg.image);
        });
        bubble.appendChild(img);
        if (msg.text) {
          const cap = document.createElement('div');
          cap.className = 'msg-image-caption msg-text';
          cap.innerHTML = formatMessageText(msg.text);
          bubble.appendChild(cap);
        }
      } else if (msg.type === 'audio' && msg.audio) {
        bubble.appendChild(buildAudioPlayer(msg));
      } else {
        if (!msg.replyTo && isEmojiOnly(msg.text)) {
          bubble.classList.add('emoji-only');
        }
        const textEl = document.createElement('div');
        textEl.className = 'msg-text';
        textEl.innerHTML = formatMessageText(msg.text);
        bubble.appendChild(textEl);
      }
    }

    // Meta line
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    if (msg.edited && !msg.deleted) {
      const ed = document.createElement('span');
      ed.textContent = 'edited';
      meta.appendChild(ed);
    }
    const timeEl = document.createElement('span');
    timeEl.textContent = formatTime(msg.createdAt);
    meta.appendChild(timeEl);

    if (isSelf && !msg.deleted) {
      const tick = getTickInfo(msg);
      const tickEl = document.createElement('span');
      tickEl.className = 'msg-ticks' + (tick.seen ? ' seen' : '');
      tickEl.textContent = tick.text;
      tickEl.title = tick.title;
      meta.appendChild(tickEl);
    }
    bubble.appendChild(meta);

    // Tap bubble on mobile to toggle actions
    bubble.addEventListener('click', () => {
      if (msg.deleted) return;
      if (window.matchMedia('(hover: none)').matches) {
        const wasOpen = row.classList.contains('actions-open');
        document.querySelectorAll('.msg-row.actions-open').forEach((r) => r.classList.remove('actions-open'));
        if (!wasOpen) row.classList.add('actions-open');
      }
    });

    bubbleWrap.appendChild(bubble);

    // Hover/tap actions bar
    if (!msg.deleted) {
      const actions = document.createElement('div');
      actions.className = 'msg-actions';

      const reactBtn = document.createElement('button');
      reactBtn.type = 'button';
      reactBtn.className = 'msg-act-btn';
      reactBtn.title = 'React';
      reactBtn.textContent = '😊';
      reactBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openReactionPicker(msg.id, reactBtn);
      });
      actions.appendChild(reactBtn);

      const replyBtn = document.createElement('button');
      replyBtn.type = 'button';
      replyBtn.className = 'msg-act-btn';
      replyBtn.title = 'Reply';
      replyBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>';
      replyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        startReply(msg);
      });
      actions.appendChild(replyBtn);

      if (msg.type === 'text') {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'msg-act-btn';
        copyBtn.title = 'Copy text';
        copyBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
        copyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          copyText(msg.text, 'Message copy ho gaya!');
        });
        actions.appendChild(copyBtn);
      }

      if (isSelf && msg.type === 'text') {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'msg-act-btn';
        editBtn.title = 'Edit';
        editBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          startEdit(msg);
        });
        actions.appendChild(editBtn);
      }

      if (isSelf) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'msg-act-btn del';
        delBtn.title = 'Delete';
        delBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>';
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const ok = await confirmDialog({
            title: 'Message delete karein?',
            text: 'Ye message dono ke chat se delete ho jayega.',
            okText: 'Delete'
          });
          if (ok) socket?.emit('delete_message', { messageId: msg.id });
        });
        actions.appendChild(delBtn);
      }

      bubbleWrap.appendChild(actions);
    }

    stack.appendChild(bubbleWrap);

    // Reactions chips
    const reactionsEl = buildReactionsElement(msg);
    if (reactionsEl) stack.appendChild(reactionsEl);

    row.appendChild(stack);
    return row;
  }

  function jumpToMessage(messageId) {
    const row = els.messagesList.querySelector(`[data-msg-id="${CSS.escape(messageId)}"]`);
    if (!row) {
      showToast('Original message upar load nahi hai');
      return;
    }
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const bubble = row.querySelector('.msg-bubble');
    if (bubble) {
      bubble.classList.add('highlight');
      setTimeout(() => bubble.classList.remove('highlight'), 1400);
    }
  }

  // ---------------- Reaction Picker ----------------
  function initReactionPicker() {
    els.reactionPicker.innerHTML = '';
    QUICK_REACTIONS.forEach((emoji) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'reaction-pick-btn';
      btn.textContent = emoji;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.activeReactionMsgId) {
          socket?.emit('toggle_reaction', { messageId: state.activeReactionMsgId, emoji });
        }
        els.reactionPicker.classList.add('hidden');
        state.activeReactionMsgId = null;
      });
      els.reactionPicker.appendChild(btn);
    });
  }

  function openReactionPicker(messageId, anchorBtn) {
    const alreadyOpen = state.activeReactionMsgId === messageId && !els.reactionPicker.classList.contains('hidden');
    closePopovers();
    if (alreadyOpen) return;

    state.activeReactionMsgId = messageId;
    els.reactionPicker.classList.remove('hidden');

    const rect = anchorBtn.getBoundingClientRect();
    const pickerRect = els.reactionPicker.getBoundingClientRect();
    let left = rect.left + rect.width / 2 - pickerRect.width / 2;
    left = Math.max(10, Math.min(window.innerWidth - pickerRect.width - 10, left));
    let top = rect.top - pickerRect.height - 8;
    if (top < 12) top = rect.bottom + 8;

    els.reactionPicker.style.left = `${left}px`;
    els.reactionPicker.style.top = `${top}px`;
  }

  // ---------------- Reply / Edit ----------------
  function clearComposerContext() {
    state.replyTo = null;
    state.editingId = null;
    els.composerContext.classList.add('hidden');
    updateActionButton();
  }

  function startReply(msg) {
    closePopovers();
    state.editingId = null;
    const preview = msg.type === 'text'
      ? msg.text.slice(0, 120)
      : msg.type === 'image'
        ? '📷 Photo'
        : '🎤 Voice message';
    state.replyTo = { id: msg.id, senderName: msg.senderName, preview };
    els.contextTitle.textContent = `Replying to ${msg.senderName}`;
    els.contextText.textContent = preview;
    els.composerContext.classList.remove('hidden');
    els.messageInput.focus();
  }

  function startEdit(msg) {
    closePopovers();
    state.replyTo = null;
    state.editingId = msg.id;
    els.contextTitle.textContent = 'Editing message';
    els.contextText.textContent = msg.text.slice(0, 120);
    els.composerContext.classList.remove('hidden');
    els.messageInput.value = msg.text;
    autoResizeTextarea();
    updateActionButton();
    els.messageInput.focus();
  }

  // ---------------- Sending Messages ----------------
  function stopTypingNow() {
    if (typingTimeout) clearTimeout(typingTimeout);
    if (isCurrentlyTyping) {
      isCurrentlyTyping = false;
      socket?.emit('typing', { isTyping: false });
    }
  }

  function sendTextMessage() {
    const text = els.messageInput.value.trim();
    if (!text) return;

    if (state.editingId) {
      const targetId = state.editingId;
      socket?.emit('edit_message', { messageId: targetId, text }, (res) => {
        if (!res?.ok) showToast(res?.error || 'Edit fail ho gaya');
      });
      els.messageInput.value = '';
      autoResizeTextarea();
      clearComposerContext();
      stopTypingNow();
      return;
    }

    const replyId = state.replyTo?.id || null;
    els.messageInput.value = '';
    autoResizeTextarea();
    clearComposerContext();
    stopTypingNow();
    playTone('send');

    socket?.emit('send_message', {
      type: 'text',
      text,
      replyTo: replyId
    }, (res) => {
      if (!res?.ok) showToast(res?.error || 'Message send nahi hua');
    });
  }

  // ---------------- Photos ----------------
  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) {
        return reject(new Error('Sirf image file choose karo!'));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('File read nahi hui.'));
      reader.onload = () => {
        const result = reader.result;
        // Keep animated GIFs as-is if under 2.5MB
        if (file.type === 'image/gif' && result.length < 3.4 * 1024 * 1024) {
          return resolve(result);
        }
        const img = new Image();
        img.onerror = () => reject(new Error('Image load nahi hui.'));
        img.onload = () => {
          const isFirebase = socket?.mode === 'firebase';
          const maxDim = isFirebase ? 960 : 1280;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', isFirebase ? 0.72 : 0.82));
        };
        img.src = result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function openPhotoPreview(file) {
    try {
      const dataUrl = await compressImageFile(file);
      state.pendingPhotoDataUrl = dataUrl;
      els.photoModalImg.src = dataUrl;
      els.photoCaptionInput.value = '';
      els.photoModal.classList.remove('hidden');
      setTimeout(() => els.photoCaptionInput.focus(), 60);
    } catch (err) {
      showToast(err.message || 'Photo process nahi hui');
    }
  }

  function closePhotoModal() {
    els.photoModal.classList.add('hidden');
    state.pendingPhotoDataUrl = null;
    els.photoInput.value = '';
  }

  function sendPendingPhoto() {
    if (!state.pendingPhotoDataUrl) return;
    const image = state.pendingPhotoDataUrl;
    const text = els.photoCaptionInput.value.trim();
    const replyId = state.replyTo?.id || null;
    closePhotoModal();
    clearComposerContext();
    playTone('send');

    socket?.emit('send_message', {
      type: 'image',
      image,
      text,
      replyTo: replyId
    }, (res) => {
      if (!res?.ok) showToast(res?.error || 'Photo send nahi hui');
    });
  }

  function openLightbox(src) {
    els.lightboxImg.src = src;
    els.lightboxDownload.href = src;
    els.lightboxModal.classList.remove('hidden');
  }

  // ---------------- Voice Notes ----------------
  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showToast('Is browser mein voice recording supported nahi hai');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenMime = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);

      state.mediaRecorder = recorder;
      state.recordingChunks = [];
      state.recordingCancelled = false;
      state.recordingStartTs = Date.now();

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) state.recordingChunks.push(e.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(state.recordingTimer);
        els.composerRecording.classList.add('hidden');
        els.composerNormal.classList.remove('hidden');

        if (state.recordingCancelled || state.recordingChunks.length === 0) return;

        const durationSec = Math.max(1, Math.round((Date.now() - state.recordingStartTs) / 1000));
        const blob = new Blob(state.recordingChunks, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size > 2.8 * 1024 * 1024) {
          showToast('Voice note bahut bada ho gaya (max ~2 min)');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          playTone('send');
          socket?.emit('send_message', {
            type: 'audio',
            audio: reader.result,
            audioDuration: durationSec,
            replyTo: state.replyTo?.id || null
          }, (res) => {
            if (!res?.ok) showToast(res?.error || 'Voice note send nahi hua');
          });
          clearComposerContext();
        };
        reader.readAsDataURL(blob);
      };

      els.composerNormal.classList.add('hidden');
      els.composerRecording.classList.remove('hidden');
      els.recTimer.textContent = '0:00';
      state.recordingTimer = setInterval(() => {
        const elapsed = Math.floor((Date.now() - state.recordingStartTs) / 1000);
        els.recTimer.textContent = formatDuration(elapsed);
        if (elapsed >= 120) {
          recorder.stop();
        }
      }, 250);

      recorder.start();
    } catch {
      showToast('Mic permission nahi mili 🎤');
    }
  }

  function stopRecording(cancel = false) {
    if (!state.mediaRecorder || state.mediaRecorder.state === 'inactive') return;
    state.recordingCancelled = cancel;
    state.mediaRecorder.stop();
  }

  // ---------------- Search ----------------
  function runSearch(query) {
    document.querySelectorAll('.search-hit').forEach((el) => el.classList.remove('search-hit'));
    state.searchMatches = [];
    state.searchIndex = -1;

    const q = query.trim().toLowerCase();
    if (!q) {
      els.searchCount.textContent = '';
      return;
    }

    state.messages.forEach((m) => {
      if (m.type === 'system' || m.deleted) return;
      if ((m.text || '').toLowerCase().includes(q)) {
        state.searchMatches.push(m.id);
      }
    });

    if (state.searchMatches.length === 0) {
      els.searchCount.textContent = '0';
      return;
    }

    state.searchIndex = state.searchMatches.length - 1;
    highlightSearchMatch();
  }

  function highlightSearchMatch() {
    document.querySelectorAll('.search-hit').forEach((el) => el.classList.remove('search-hit'));
    if (state.searchMatches.length === 0) return;
    const id = state.searchMatches[state.searchIndex];
    els.searchCount.textContent = `${state.searchIndex + 1}/${state.searchMatches.length}`;
    const row = els.messagesList.querySelector(`[data-msg-id="${CSS.escape(id)}"]`);
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row.querySelector('.msg-bubble')?.classList.add('search-hit');
    }
  }

  // ---------------- Join / Leave ----------------
  function showJoinError(msg) {
    if (!msg) {
      els.joinError.classList.add('hidden');
      return;
    }
    els.joinError.textContent = msg;
    els.joinError.classList.remove('hidden');
  }

  async function handleJoinSubmit(e) {
    e.preventDefault();
    showJoinError('');

    const name = els.inputName.value.trim();
    const roomCode = els.inputRoom.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const password = els.inputPassword.value.trim();

    if (name.length < 2) return showJoinError('Apna naam kam se kam 2 letters ka likho.');
    if (!/^[A-Z0-9_-]{3,24}$/.test(roomCode)) {
      return showJoinError('Room code 3–24 letters/numbers ka hona chahiye (e.g. DOST42).');
    }

    state.profile.name = name;
    localStorage.setItem(STORAGE.profile, JSON.stringify(state.profile));
    localStorage.setItem(STORAGE.lastRoom, roomCode);
    els.inputRoom.value = roomCode;

    ensureAudioCtx();
    els.btnJoin.disabled = true;
    const btnSpan = els.btnJoin.querySelector('span');
    btnSpan.textContent = 'Join ho raha hai…';

    let s;
    try {
      s = await initSocket();
    } catch (err) {
      els.btnJoin.disabled = false;
      btnSpan.textContent = 'Chat Shuru Karo';
      return showJoinError(err?.message || 'Connection error! Dobara try karo.');
    }

    s.emit('join_room', {
      roomCode,
      clientId: state.clientId,
      name: state.profile.name,
      avatar: state.profile.avatar,
      color: state.profile.color,
      password
    }, (res) => {
      els.btnJoin.disabled = false;
      btnSpan.textContent = 'Chat Shuru Karo';

      if (!res?.ok) {
        if (res?.needsPassword) {
          els.passwordField.classList.remove('hidden');
          els.inputPassword.focus();
        }
        return showJoinError(res?.error || 'Room join nahi ho paaya.');
      }

      state.roomCode = res.roomCode;
      state.roomPassword = password;
      state.hasPassword = Boolean(res.hasPassword);
      state.messages = res.messages || [];
      state.members = res.members || [];
      state.inRoom = true;
      state.unreadCount = 0;

      // Update URL cleanly so refresh stays on same invite link
      const url = new URL(window.location.href);
      url.searchParams.set('room', state.roomCode);
      window.history.replaceState({}, '', url.toString());

      els.joinScreen.classList.add('hidden');
      els.chatScreen.classList.remove('hidden');
      document.title = `DostChat • ${state.roomCode}`;

      renderAllMessages();
      updateHeader();
      renderMembersPopover();
      markVisibleMessagesSeen();
      els.messageInput.focus();
    });
  }

  function leaveRoom() {
    closePopovers();
    stopTypingNow();
    if (state.activeAudio) {
      state.activeAudio.pause();
      state.activeAudio = null;
    }
    socket?.emit('leave_room');
    state.inRoom = false;
    state.messages = [];
    state.typingUsers.clear();
    clearComposerContext();
    els.chatScreen.classList.add('hidden');
    els.joinScreen.classList.remove('hidden');
    els.searchBar.classList.add('hidden');
    els.searchInput.value = '';
    document.title = 'DostChat — Private Chat for Friends';
  }

  // ---------------- Event Wiring ----------------
  function bindEvents() {
    // Theme toggles
    els.joinThemeToggle.addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));
    els.menuTheme.addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));

    // Accent swatches
    els.accentSwatches.addEventListener('click', (e) => {
      const btn = e.target.closest('.accent-swatch');
      if (btn) applyAccent(btn.dataset.accent);
    });

    // Sound toggle
    els.menuSound.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      localStorage.setItem(STORAGE.sound, state.soundEnabled ? 'on' : 'off');
      updateSoundUI();
      if (state.soundEnabled) playTone('send');
      showToast(state.soundEnabled ? 'Notification sound ON 🔔' : 'Sound muted 🔕');
    });

    // Browser Notifications
    els.menuNotify.addEventListener('click', async () => {
      if (!('Notification' in window)) {
        return showToast('Browser alerts supported nahi hai');
      }
      if (Notification.permission === 'granted') {
        return showToast('Alerts already ON hain ✓');
      }
      const perm = await Notification.requestPermission();
      updateNotifyUI();
      if (perm === 'granted') showToast('Browser alerts ON ho gaye! 🎉');
      else showToast('Alerts blocked hain browser settings mein');
    });

    // Join screen
    els.btnRandomRoom.addEventListener('click', () => {
      els.inputRoom.value = generateRoomCode();
      els.inputRoom.focus();
    });
    els.btnTogglePassword.addEventListener('click', () => {
      els.passwordField.classList.toggle('hidden');
      if (!els.passwordField.classList.contains('hidden')) els.inputPassword.focus();
    });
    els.joinForm.addEventListener('submit', handleJoinSubmit);

    // Header actions
    els.btnLeaveQuick.addEventListener('click', leaveRoom);
    els.btnInvite.addEventListener('click', () => copyText(getInviteUrl(), 'Invite link copy ho gaya! Friend ko bhejo 🔗'));
    els.emptyInviteBtn.addEventListener('click', () => copyText(getInviteUrl(), 'Invite link copy ho gaya! Friend ko bhejo 🔗'));
    els.btnCopyRoomCode.addEventListener('click', () => copyText(state.roomCode, `Room code ${state.roomCode} copy ho gaya!`));

    els.btnRoomInfo.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = els.membersPopover.classList.contains('hidden');
      closePopovers();
      if (willOpen) {
        renderMembersPopover();
        els.membersPopover.classList.remove('hidden');
      }
    });

    els.btnMenuToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = els.menuPopover.classList.contains('hidden');
      closePopovers();
      if (willOpen) els.menuPopover.classList.remove('hidden');
    });

    els.menuCopyWifi.addEventListener('click', async () => {
      closePopovers();
      try {
        const res = await fetch('/api/network-info');
        const data = await res.json();
        const url = data?.addresses?.[0]?.url;
        if (url) {
          copyText(`${url}/?room=${encodeURIComponent(state.roomCode)}`, 'Wi-Fi link copy ho gaya! Phone pe kholo 📶');
        } else {
          copyText(getInviteUrl(), 'Link copy ho gaya!');
        }
      } catch {
        copyText(getInviteUrl(), 'Link copy ho gaya!');
      }
    });

    // Profile modal
    els.menuProfile.addEventListener('click', () => {
      closePopovers();
      const draft = { ...state.profile };
      els.profileNameInput.value = draft.name;
      buildAvatarStudio(els.profileAvatarPicker, els.profileColorPicker, els.profileAvatarPreview, draft);
      els.profileModal.classList.remove('hidden');

      const close = () => els.profileModal.classList.add('hidden');
      els.profileModalClose.onclick = close;
      els.profileModalCancel.onclick = close;
      els.profileModalSave.onclick = () => {
        const newName = els.profileNameInput.value.trim();
        if (newName.length < 2) return showToast('Naam kam se kam 2 letters ka likho');
        state.profile = { name: newName, avatar: draft.avatar, color: draft.color };
        localStorage.setItem(STORAGE.profile, JSON.stringify(state.profile));
        els.inputName.value = newName;
        socket?.emit('update_profile', state.profile);
        close();
        showToast('Profile update ho gayi ✨');
      };
    });

    els.menuClear.addEventListener('click', async () => {
      closePopovers();
      const ok = await confirmDialog({
        title: 'Poori chat clear karein?',
        text: 'Is room ke saare messages dono ke liye delete ho jayenge.',
        okText: 'Clear Chat'
      });
      if (ok) socket?.emit('clear_chat');
    });

    els.menuLeave.addEventListener('click', leaveRoom);

    // Search
    els.btnSearchToggle.addEventListener('click', () => {
      closePopovers();
      const open = els.searchBar.classList.toggle('hidden');
      if (!open) {
        els.searchInput.focus();
      } else {
        els.searchInput.value = '';
        runSearch('');
      }
    });
    els.searchInput.addEventListener('input', () => runSearch(els.searchInput.value));
    els.searchPrev.addEventListener('click', () => {
      if (state.searchMatches.length === 0) return;
      state.searchIndex = (state.searchIndex - 1 + state.searchMatches.length) % state.searchMatches.length;
      highlightSearchMatch();
    });
    els.searchNext.addEventListener('click', () => {
      if (state.searchMatches.length === 0) return;
      state.searchIndex = (state.searchIndex + 1) % state.searchMatches.length;
      highlightSearchMatch();
    });
    els.searchClose.addEventListener('click', () => {
      els.searchBar.classList.add('hidden');
      els.searchInput.value = '';
      runSearch('');
    });

    // Emoji picker
    els.btnEmoji.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = els.emojiPopover.classList.contains('hidden');
      closePopovers();
      if (willOpen) els.emojiPopover.classList.remove('hidden');
    });
    els.emojiPopover.addEventListener('click', (e) => e.stopPropagation());
    els.emojiPopover.querySelectorAll('.emoji-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        els.emojiPopover.querySelectorAll('.emoji-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        renderEmojiCategory(tab.dataset.cat);
      });
    });

    // Composer input
    els.messageInput.addEventListener('beforeinput', (e) => {
      if ((e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') && Date.now() - lastSendTs < 200) {
        e.preventDefault();
      }
    });

    els.messageInput.addEventListener('input', () => {
      if (Date.now() - lastSendTs < 200 && /^[\r\n]+$/.test(els.messageInput.value)) {
        els.messageInput.value = '';
      }
      autoResizeTextarea();
      updateActionButton();
      if (!socket || !state.inRoom) return;
      if (els.messageInput.value.trim()) {
        if (!isCurrentlyTyping) {
          isCurrentlyTyping = true;
          socket.emit('typing', { isTyping: true });
        }
        clearTimeout(typingTimeout);
        typingTimeout = setTimeout(stopTypingNow, 1800);
      } else {
        stopTypingNow();
      }
    });

    els.messageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        lastSendTs = Date.now();
        sendTextMessage();
        setTimeout(() => {
          if (/^[\r\n]+$/.test(els.messageInput.value)) {
            els.messageInput.value = '';
            autoResizeTextarea();
            updateActionButton();
          }
        }, 0);
      } else if (e.key === 'ArrowUp' && !els.messageInput.value && !state.editingId) {
        const lastOwn = [...state.messages].reverse().find(
          (m) => m.type === 'text' && !m.deleted && m.clientId === state.clientId
        );
        if (lastOwn) {
          e.preventDefault();
          startEdit(lastOwn);
        }
      } else if (e.key === 'Escape') {
        clearComposerContext();
        closePopovers();
      }
    });

    els.btnAction.addEventListener('click', () => {
      if (els.messageInput.value.trim() || state.editingId) {
        sendTextMessage();
      } else {
        startRecording();
      }
    });

    els.contextClose.addEventListener('click', () => {
      if (state.editingId) {
        els.messageInput.value = '';
        autoResizeTextarea();
      }
      clearComposerContext();
    });

    // Voice Recording
    els.btnRecCancel.addEventListener('click', () => stopRecording(true));
    els.btnRecSend.addEventListener('click', () => stopRecording(false));

    // Photo Upload, Paste & Drag/Drop
    els.btnPhoto.addEventListener('click', () => els.photoInput.click());
    els.photoInput.addEventListener('change', () => {
      const file = els.photoInput.files?.[0];
      if (file) openPhotoPreview(file);
    });
    els.photoModalClose.addEventListener('click', closePhotoModal);
    els.photoModalCancel.addEventListener('click', closePhotoModal);
    els.photoModalSend.addEventListener('click', sendPendingPhoto);
    els.photoCaptionInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendPendingPhoto();
      }
    });

    // Paste image directly into chat
    window.addEventListener('paste', (e) => {
      if (!state.inRoom) return;
      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            openPhotoPreview(file);
            break;
          }
        }
      }
    });

    // Drag & Drop photo
    let dragCounter = 0;
    const chatApp = document.querySelector('.chat-app');
    chatApp.addEventListener('dragenter', (e) => {
      if (!state.inRoom) return;
      e.preventDefault();
      dragCounter += 1;
      els.dropOverlay.classList.remove('hidden');
    });
    chatApp.addEventListener('dragleave', (e) => {
      if (!state.inRoom) return;
      e.preventDefault();
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) els.dropOverlay.classList.add('hidden');
    });
    chatApp.addEventListener('dragover', (e) => {
      if (state.inRoom) e.preventDefault();
    });
    chatApp.addEventListener('drop', (e) => {
      if (!state.inRoom) return;
      e.preventDefault();
      dragCounter = 0;
      els.dropOverlay.classList.add('hidden');
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        openPhotoPreview(file);
      }
    });

    // Lightbox
    els.lightboxClose.addEventListener('click', () => els.lightboxModal.classList.add('hidden'));
    els.lightboxModal.addEventListener('click', (e) => {
      if (e.target === els.lightboxModal) els.lightboxModal.classList.add('hidden');
    });

    // Scroll tracking & read receipts
    els.messagesArea.addEventListener('scroll', () => {
      const nearBottom = isNearBottom();
      if (nearBottom) {
        state.unreadCount = 0;
        els.scrollBottomBtn.classList.add('hidden');
        markVisibleMessagesSeen();
      } else {
        els.scrollBottomBtn.classList.remove('hidden');
      }
    });
    els.scrollBottomBtn.addEventListener('click', () => scrollToBottom(true));

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.inRoom) {
        markVisibleMessagesSeen();
      }
    });
    window.addEventListener('focus', () => {
      if (state.inRoom) markVisibleMessagesSeen();
    });

    // Close popovers on outside click
    document.addEventListener('click', (e) => {
      if (e.target.closest('.popover') || e.target.closest('.reaction-picker') || e.target.closest('.emoji-popover')) return;
      closePopovers();
    });
  }

  // ---------------- Boot ----------------
  function init() {
    applyTheme(state.theme);
    applyAccent(state.accent);
    updateSoundUI();
    updateNotifyUI();
    initReactionPicker();
    renderEmojiCategory('smileys');

    // Prefill avatar studio & name
    buildAvatarStudio(els.avatarPicker, els.colorPicker, els.avatarPreview, state.profile, () => {
      localStorage.setItem(STORAGE.profile, JSON.stringify(state.profile));
    });
    if (state.profile.name) els.inputName.value = state.profile.name;

    // Check URL ?room=CODE
    const params = new URLSearchParams(window.location.search);
    const urlRoom = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (urlRoom) {
      els.inputRoom.value = urlRoom;
      els.inviteRoomLabel.textContent = urlRoom;
      els.inviteBanner.classList.remove('hidden');
    } else {
      const lastRoom = localStorage.getItem(STORAGE.lastRoom);
      els.inputRoom.value = lastRoom || generateRoomCode();
    }

    // Hide Wi-Fi LAN copy button when hosted on Firebase / Vercel
    if (window.DostChatTransport?.hasFirebaseConfig() || !window.DostChatTransport?.isLocalHost()) {
      els.menuCopyWifi.classList.add('hidden');
    }

    // Warn cleanly if deployed online without Firebase config
    if (!window.DostChatTransport?.hasFirebaseConfig() && !window.DostChatTransport?.isLocalHost()) {
      showJoinError('Setup pending: public/firebase-config.js mein apna free Firebase config paste karo (VERCEL_SETUP.md dekho).');
    }

    bindEvents();
  }

  init();
})();
