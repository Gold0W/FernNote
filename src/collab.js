import * as Y from 'yjs';
import { WebrtcProvider } from 'y-webrtc';
import { IndexeddbPersistence } from 'y-indexeddb';

// F2F: your own relay is the only introducer. Public community servers are
// intentionally NOT listed: every one we shipped (signaling.yjs.dev, both
// herokuapp servers) is dead, and a dead fallback only makes two friends
// wait on a server that never answers. Remote sync needs ONE shared
// reachable relay — see docs/f2f.md and Settings → Connection → Relay.
export const F2F_RELAY_PORT = 4444;
export const F2F_RELAY_URL = 'ws://127.0.0.1:' + F2F_RELAY_PORT;
export const F2F_RELAY_HEALTH = 'http://127.0.0.1:' + F2F_RELAY_PORT + '/health';
// Back-compat: old imports expect an array. It now holds only the local relay;
// use signalingFor(customUrl) for the live list.
export const SIGNALING = [
  F2F_RELAY_URL
];

// Normalize a user-entered relay address into a ws(s):// URL, or null.
// Accepts "192.168.1.5", "192.168.1.5:4444", "ws://host:4444",
// "wss://relay.example.com", "[::1]:4444", bare "::1". Bare hosts (no
// scheme given) default to port 4444; explicit ws:// without a port also
// defaults to 4444, while wss:// without a port stays on 443 (reverse
// proxy). NOTE: path/query are dropped — the relay only serves / and
// /health at the root, so subpath proxies are not supported (see docs/f2f.md).
export function normalizeRelayUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) {
    s = s.replace(/^http/i, 'ws');
  }
  const hadScheme = /^(wss?:\/\/)/i.test(s);
  if (!hadScheme) {
    // Bare IPv6 ("::1", "2001:db8::1") needs brackets for URL parsing.
    // A trailing :digits is only a port when the part before it has NO
    // other colon (hostname:port); inside an address with colons it is a
    // hextet, so bracket the whole thing instead.
    if (/:/.test(s) && !/^\[/.test(s)) {
      const m = s.match(/^(.*):(\d+)$/);
      // Single colon = hostname/IP plus port: leave it alone. Anything
      // else with colons is a bare IPv6 address (a trailing :digits there
      // is a hextet, not a port) and needs brackets.
      if (!(m && !/:/.test(m[1]))) s = '[' + s + ']';
    }
    s = 'ws://' + s;
  }
  try {
    const u = new URL(s);
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null;
    const host = (u.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    // Unspecified addresses can never be a relay someone else reaches.
    if (!host || host === '0.0.0.0' || host === '::' || host === '::ffff:0.0.0.0') return null;
    // Plain ws defaults to our relay port; secure wss defaults to 443
    // (reverse proxy) unless the user gave an explicit port.
    if (!u.port && (u.protocol === 'ws:' )) u.port = String(F2F_RELAY_PORT);
    u.pathname = '/';
    u.search = '';
    u.hash = '';
    return u.toString().replace(/\/$/, '');
  } catch (e) {
    return null;
  }
}

// Live signaling list: shared relay first (if set and valid), local relay
// always last so same-machine windows keep working with zero config.
export function signalingFor(customUrl) {
  const norm = normalizeRelayUrl(customUrl);
  if (norm && norm !== F2F_RELAY_URL) return [norm, F2F_RELAY_URL];
  return [F2F_RELAY_URL];
}

// Health-check URL for a given relay ws(s) URL (http counterpart of /health).
export function healthFor(wsUrl) {
  const norm = normalizeRelayUrl(wsUrl) || F2F_RELAY_URL;
  try {
    const u = new URL(norm);
    u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
    u.pathname = '/health';
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch (e) {
    return F2F_RELAY_HEALTH;
  }
}

export const MUTED_COLORS = [
  '#9a9a94', '#b39a63', '#6fae9f', '#b08396',
  '#8aa872', '#b08d5f', '#7d9cc4', '#b5a06a'
];

export function colorFor(name) {
  let h = 0;
  const s = String(name || '?');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return MUTED_COLORS[h % MUTED_COLORS.length];
}

/**
 * One shared live session for the whole app.
 * Owns a single Y.Doc (one fragment per note) + optional network attachment.
 * Offline the doc still works locally; attaching syncs it with the room.
 */
export class CollabSession {
  constructor({ displayName, color, avatar, deviceId, onPeers, onStatus }) {
    this.ydoc = new Y.Doc();
    this.provider = null;
    this.persist = null;
    this.room = null;
    this._synced = null;
    this.displayName = displayName || 'user';
    this.color = color || colorFor(displayName);
    this.avatar = avatar || null;
    this.deviceId = deviceId || null;
    this.hostClaim = null;
    this.openNote = null;
    this.statsNote = null;
    this.stats = null;
    this.onPeers = onPeers || (() => {});
    this.onStatus = onStatus || (() => {});
    this.peers = [{ name: this.displayName, color: this.color, avatar: this.avatar, openNote: null, deviceId: this.deviceId, self: true }];
    this._awarenessHandler = () => this._emitPeers();
  }

  get online() {
    return !!this.provider;
  }

  fragmentFor(noteId) {
    return this.ydoc.getXmlFragment('note:' + noteId);
  }

  whenSynced() {
    if (!this.persist) return Promise.resolve();
    return this._synced || Promise.resolve();
  }

  // Wait until the WebRTC mesh reports this room synced with all peers
  // (or a short timeout). Resolves true fast when already synced; the
  // timeout keeps note-opening snappy when alone or mid-handshake.
  // NOTE: provider.room is singular (not .rooms) and starts unsynced, so
  // there is no zero-wait path — just a short one.
  whenProviderSynced(timeoutMs) {
    if (!this.provider) return Promise.resolve(false);
    const want = 'plainnotes-' + this.room;
    const ready = () => {
      try {
        const r = this.provider.room;
        return !!(r && r.name === want && r.synced);
      } catch (e) {
        return false;
      }
    };
    if (ready()) return Promise.resolve(true);
    const wait = Math.max(200, Math.min(900, timeoutMs || 600));
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        try { if (this.provider && this.provider.off) this.provider.off('synced', onSync); } catch (e) {}
        resolve(v);
      };
      const onSync = (e) => { if ((e && e.synced) || ready()) finish(true); };
      try {
        this.provider.on('synced', onSync);
      } catch (e) {
        finish(false);
        return;
      }
      if (ready()) { finish(true); return; }
      setTimeout(() => finish(ready()), wait);
    });
  }

  // Yjs-level undo for the open note's fragment (ProseMirror history is
  // disabled under Collaboration, so without this Ctrl+Z does nothing).
  attachUndo(frag) {
    this.detachUndo();
    try {
      this.undoManager = new Y.UndoManager(frag, { captureTimeout: 500 });
    } catch (e) {
      this.undoManager = null;
    }
  }
  detachUndo() {
    try { if (this.undoManager) this.undoManager.destroy(); } catch (e) {}
    this.undoManager = null;
  }
  undoNote() {
    try { if (this.undoManager) this.undoManager.undo(); } catch (e) {}
  }
  redoNote() {
    try { if (this.undoManager) this.undoManager.redo(); } catch (e) {}
  }

  async ensureOnline(room, opts) {
    const maxConns = (opts && opts.maxConns) || 30;
    const password = (opts && opts.password) || null;
    const iceServers = (opts && opts.iceServers) || null;
    const signaling = (opts && Array.isArray(opts.signaling) && opts.signaling.length > 0)
      ? opts.signaling
      : signalingFor(null);
    const netKey = room + '|' + maxConns + '|' + (password || '') + '|' + signaling.join(',') + '|' + JSON.stringify(iceServers || null);
    if (this.provider && this.room === room && this._netKey === netKey) return;
    this._netKey = netKey;
    this._teardownNet();
    this.room = room;
    const roomKey = 'plainnotes-' + room;
    this.persist = new IndexeddbPersistence(roomKey, this.ydoc);
    this._synced = new Promise((resolve) => {
      const t = setTimeout(resolve, 1500);
      this.persist.on('synced', () => { clearTimeout(t); resolve(); });
    });
    this.provider = new WebrtcProvider(roomKey, this.ydoc, {
      signaling,
      password,
      maxConns,
      filterBcConns: false,
      peerOpts: iceServers ? { config: { iceServers } } : {}
    });
    this.provider.awareness.on('change', this._awarenessHandler);
    this._statusHandler = (e) => this.onStatus(!!(e && e.connected));
    try {
      this.provider.on('status', this._statusHandler);
    } catch (err) { /* older builds */ }
    this._pushIdentity();
    this._emitPeers();
  }

  goOffline() {
    this._teardownNet();
    this.onStatus(false);
    this._emitPeers();
  }

  _teardownNet() {
    this.detachUndo();
    try { this.provider.awareness.off('change', this._awarenessHandler); } catch (e) {}
    try { if (this._statusHandler && this.provider.off) this.provider.off('status', this._statusHandler); } catch (e) {}
    this._statusHandler = null;
    try { this.provider.disconnect(); } catch (e) {}
    try { this.provider.destroy(); } catch (e) {}
    try { this.persist.destroy(); } catch (e) {}
    this.provider = null;
    this.persist = null;
    this._synced = null;
  }

  setOpenNote(id) {
    this.openNote = id || null;
    this._pushIdentity();
    this._emitPeers();
  }

  setHostClaim(roomKey) {
    this.hostClaim = roomKey || null;
    this._pushIdentity();
  }

  setStats(noteId, stats) {
    this.statsNote = noteId || null;
    this.stats = stats ? { w: stats.w | 0, p: stats.p | 0, t: stats.t | 0, e: stats.e | 0 } : null;
    this._pushIdentity();
  }

  setIdentity({ name, color, avatar }) {
    if (name !== undefined) this.displayName = name;
    if (color !== undefined) this.color = color;
    if (avatar !== undefined) this.avatar = avatar;
    this._pushIdentity();
    this._emitPeers();
  }

  _pushIdentity() {
    if (!this.provider) return;
    try {
      this.provider.awareness.setLocalStateField('user', {
        name: this.displayName,
        color: this.color,
        avatar: this.avatar || null,
        openNote: this.openNote || null,
        deviceId: this.deviceId || null,
        statsNote: this.statsNote || null,
        stats: this.stats || null,
        hostClaim: this.hostClaim || null
      });
    } catch (e) { /* ignore */ }
  }

  _emitPeers() {
    try {
      if (!this.provider) {
        this.peers = [{ name: this.displayName, color: this.color, avatar: this.avatar, openNote: this.openNote || null, deviceId: this.deviceId || null, statsNote: this.statsNote || null, stats: this.stats || null, self: true }];
      } else {
        const states = Array.from(this.provider.awareness.getStates().values());
        const seen = new Set();
        const list = [{ name: this.displayName, color: this.color, avatar: this.avatar, openNote: this.openNote || null, deviceId: this.deviceId || null, statsNote: this.statsNote || null, stats: this.stats || null, self: true }];
        seen.add(this.displayName + this.color);
        for (const s of states) {
          const u = s && s.user;
          if (!u || !u.name) continue;
          const k = u.name + (u.color || '');
          if (seen.has(k)) continue;
          seen.add(k);
          if (u.name === this.displayName && u.color === this.color) continue;
          list.push({ name: u.name, color: u.color || '#999', avatar: u.avatar || null, openNote: u.openNote || null, deviceId: u.deviceId || null, statsNote: u.statsNote || null, stats: u.stats || null, self: false });
        }
        this.peers = list;
      }
    } catch (e) {
      this.peers = [{ name: this.displayName, color: this.color, avatar: this.avatar, openNote: this.openNote || null, deviceId: this.deviceId || null, statsNote: this.statsNote || null, stats: this.stats || null, self: true }];
    }
    this.onPeers(this.peers);
  }

  getAwarenessUsers() {
    if (!this.provider) return [];
    try {
      return Array.from(this.provider.awareness.getStates().values())
        .map((s) => s && s.user)
        .filter((u) => u && u.name);
    } catch (e) {
      return [];
    }
  }

  destroy() {
    this._teardownNet();
    try { this.ydoc.destroy(); } catch (e) {}
  }
}
