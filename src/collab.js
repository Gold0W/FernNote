import * as Y from 'yjs';
import { WebrtcProvider } from 'y-webrtc';
import { IndexeddbPersistence } from 'y-indexeddb';

// F2F: our own relay first, public servers only as fallback so a dead or
// distant public server can never block two friends from finding each other.
export const F2F_RELAY_PORT = 4444;
export const F2F_RELAY_URL = 'ws://127.0.0.1:' + F2F_RELAY_PORT;
export const F2F_RELAY_HEALTH = 'http://127.0.0.1:' + F2F_RELAY_PORT + '/health';
const SIGNALING = [
  F2F_RELAY_URL,
  'wss://signaling.yjs.dev',
  'wss://signaling.yjs.dev',
  'wss://y-webrtc-signaling-eu.herokuapp.com',
  'wss://y-webrtc-signaling-us.herokuapp.com'
];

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

  async ensureOnline(room, opts) {
    const maxConns = (opts && opts.maxConns) || 30;
    const password = (opts && opts.password) || null;
    const iceServers = (opts && opts.iceServers) || null;
    const netKey = room + '|' + maxConns + '|' + (password || '');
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
      signaling: SIGNALING,
      password,
      maxConns,
      filterBcConns: false,
      peerOpts: iceServers ? { config: { iceServers } } : {}
    });
    this.provider.awareness.on('change', this._awarenessHandler);
    try {
      this.provider.on('status', (e) => this.onStatus(!!(e && e.connected)));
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
    try { this.provider.awareness.off('change', this._awarenessHandler); } catch (e) {}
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
