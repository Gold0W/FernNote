import { Editor, Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { lowlight } from './highlight.js';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCursor from '@tiptap/extension-collaboration-cursor';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import CharacterCount from '@tiptap/extension-character-count';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import TextStyle from '@tiptap/extension-text-style';
import FontFamily from '@tiptap/extension-font-family';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import * as Y from 'yjs';
import { CollabSession, colorFor, MUTED_COLORS, F2F_RELAY_HEALTH, F2F_RELAY_URL, signalingFor, normalizeRelayUrl, healthFor } from './collab.js';
import { startTutorial } from './tutorial.js';
import { loadProjects, saveProjects, saveProjectsSync, loadActiveProjectId, saveActiveProjectId, saveActiveProjectIdSync, loadLegacy, loadSettings, saveSettings } from './storage.js';

const $ = (id) => document.getElementById(id);
const WORDS = ['oak','river','pine','cloud','stone','field','maple','brook','hill','grove','cedar','meadow','birch','creek','aspen','willow','moss','fern','cliff','dune','elm','spruce','wren','finch','lark','reed','pond','trail','vale','ridge'];
const OLD_NAME_KEY = 'plainnotes.name';

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function genCode() {
  const pick = () => WORDS[Math.floor(Math.random() * WORDS.length)];
  return `${pick()}-${pick()}-${Math.floor(10 + Math.random() * 90)}`;
}
// F2F room secret: 128 bits, base64url, shared inside the invite (code.secret).
function genSecret() {
  const b = new Uint8Array(16);
  try {
    window.crypto.getRandomValues(b);
  } catch (e) {
    for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  }
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// Connection options for the current project: cap + room password + relay list.
// Both friends must share ONE reachable relay: the shared address (if set)
// comes first, the local relay last so same-machine windows keep working.
function netOpts() {
  const p = activeProject();
  return {
    maxConns: settings.maxPeers,
    password: (p && p.roomKey) || null,
    signaling: signalingFor(settings && settings.relayUrl)
  };
}
function activeRelayUrl() {
  return normalizeRelayUrl(settings && settings.relayUrl) || F2F_RELAY_URL;
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function cleanFolder(name) {
  return (name || '').trim().replace(/[\\/:*?"<>|]/g, '').slice(0, 40);
}
function hasNeutralino() {
  return typeof window.Neutralino !== 'undefined';
}

let notes = [];
let openTabs = [];
let collapsed = new Set();
let projects = [];
let activeProjectId = null;
let activeId = null;
let renamingFolder = null; // folder name currently being renamed inline in the tree
let editor = null;
let session = null;
// Split view: a second note beside the open one, same Y.Doc, own undo.
let splitId = null;
let splitEditor = null;
let splitUndo = null;
let focusedPane = 'main';
let saveTimer = null;
let titleTreeTimer = null; // tree refresh lags title typing by a beat so typing stays smooth
let openNoteSeq = 0; // generation guard: a slow open never renders over a newer one
let live = false;
let settings = { name: 'user', color: 'auto', avatar: null, autoStart: false, room: null };
// Multi-select: kind is 'notes' | 'folders' | null. Files and folders never mix.
let selection = { kind: null, ids: [] };
let anchor = null; // { kind, id }
let viewFolders = [];
let viewNotes = {}; // folder -> [note ids in display order]
let folderOrder = []; // manual folder ordering for the active project
let noteViewers = {}; // noteId -> [{name,color,avatar}] live collaborators

function myColor() {
  return settings.color && settings.color !== 'auto' ? settings.color : colorFor(settings.name);
}
function folderOf(n) {
  // Empty string = ungrouped note, shown at the top level in plain sight.
  return cleanFolder(n.folder || '');
}
function activeProject() {
  return projects.find((p) => p.id === activeProjectId) || null;
}
function activeNote() {
  return notes.find((n) => n.id === activeId) || null;
}
function byId(id) {
  return notes.find((n) => n.id === id) || null;
}
function sortedNotes() {
  return notes.slice().sort((a, b) => b.updatedAt - a.updatedAt);
}

// Nodes fully inside a range (used to protect code blocks from deletion).
function codeBlocksInRange(state, from, to) {
  const found = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'codeBlock' && pos >= from && pos + node.nodeSize <= to) {
      found.push({ node, pos });
    }
  });
  return found;
}

let toastTimer = null;
let lastToast = 0;
function flashNote(text, force, ms) {
  const now = Date.now();
  if (!force && now - lastToast < 3000) return;
  lastToast = now;
  let el = $('noticeToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'noticeToast';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2600);
}

// Right-click menu for a code block: copy, or remove (with line-count guard).
function codeBlockMenu(view, blockPos, text, x, y) {
  const lines = text.split('\n').length;
  return [
    { label: 'Copy code', action: () => {
      try {
        const p = navigator.clipboard ? navigator.clipboard.writeText(text) : null;
        if (p && p.catch) p.catch(() => {});
      } catch (e) { /* clipboard unavailable */ }
    }},
    { label: 'Remove code block', danger: true, action: () => confirmRemoveCodeBlock(view, blockPos, lines, x, y) }
  ];
}
function confirmRemoveCodeBlock(view, blockPos, lines, x, y) {
  const warnOn = Math.max(1, Number((settings.code && settings.code.warnLines) || 10));
  const enabled = !settings.code || settings.code.warn !== false;
  if (!enabled || lines < warnOn) {
    removeCodeBlock(view, blockPos);
    return;
  }
  showMenu(x == null ? window.innerWidth / 2 : x, y == null ? 200 : y, [
    { header: `${lines}-line code block` },
    { label: 'Delete anyway', danger: true, action: () => removeCodeBlock(view, blockPos) },
    { label: 'Keep it', action: () => {} }
  ]);
}
function removeCodeBlock(view, blockPos) {
  let node = null;
  try { node = view.state.doc.nodeAt(blockPos); } catch (e) { return; }
  if (!node || node.type.name !== 'codeBlock') return;
  view.dispatch(view.state.tr.delete(blockPos, blockPos + node.nodeSize));
  view.focus();
}

// ---------- persistence ----------
function syncProjectState() {
  const p = activeProject();
  if (p) { p.notes = notes; p.tabs = openTabs; p.collapsed = [...collapsed]; p.folderOrder = folderOrder.slice(); p.lbSelf = lbSelf; }
}
async function persist() {
  const sv = $('saved');
  if (sv) sv.textContent = 'saving…';
  syncProjectState();
  // Quiet auto-snapshot for version history: at most one per note per gap, skips identical text.
  try { if (activeId) snapshotNote(activeId, false); } catch (e) { /* history is best-effort */ }
  let ok = false;
  try {
    ok = (await saveProjects(projects)) && (await saveActiveProjectId(activeProjectId));
  } catch (e) {
    ok = false;
  }
  if (!ok) {
    if (sv) sv.textContent = 'save failed — disk full?';
    flashNote('Could not save — storage is full or blocked. Free space, then Ctrl+S.', true);
    return false;
  }
  if (sv) sv.textContent = 'saved ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  return true;
}
function persistSync() {
  flushCurrent();
  syncProjectState();
  saveProjectsSync(projects);
  saveActiveProjectIdSync(activeProjectId);
}
function schedulePersist() {
  const sv = $('saved');
  if (sv) sv.textContent = 'editing…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 700);
}
async function persistSettings() {
  await saveSettings(settings);
}
// ---------- backup / restore (temp files on the laptop, browser slot fallback) ----------
async function backupNow(silent) {
  try {
    const payload = JSON.stringify({ v: 1, savedAt: Date.now(), app: appVersion(), projects, activeProjectId, settings });
    if (hasNeutralino()) {
      const NL = window.Neutralino;
      const tmp = await NL.os.getPath('temp');
      const sep = tmp.indexOf('\\') >= 0 ? '\\' : '/';
      const dir = tmp + sep + 'plainnotes-backup';
      try { await NL.filesystem.createDirectory(dir); } catch (e) { /* exists */ }
      const d = new Date();
      const pad = (x) => String(x).padStart(2, '0');
      const file = dir + sep + 'backup-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '.json';
      await NL.filesystem.writeFile(file, payload);
      try {
        const list = await NL.filesystem.readDirectory(dir);
        const files = (Array.isArray(list) ? list : [])
          .map((e) => (typeof e === 'string' ? e : (e && e.entry)) || '')
          .filter((n) => /^backup-.*\.json$/.test(n)).sort();
        while (files.length > 5) {
          const old = files.shift();
          try { await NL.filesystem.remove(dir + sep + old); } catch (e) { break; }
        }
      } catch (e) { /* pruning is best-effort */ }
      settings.lastBackupAt = Date.now();
      settings.lastBackupPath = file;
      try { await persistSettings(); } catch (e) { /* best-effort */ }
      return file;
    }
    try { localStorage.setItem('plainnotes-backup-v1', payload); } catch (e) { return null; }
    settings.lastBackupAt = Date.now();
    settings.lastBackupPath = 'this browser';
    try { await persistSettings(); } catch (e) { /* best-effort */ }
    return 'browser';
  } catch (e) {
    if (!silent) flashNote('Backup failed — storage blocked?', true);
    return null;
  }
}
async function restoreBackupFlow() {
  let raw = null, where = '';
  if (hasNeutralino()) {
    try {
      const NL = window.Neutralino;
      const tmp = await NL.os.getPath('temp');
      const sep = tmp.indexOf('\\') >= 0 ? '\\' : '/';
      const dir = tmp + sep + 'plainnotes-backup';
      const list = await NL.filesystem.readDirectory(dir);
      const files = (Array.isArray(list) ? list : [])
        .map((e) => (typeof e === 'string' ? e : (e && e.entry)) || '')
        .filter((n) => /^backup-.*\.json$/.test(n)).sort();
      if (files.length === 0) { flashNote('No backup found on this laptop', true); return; }
      const file = dir + sep + files[files.length - 1];
      raw = await NL.filesystem.readFile(file);
      where = file;
    } catch (e) {
      flashNote('No backup found on this laptop', true);
      return;
    }
  } else {
    try { raw = localStorage.getItem('plainnotes-backup-v1'); } catch (e) { raw = null; }
    if (!raw) { flashNote('No backup found in this browser', true); return; }
    where = 'this browser';
  }
  let b = null;
  try { b = JSON.parse(raw); } catch (e) { flashNote('Backup is damaged — cannot restore', true); return; }
  if (!b || !Array.isArray(b.projects)) { flashNote('Backup is damaged — cannot restore', true); return; }
  await backupNow(true); // safety copy of right now first — nothing is truly lost
  const when = b.savedAt ? new Date(b.savedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown time';
  const go = await confirmDialog({
    title: 'Restore backup?',
    body: `Replace everything with the copy from ${when}? A safety copy of right now was just saved.`,
    ok: 'Restore'
  });
  if (!go) return;
  try {
    const keepDevice = settings.deviceId;
    projects = b.projects;
    activeProjectId = b.activeProjectId || (projects[0] && projects[0].id);
    settings = Object.assign({}, b.settings, { deviceId: keepDevice });
    await saveProjects(projects);
    await saveActiveProjectId(activeProjectId);
    await persistSettings();
    window.location.reload();
  } catch (e) {
    flashNote('Restore failed — your notes were not touched', true);
  }
}
function pushIdentity() {
  if (!session) return;
  session.setIdentity({ name: settings.name, color: myColor(), avatar: settings.avatar });
}
function renderRoom() {
  const p = activeProject();
  $('rbRoomCode').textContent = (p && p.room) || '—';
}
function flushCurrent() {
  const n = activeNote();
  if (n && editor) {
    try { n.html = editor.getHTML(); n.updatedAt = Date.now(); } catch (e) { /* torn down */ }
  }
  if (splitId && splitEditor) {
    try {
      const s = byId(splitId);
      if (s) { s.html = splitEditor.getHTML(); s.updatedAt = Date.now(); }
    } catch (e) { /* torn down */ }
  }
}

// ---------- tabs ----------
function renderTabs() {
  const box = $('tabs');
  box.innerHTML = '';
  const ordered = openTabs.map(byId).filter(Boolean);
  for (const n of ordered) {
    const t = document.createElement('div');
    t.className = 'tab' + (n.id === activeId ? ' active' : '');
    t.title = folderOf(n) + ' / ' + (n.title || 'Untitled');
    t.innerHTML = `<span>${esc(n.title || 'Untitled')}</span><button class="x" title="Close tab">×</button>`;
    t.addEventListener('click', (e) => {
      if (e.target.classList.contains('x')) return;
      openNote(n.id);
    });
    t.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showMenu(e.clientX, e.clientY, tabMenu(n.id));
    });
    t.draggable = true;
    t.addEventListener('dragstart', (e) => startRowDrag(e, 'tab', n.id, t));
    t.addEventListener('dragover', (e) => {
      if (!dragPayload || dragPayload.kind !== 'tab' || dragPayload.id === n.id) return;
      e.preventDefault();
      e.stopPropagation();
      try { e.dataTransfer.dropEffect = 'move'; } catch (err) { /* ignore */ }
      clearDropMarks();
      const r = t.getBoundingClientRect();
      const before = e.clientX < r.left + r.width / 2;
      t.classList.add(before ? 'drop-before' : 'drop-after');
      t._dropPos = before ? 'before' : 'after';
    });
    t.addEventListener('dragleave', () => { t.classList.remove('drop-before', 'drop-after'); });
    t.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const dd = t._dropPos || 'after';
      const payload = dragPayload;
      clearDropMarks();
      dragPayload = null;
      if (!payload || payload.kind !== 'tab') return;
      const arr = openTabs.filter((x) => x !== payload.id && byId(x));
      const at = Math.max(0, arr.indexOf(n.id) + (dd === 'after' ? 1 : 0));
      arr.splice(at, 0, payload.id);
      openTabs = arr;
      persist();
      renderTabs();
    });
    t.querySelector('.x').addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(n.id);
    });
    box.appendChild(t);
  }
}

async function closeTab(id) {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  openTabs = openTabs.filter((x) => x !== id && byId(x));
  if (activeId === id) {
    if (openTabs.length > 0) await openNote(openTabs[openTabs.length - 1]);
    else await showEmpty();
  } else {
    renderTree();
    persist();
  }
}

// ---------- selection (shift = range, ctrl = toggle, files XOR folders) ----------
function isSelected(kind, id) {
  return selection.kind === kind && selection.ids.includes(id);
}
function clearSelection() {
  selection = { kind: null, ids: [] };
  anchor = null;
}
// Explorer clipboard: Copy/Cut notes or folders, Paste into a folder.
// Internal only (never touches the OS clipboard): Ctrl+C / Ctrl+X / Ctrl+V,
// right-click menus, and the sidebar background menu.
let clipBoard = null; // { kind:'notes'|'folders', ids:[], cut:boolean }
function copyExplorerSelection(cut) {
  if (!selection.kind || selection.ids.length === 0) { flashNote('Select a note or folder first', true); return; }
  clipBoard = { kind: selection.kind, ids: selection.ids.slice(), cut: !!cut };
  flashNote((cut ? 'Cut ' : 'Copied ') + selection.ids.length + ' ' + selection.kind, true);
}
function defaultPasteFolder() {
  if (selection.kind === 'folders' && selection.ids.length === 1) return selection.ids[0];
  const n = activeNote();
  if (n) return folderOf(n);
  return '';
}
async function pasteExplorerInto(targetFolder) {
  const cb = clipBoard;
  if (!cb || !cb.ids.length) { flashNote('Nothing to paste — Copy something first', true); return; }
  const dest = cleanFolder(targetFolder || '');
  if (cb.kind === 'notes') {
    const ids = cb.ids.map(String).filter((id) => byId(id));
    if (ids.length === 0) { flashNote('Those notes are gone', true); return; }
    if (cb.cut) {
      const before = orderSnapshot();
      for (const id of ids) {
        const n = byId(id);
        if (n) { n.folder = dest === '' ? null : dest; n.updatedAt = Date.now(); }
      }
      renumberFolder(dest);
      const touched = new Set(ids.map((id) => folderOf(byId(id) || {})));
      for (const f of touched) if (f !== dest) renumberFolder(f);
      selection = { kind: 'notes', ids: ids.slice() };
      anchor = { kind: 'notes', id: ids[ids.length - 1] };
      clipBoard = null;
      await persist();
      renderTree();
      pushMoveHistory('paste notes', before, orderSnapshot());
      flashNote(ids.length === 1 ? 'Note moved' : ids.length + ' notes moved', true);
    } else {
      const made = [];
      for (const id of ids) {
        const src = byId(id);
        if (!src) continue;
        const copy = snapNote(src);
        copy.id = uid();
        copy.folder = dest === '' ? null : dest;
        copy.updatedAt = Date.now();
        notes.push(copy);
        made.push(copy.id);
      }
      if (dest) collapsed.delete(dest);
      renumberFolder(dest);
      selection = { kind: 'notes', ids: made.slice() };
      anchor = made.length ? { kind: 'notes', id: made[made.length - 1] } : null;
      await persist();
      renderTree();
      if (made.length) {
        const snaps = made.map((id) => snapNote(byId(id)));
        pushHistory({
          label: 'paste notes',
          undo: async () => { await removeNotes(snaps.map((s) => s.id)); return true; },
          redo: async () => {
            for (const s of snaps) if (!byId(s.id)) notes.push(snapNote(s));
            selection = { kind: 'notes', ids: snaps.map((s) => s.id) };
            anchor = { kind: 'notes', id: snaps[snaps.length - 1].id };
            await persist();
            renderTree();
            return true;
          }
        });
      }
      flashNote(made.length === 1 ? 'Note pasted' : made.length + ' notes pasted', true);
    }
  } else {
    // Folders are flat labels: copy duplicates (with " copy"), cut-into-folder moves contents.
    const names = cb.ids.map(String).filter((f) => f);
    if (names.length === 0) { flashNote('Those folders are gone', true); return; }
    if (cb.cut) {
      const before = orderSnapshot();
      const p = activeProject();
      for (const f of names) {
        for (const n of notes) if (folderOf(n) === f) { n.folder = dest === '' ? null : dest; n.updatedAt = Date.now(); }
        if (p && Array.isArray(p.folders)) p.folders = p.folders.filter((x) => x !== f);
        folderOrder = folderOrder.filter((x) => x !== f);
        collapsed.delete(f);
        try {
          if (p && p.folderColors && p.folderColors[f]) delete p.folderColors[f];
          if (p && p.sorts && p.sorts[f] !== undefined) delete p.sorts[f];
        } catch (e) { /* decorative */ }
      }
      if (dest) collapsed.delete(dest);
      selection = { kind: 'folders', ids: dest ? [dest] : [] };
      anchor = dest ? { kind: 'folders', id: dest } : null;
      clipBoard = null;
      await persist();
      renderTree();
      pushMoveHistory('paste folders', before, orderSnapshot());
      flashNote('Folder contents moved', true);
    } else {
      const p = activeProject();
      const newNames = [];
      for (const f of names) {
        const taken = new Set([...notes.map((n) => folderOf(n)).filter(Boolean), ...((p && p.folders) || [])]);
        let nm = f + ' copy';
        let k = 2;
        while (taken.has(nm)) nm = f + ' copy ' + (k++);
        if (p) {
          if (!Array.isArray(p.folders)) p.folders = [];
          p.folders.push(nm);
          try {
            if (p.folderColors && p.folderColors[f]) p.folderColors[nm] = p.folderColors[f];
            if (p.sorts && p.sorts[f] !== undefined) p.sorts[nm] = p.sorts[f];
          } catch (e) { /* decorative */ }
        }
        if (!folderOrder.includes(nm)) folderOrder.push(nm);
        for (const n of notes.filter((x) => folderOf(x) === f)) {
          const copy = snapNote(n);
          copy.id = uid();
          copy.folder = nm;
          copy.updatedAt = Date.now();
          notes.push(copy);
        }
        taken.add(nm);
        newNames.push(nm);
      }
      selection = { kind: 'folders', ids: newNames.slice() };
      anchor = newNames.length ? { kind: 'folders', id: newNames[0] } : null;
      await persist();
      renderTree();
      flashNote(newNames.length === 1 ? `Folder duplicated as "${newNames[0]}"` : newNames.length + ' folders duplicated', true);
    }
  }
}
function toggleSelect(kind, id) {
  if (selection.kind !== kind) {
    selection = { kind, ids: [id] };
    anchor = { kind, id };
  } else if (selection.ids.includes(id)) {
    selection.ids = selection.ids.filter((x) => x !== id);
    if (selection.ids.length === 0) selection.kind = null;
    // A deselected anchor must die with the selection: otherwise a later
    // Shift-click resurrects a note already removed (over-delete).
    anchor = selection.kind === kind && selection.ids.length > 0
      ? { kind, id: selection.ids[selection.ids.length - 1] }
      : null;
  } else {
    selection.ids.push(id);
    if (!anchor || anchor.kind !== kind) anchor = { kind, id };
  }
  renderTree();
}
function rangeSelect(kind, id) {
  const order = kind === 'notes'
    ? (viewNotes[folderOf(byId(id))] || [])
    : viewFolders;
  const a = anchor && anchor.kind === kind ? anchor.id : null;
  if (!a || !order.includes(a) || !order.includes(id)) {
    // No valid anchor: collapse to a single selection.
    selection = { kind, ids: [id] };
    anchor = { kind, id };
    renderTree();
    return;
  }
  const lo = Math.min(order.indexOf(a), order.indexOf(id));
  const hi = Math.max(order.indexOf(a), order.indexOf(id));
  selection = { kind, ids: order.slice(lo, hi + 1) };
  renderTree();
}

// ---------- context menu + note actions ----------
const DOC_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/></svg>';

function hideMenu() {
  const ctx = $('ctx');
  if (ctx) ctx.classList.add('hidden');
  document.querySelectorAll('.ctx-sub').forEach((s) => s.remove());
}
function openSubMenu(anchorBtn, children, x) {
  document.querySelectorAll('.ctx-sub').forEach((s) => s.remove());
  const sub = document.createElement('div');
  sub.className = 'ctx-sub';
  for (const it of children) {
    if (it.sep) { const s = document.createElement('div'); s.className = 'ctx-sep'; sub.appendChild(s); continue; }
    if (it.header) { const h = document.createElement('div'); h.className = 'ctx-header'; h.textContent = it.header; sub.appendChild(h); continue; }
    const b = document.createElement('button');
    b.className = 'ctx-item' + (it.danger ? ' danger' : '');
    b.textContent = it.label;
    b.addEventListener('click', () => { hideMenu(); it.action(x, 0); });
    sub.appendChild(b);
  }
  document.body.appendChild(sub);
  const w = sub.offsetWidth, h = sub.offsetHeight;
  const r = anchorBtn.getBoundingClientRect();
  sub.style.left = Math.max(8, Math.min(r.right + 2, window.innerWidth - w - 8)) + 'px';
  sub.style.top = Math.max(8, Math.min(r.top - 4, window.innerHeight - h - 8)) + 'px';
}
function showMenu(x, y, items) {
  const ctx = $('ctx');
  ctx.innerHTML = '';
  document.querySelectorAll('.ctx-sub').forEach((s) => s.remove());
  for (const it of items) {
    if (it.sep) { const s = document.createElement('div'); s.className = 'ctx-sep'; ctx.appendChild(s); continue; }
    if (it.header) { const h = document.createElement('div'); h.className = 'ctx-header'; h.textContent = it.header; ctx.appendChild(h); continue; }
    const b = document.createElement('button');
    b.className = 'ctx-item' + (it.danger ? ' danger' : '') + (it.children ? ' has-sub' : '');
    b.textContent = it.label;
    if (it.children) {
      const arrow = document.createElement('span');
      arrow.className = 'ctx-arrow';
      arrow.textContent = '▸';
      b.appendChild(arrow);
      b.addEventListener('mouseenter', () => openSubMenu(b, it.children, x));
    }
    b.addEventListener('click', () => { if (it.children) return; hideMenu(); it.action(x, y); });
    ctx.appendChild(b);
  }
  ctx.classList.remove('hidden');
  const w = ctx.offsetWidth, h = ctx.offsetHeight;
  ctx.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + 'px';
  ctx.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 8)) + 'px';
}

async function showEmpty() {
  flushCurrent();
  destroyLive();
  closeSplit();
  activeId = null;
  if (session) session.setOpenNote(null);
  openTabs = [];
  clearSelection();
  $('docTitle').value = '';
  sizeDocTitle();
  $('paper').classList.add('hidden');
  $('emptyState').classList.remove('hidden');
  document.body.classList.add('no-note');
  renderTree();
  persist();
}

// ---------- app-level undo for files + folders (Ctrl+Z / Ctrl+Y) ----------
// Editor text keeps its own (TipTap) undo; this stack covers note and
// folder operations: create/delete note, delete/rename/create folder.
// New actions clear the redo stack. Runners suspend recording so
// undo/redo never record themselves.
let undoStack = [];
let redoStack = [];
let historySuspended = false;
function pushHistory(entry) {
  if (historySuspended) return;
  entry.projectId = activeProjectId;
  entry.projectName = (activeProject() || {}).name || 'project';
  undoStack.push(entry);
  if (undoStack.length > 100) undoStack.shift();
  redoStack = [];
}
// History entries belong to the project that was active when recorded.
// Undo/redo re-routes to that project first so snapshots never leak
// into another project's note list.
async function ensureEntryProject(e, verb) {
  if (e.projectId === activeProjectId) return true;
  if (!projects.some((p) => p.id === e.projectId)) {
    flashNote(`That change was in the deleted project "${e.projectName || 'project'}" — nothing to ${verb}`, true);
    return false;
  }
  await switchProject(e.projectId);
  return true;
}
function snapNote(n) { return JSON.parse(JSON.stringify(n)); }
// ---------- Trash (soft delete, 30-day auto-expire) ----------
const TRASH_DAYS = 30;
function trashOf() {
  const p = activeProject();
  if (!p) return [];
  if (!Array.isArray(p.trash)) p.trash = [];
  return p.trash;
}
function trashBytes(entry) {
  try {
    let b = 0;
    for (const n of (entry.notes || [])) {
      try { b += new Blob([n.html || '']).size; } catch (e) { b += String(n.html || '').length; }
      b += String(n.title || '').length * 2;
    }
    return b;
  } catch (e) { return 0; }
}
function trashWords(entry) {
  try {
    let w = 0;
    for (const n of (entry.notes || [])) {
      if (typeof countWordsText === 'function') {
        const d = document.createElement('div');
        d.innerHTML = n.html || '';
        w += countWordsText(d.textContent || '');
      }
    }
    return w;
  } catch (e) { return 0; }
}
function trashPut(entry) {
  const t = trashOf();
  entry.id = entry.id || uid();
  entry.deletedAt = Date.now();
  t.unshift(entry);
  return entry.id;
}
function trashDrop(id) {
  const p = activeProject();
  if (p && Array.isArray(p.trash)) p.trash = p.trash.filter((e) => e.id !== id);
}
function trashAge(entry) {
  const ms = Date.now() - (entry.deletedAt || Date.now());
  const d = Math.floor(ms / 86400000);
  if (d <= 0) return 'today';
  return d === 1 ? 'yesterday' : d + 'd ago';
}
function trashLeft(entry) {
  const left = TRASH_DAYS - Math.floor((Date.now() - (entry.deletedAt || Date.now())) / 86400000);
  return Math.max(0, Math.ceil(left)) + 'd left';
}
function trashRelive(entry) {
  // Notes back (same ids — they were gone, so no collision), folders
  // re-created if missing. Returns the first restored note id, if any.
  const p = activeProject();
  let first = null;
  for (const s of (entry.notes || [])) {
    if (byId(s.id)) continue;
    notes.push(snapNote(s));
    if (!first) first = s.id;
  }
  if (p && entry.folders) {
    if (!Array.isArray(p.folders)) p.folders = [];
    for (const f of entry.folders) {
      const cf = cleanFolder(f);
      if (cf && !p.folders.includes(cf)) p.folders.push(cf);
      if (cf && !folderOrder.includes(cf)) folderOrder.push(cf);
      collapsed.delete(cf);
    }
  }
  trashDrop(entry.id);
  return first;
}
async function restoreTrashEntry(id) {
  const entry = trashOf().find((e) => e.id === id);
  if (!entry) { flashNote('Already gone from Trash', true); return; }
  const first = trashRelive(entry);
  selection = { kind: 'notes', ids: [] };
  anchor = null;
  await persist();
  renderTree();
  if (first && byId(first)) await openNote(first);
  else if (entry.kind === 'folders') flashNote('Folder restored', true);
  else renderTree();
}
async function deleteTrashEntryForever(id) {
  const entry = trashOf().find((e) => e.id === id);
  if (!entry) { flashNote('Already gone from Trash', true); return; }
  const ok = await confirmDialog({
    title: 'Delete forever?',
    body: `"${(entry.title || 'item').slice(0, 60)}" will be destroyed for good. This cannot be undone.`,
    ok: 'Delete'
  });
  if (!ok) return;
  trashDrop(id);
  await persist();
  try { renderSettingsContent(); } catch (e) { /* settings closed */ }
  try { renderTrashModal(); } catch (e) { /* trash window closed */ }
  flashNote(`"${entry.title || 'item'}" deleted forever`, true);
}
async function emptyTrash() {
  const t = trashOf();
  if (t.length === 0) return;
  const go = await confirmDialog({
    title: 'Empty the Trash?',
    body: `${t.length} item${t.length === 1 ? '' : 's'} will be deleted forever. This cannot be undone.`,
    ok: 'Empty Trash'
  });
  if (!go) return;
  const p = activeProject();
  if (p) p.trash = [];
  await persist();
  try { renderSettingsContent(); } catch (e) { /* settings closed */ }
  try { renderTrashModal(); } catch (e) { /* trash window closed */ }
  flashNote('Trash emptied', true);
}
// Dedicated trash window: opened from Settings → This project → Open Trash.
// Same detailed lines as the inline list, but in its own modal.
function buildTrashRows(box) {
  box.innerHTML = '';
  const items = trashOf();
  const bar = document.createElement('div');
  bar.className = 'trash-bar';
  const info = document.createElement('span');
  info.className = 'set-status';
  info.textContent = items.length === 0 ? 'Trash is empty' : `${items.length} item${items.length === 1 ? '' : 's'} · auto-deletes after ${TRASH_DAYS} days`;
  bar.appendChild(info);
  if (items.length > 0) {
    const empty = document.createElement('button');
    empty.type = 'button';
    empty.className = 'btn small danger';
    empty.textContent = 'Empty Trash';
    empty.addEventListener('click', async () => { await emptyTrash(); });
    bar.appendChild(empty);
  }
  box.appendChild(bar);
  for (const e of items) {
    const row = document.createElement('div');
    row.className = 'trash-row';
    const kb = trashBytes(e) / 1024;
    const kbS = kb < 10 ? kb.toFixed(1) : Math.round(kb).toString();
    const nn = (e.notes || []).length;
    const words = trashWords(e);
    const folders = (e.folders && e.folders.length) ? ` · in ${e.folders.join(', ').slice(0, 60)}` : '';
    const t = document.createElement('div');
    t.className = 'trash-title';
    t.textContent = (e.kind === 'folders' ? '📁 ' : '📄 ') + (e.title || 'Untitled');
    t.title = t.textContent;
    const meta = document.createElement('div');
    meta.className = 'trash-meta';
    meta.textContent = `${e.kind === 'folders' ? `${e.folders ? e.folders.length : 0} folder${e.folders && e.folders.length === 1 ? '' : 's'} · ` : ''}${nn} note${nn === 1 ? '' : 's'} · ${kbS} KB${words ? ` · ${words} words` : ''}${folders} · deleted ${trashAge(e)} · ${trashLeft(e)}`;
    const btns = document.createElement('span');
    btns.className = 'trash-btns';
    const rs = document.createElement('button');
    rs.type = 'button';
    rs.className = 'btn small';
    rs.textContent = 'Restore';
    rs.addEventListener('click', async () => { await restoreTrashEntry(e.id); renderTrashModal(); });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn small danger';
    del.textContent = 'Delete forever';
    del.addEventListener('click', async () => { await deleteTrashEntryForever(e.id); renderTrashModal(); });
    btns.appendChild(rs);
    btns.appendChild(del);
    row.appendChild(t);
    row.appendChild(meta);
    row.appendChild(btns);
    box.appendChild(row);
  }
}
function renderTrashModal() {
  const box = $('trashList');
  if (!box) return;
  buildTrashRows(box);
}
function openTrashModal() {
  try { closeModals(); } catch (e) { /* start clean */ }
  $('modalBack').classList.remove('hidden');
  document.querySelectorAll('#modalBack .modal').forEach((m) => m.classList.add('hidden'));
  $('trashModal').classList.remove('hidden');
  renderTrashModal();
}
async function reopenAfterRestore(preferId, fallbackId) {
  if (preferId && byId(preferId)) { await openNote(preferId); return; }
  if (fallbackId && byId(fallbackId)) { await openNote(fallbackId); return; }
  renderTree();
}
async function appUndo() {
  const e = undoStack[undoStack.length - 1];
  if (!e) { flashNote('Nothing to undo', true); return; }
  // Validate BEFORE popping: a dead entry is discarded without yanking you
  // anywhere, and a live one is popped only once it will actually run.
  if (!projects.some((p) => p.id === e.projectId)) {
    undoStack.pop();
    flashNote(`That change was in the deleted project "${e.projectName || 'project'}" — nothing to undo`, true);
    return;
  }
  undoStack.pop();
  if (!(await ensureEntryProject(e, 'undo'))) return;
  historySuspended = true;
  let ok = false;
  try { ok = (await e.undo()) !== false; } catch (err) { ok = false; }
  finally { historySuspended = false; }
  if (ok) { redoStack.push(e); flashNote('Undid: ' + e.label, true); }
  else flashNote('Nothing to undo — it already changed', true);
}
async function appRedo() {
  const e = redoStack[redoStack.length - 1];
  if (!e) { flashNote('Nothing to redo', true); return; }
  if (!projects.some((p) => p.id === e.projectId)) {
    redoStack.pop();
    flashNote(`That change was in the deleted project "${e.projectName || 'project'}" — nothing to redo`, true);
    return;
  }
  redoStack.pop();
  if (!(await ensureEntryProject(e, 'redo'))) return;
  historySuspended = true;
  let ok = false;
  try { ok = (await e.redo()) !== false; } catch (err) { ok = false; }
  finally { historySuspended = false; }
  if (ok) { undoStack.push(e); flashNote('Redid: ' + e.label, true); }
  else flashNote('Nothing to redo — it already changed', true);
}

async function removeNotes(ids) {
  const gone = new Set(ids);
  const removed = [];
  notes.forEach((n, i) => { if (gone.has(n.id)) removed.push({ note: snapNote(n), index: i }); });
  if (removed.length === 0) return;
  const tabsBefore = openTabs.slice();
  const activeBefore = activeId;
  const activeGone = gone.has(activeBefore);
  const firstRestored = removed.slice().sort((a, b) => a.index - b.index)[0].note.id;
  const trashId = trashPut({
    kind: 'notes',
    title: removed.length === 1 ? (removed[0].note.title || 'Untitled') : `${removed.length} notes`,
    notes: removed.map((r) => snapNote(r.note))
  });
  notes = notes.filter((n) => !gone.has(n.id));
  openTabs = openTabs.filter((x) => !gone.has(x));
  if (selection.kind === 'notes' && selection.ids.some((x) => gone.has(x))) clearSelection();
  await persist();
  if (gone.has(activeId)) {
    if (openTabs.length > 0) await openNote(openTabs[openTabs.length - 1]);
    else if (notes.length > 0) await openNote(sortedNotes()[0].id);
    else await showEmpty();
  } else renderTree();
  pushHistory({
    label: removed.length === 1 ? `delete note "${removed[0].note.title || 'Untitled'}"` : `delete ${removed.length} notes`,
    undo: async () => {
      trashDrop(trashId);
      const rs = removed.slice().sort((a, b) => a.index - b.index);
      for (const r of rs) notes.splice(Math.min(r.index, notes.length), 0, snapNote(r.note));
      const currentTabs = openTabs.slice();
      openTabs = tabsBefore.filter((x) => byId(x));
      for (const x of currentTabs) if (byId(x) && !openTabs.includes(x)) openTabs.push(x);
      await persist();
      await reopenAfterRestore(activeGone ? firstRestored : activeBefore, firstRestored);
      return true;
    },
    redo: async () => { await removeNotes(removed.map((r) => r.note.id)); return true; }
  });
  if (!historySuspended) flashNote(removed.length === 1 ? 'Note moved to Trash — Ctrl+Z to undo' : `${removed.length} notes moved to Trash — Ctrl+Z to undo`, true);
}

async function removeFolders(names) {
  // Folders take their notes with them. Undo restores both.
  const goneFolders = new Set(names);
  const removedNotes = [];
  notes.forEach((n, i) => { if (goneFolders.has(folderOf(n))) removedNotes.push({ note: snapNote(n), index: i }); });
  const p = activeProject();
  const foldersBefore = (p && Array.isArray(p.folders)) ? p.folders.slice() : null;
  const orderBefore = folderOrder.slice();
  const collapsedBefore = [...collapsed];
  const tabsBefore = openTabs.slice();
  const activeBefore = activeId;
  const firstRestored = removedNotes.length > 0
    ? removedNotes.slice().sort((a, b) => a.index - b.index)[0].note.id : null;
  const trashId = trashPut({
    kind: 'folders',
    title: names.join(', '),
    notes: removedNotes.map((r) => snapNote(r.note)),
    folders: names.slice()
  });
  notes = notes.filter((n) => !goneFolders.has(folderOf(n)));
  openTabs = openTabs.filter((x) => byId(x));
  if (p && Array.isArray(p.folders)) p.folders = p.folders.filter((f) => !goneFolders.has(f));
  folderOrder = folderOrder.filter((f) => !goneFolders.has(f));
  for (const f of goneFolders) collapsed.delete(f);
  if (selection.kind === 'folders') clearSelection();
  if (selection.kind === 'notes' && selection.ids.some((x) => !byId(x))) clearSelection();
  if (renamingFolder && goneFolders.has(renamingFolder)) renamingFolder = null;
  await persist();
  if (!byId(activeId)) {
    if (openTabs.length > 0) await openNote(openTabs[openTabs.length - 1]);
    else if (notes.length > 0) await openNote(sortedNotes()[0].id);
    else await showEmpty();
  } else renderTree();
  const nn = removedNotes.length;
  const label = names.length === 1
    ? `delete folder "${names[0]}" (${nn} note${nn === 1 ? '' : 's'})`
    : `delete ${names.length} folders (${nn} note${nn === 1 ? '' : 's'})`;
  pushHistory({
    label,
    undo: async () => {
      trashDrop(trashId);
      const pp = activeProject();
      if (pp && foldersBefore) pp.folders = foldersBefore.slice();
      folderOrder = orderBefore.slice();
      collapsed = new Set(collapsedBefore);
      const rs = removedNotes.slice().sort((a, b) => a.index - b.index);
      for (const r of rs) notes.splice(Math.min(r.index, notes.length), 0, snapNote(r.note));
      const currentTabs = openTabs.slice();
      openTabs = tabsBefore.filter((x) => byId(x));
      for (const x of currentTabs) if (byId(x) && !openTabs.includes(x)) openTabs.push(x);
      if (selection.kind === 'folders') clearSelection();
      await persist();
      if (!byId(activeId)) {
        if (openTabs.length > 0) await openNote(openTabs[openTabs.length - 1]);
        else if (notes.length > 0) await openNote(sortedNotes()[0].id);
        else await showEmpty();
      } else renderTree();
      return true;
    },
    redo: async () => { await removeFolders(names.slice ? names.slice() : [...names]); return true; }
  });
  if (!historySuspended) flashNote(nn === 0
    ? 'Folder moved to Trash (it was empty) — Ctrl+Z to undo'
    : `Folder moved to Trash — ${nn} note${nn === 1 ? '' : 's'} inside — Ctrl+Z to undo`, true);
}

async function renameNote(id) {
  await openNote(id);
  const t = $('docTitle');
  t.focus();
  t.select();
}

// Keep the title input snug against its text so the toolbar buttons sit
// close to the name instead of at the end of a wide empty field.
// Width counts wide chars (CJK/emoji) double — length alone clips them.
function sizeDocTitle() {
  const t = $('docTitle');
  const w = [...(t.value || '')].reduce((a, c) => a + (c.codePointAt(0) > 0xff ? 2 : 1), 0);
  t.size = Math.max(3, Math.min(28, w + 1));
}

async function newFolder() {
  const p = activeProject();
  const taken = new Set([
    ...notes.map((n) => folderOf(n)).filter(Boolean),
    ...((p && Array.isArray(p.folders)) ? p.folders : [])
  ]);
  let name = 'New folder';
  let k = 2;
  while (taken.has(name)) name = `New folder ${k++}`;
  if (p) {
    if (!Array.isArray(p.folders)) p.folders = [];
    p.folders.push(name);
  }
  if (!folderOrder.includes(name)) folderOrder.push(name);
  collapsed.add(name);
  selection = { kind: 'folders', ids: [name] };
  anchor = { kind: 'folders', id: name };
  await persist();
  renderTree();
  pushHistory({
    label: `create folder "${name}"`,
    undo: async () => {
      if (notes.some((n) => folderOf(n) === name)) {
        flashNote('Folder is no longer empty — delete it from the menu if you still want it gone', true);
        return false;
      }
      const p = activeProject();
      if (p && Array.isArray(p.folders)) p.folders = p.folders.filter((f) => f !== name);
      folderOrder = folderOrder.filter((f) => f !== name);
      collapsed.delete(name);
      if (selection.kind === 'folders') clearSelection();
      await persist();
      renderTree();
      return true;
    },
    redo: async () => {
      const taken = new Set([
        ...notes.map((n) => folderOf(n)).filter(Boolean),
        ...((activeProject() && activeProject().folders) || [])
      ]);
      if (taken.has(name)) { flashNote('A folder with that name already exists', true); return false; }
      const p = activeProject();
      if (p) {
        if (!Array.isArray(p.folders)) p.folders = [];
        p.folders.push(name);
      }
      if (!folderOrder.includes(name)) folderOrder.push(name);
      collapsed.add(name);
      selection = { kind: 'folders', ids: [name] };
      anchor = { kind: 'folders', id: name };
      await persist();
      renderTree();
      return true;
    }
  });
  flashNote(`Folder "${name}" created — right-click it to rename`, true);
}

async function applyFolderRename(oldName, newName) {
  renamingFolder = null;
  const clean = cleanFolder(newName);
  if (!clean || clean === oldName) { renderTree(); return null; }
  const p = activeProject();
  const taken = new Set([
    ...notes.map((n) => folderOf(n)).filter((f) => f !== oldName),
    ...((p && Array.isArray(p.folders)) ? p.folders.filter((f) => f !== oldName) : [])
  ]);
  if (taken.has(clean)) {
    flashNote('A folder with that name already exists', true);
    renderTree();
    return null;
  }
  for (const n of notes) if (folderOf(n) === oldName) { n.folder = clean; n.updatedAt = Date.now(); }
  if (p && Array.isArray(p.folders)) {
    const ix = p.folders.indexOf(oldName);
    if (ix >= 0) p.folders[ix] = clean;
  }
  // Carry the accent, sort and versions with the folder so a rename never bleaches it.
  try {
    if (p && p.folderColors && p.folderColors[oldName]) { p.folderColors[clean] = p.folderColors[oldName]; delete p.folderColors[oldName]; }
    if (p && p.sorts && p.sorts[oldName] !== undefined) { p.sorts[clean] = p.sorts[oldName]; delete p.sorts[oldName]; }
  } catch (e) { /* decorative */ }
  const oi = folderOrder.indexOf(oldName);
  if (oi >= 0) folderOrder[oi] = clean;
  if (collapsed.has(oldName)) { collapsed.delete(oldName); collapsed.add(clean); }
  if (selection.kind === 'folders') selection.ids = selection.ids.map((x) => x === oldName ? clean : x);
  if (anchor && anchor.kind === 'folders' && anchor.id === oldName) anchor.id = clean;
  await persist();
  renderTree();
  return clean;
}

// Folder renames carry the notes with them (see applyFolderRename) and are undoable.
async function renameFolder(oldName, newName) {
  const clean = await applyFolderRename(oldName, newName);
  if (!clean) return;
  pushHistory({
    label: `rename folder to "${clean}"`,
    undo: async () => (await applyFolderRename(clean, oldName)) !== null,
    redo: async () => (await applyFolderRename(oldName, clean)) !== null
  });
  if (!historySuspended) flashNote('Folder renamed — Ctrl+Z to undo', true);
}

async function duplicateNote(id) {
  const src = byId(id);
  if (!src) return;
  const copy = snapNote(src);
  copy.id = uid();
  copy.title = (src.title || 'Untitled') + ' copy';
  copy.updatedAt = Date.now();
  const idx = notes.indexOf(src);
  notes.splice(idx + 1, 0, copy);
  try { renumberFolder(folderOf(copy)); } catch (e) { /* order is best-effort */ }
  selection = { kind: 'notes', ids: [copy.id] };
  anchor = { kind: 'notes', id: copy.id };
  await persist();
  renderTree();
  const created = snapNote(copy);
  pushHistory({
    label: `duplicate note "${src.title || 'Untitled'}"`,
    undo: async () => { await removeNotes([created.id]); return true; },
    redo: async () => {
      if (!byId(created.id)) {
        const at = notes.findIndex((n) => n.id === id);
        notes.splice(at >= 0 ? at + 1 : notes.length, 0, snapNote(created));
        selection = { kind: 'notes', ids: [created.id] };
        anchor = { kind: 'notes', id: created.id };
        await persist();
        renderTree();
      }
      return true;
    }
  });
  flashNote('Note duplicated — Ctrl+Z to undo', true);
}

// Per-folder sort: manual (drag order), A–Z, or recently edited.
function folderSortMode(f) {
  try {
    const p = activeProject();
    return (p && p.sorts && p.sorts[f]) || 'manual';
  } catch (e) { return 'manual'; }
}
function setFolderSortMode(f, mode) {
  const p = activeProject();
  if (!p) return;
  if (!p.sorts || typeof p.sorts !== 'object') p.sorts = {};
  if (mode === 'manual') delete p.sorts[f];
  else p.sorts[f] = mode;
  persist();
  renderTree();
}
function sortNotesForDisplay(f, list) {
  const mode = folderSortMode(f);
  const sortOne = (arr) => {
    if (mode === 'az') arr.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' }) || (b.updatedAt || 0) - (a.updatedAt || 0));
    else if (mode === 'recent') arr.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    else arr.sort(byOrder);
  };
  // Pins float above everything else in the same folder, in both manual and sorted views.
  const pinned = list.filter((n) => !!n.pinned);
  const rest = list.filter((n) => !n.pinned);
  sortOne(pinned);
  sortOne(rest);
  return pinned.concat(rest);
}
const SORT_MODES = [
  ['manual', 'Manual order'],
  ['az', 'A – Z'],
  ['recent', 'Recently edited']
];

// ---------- tags: #tag anywhere in a note, click a chip to filter the tree ----------
let activeTagFilter = null;
function stripHtmlToText(html) {
  try {
    const d = document.createElement('div');
    d.innerHTML = String(html || '');
    return d.textContent || '';
  } catch (e) { return String(html || '').replace(/<[^>]*>/g, ' '); }
}
function noteTags(n) {
  try {
    const text = ((n && n.title) || '') + '\n' + stripHtmlToText(n && n.html);
    const out = [];
    const seen = new Set();
    const re = /(?:^|\s)#([A-Za-z0-9_-]{2,30})/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const t = m[1].toLowerCase();
      if (!seen.has(t)) { seen.add(t); out.push(t); }
      if (out.length >= 20) break;
    }
    return out;
  } catch (e) { return []; }
}
function allTags() {
  const counts = new Map();
  for (const n of notes) {
    for (const t of noteTags(n)) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 40);
}
function renderTagBar() {
  const bar = $('tagBar');
  if (!bar) return;
  const tags = allTags();
  bar.innerHTML = '';
  if (tags.length === 0) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  for (const [t, c] of tags) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tag-chip' + (activeTagFilter === t ? ' on' : '');
    b.title = c + ' note' + (c === 1 ? '' : 's') + ' — click to filter';
    b.textContent = '#' + t;
    const n = document.createElement('span');
    n.className = 'tag-n';
    n.textContent = c;
    b.appendChild(n);
    b.addEventListener('click', () => {
      activeTagFilter = (activeTagFilter === t) ? null : t;
      renderTree();
    });
    bar.appendChild(b);
  }
  if (activeTagFilter) {
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'tag-clear';
    x.title = 'Show all notes';
    x.textContent = '× ' + activeTagFilter;
    x.addEventListener('click', () => { activeTagFilter = null; renderTree(); });
    bar.appendChild(x);
  }
}

// ---------- pins: pinned notes float above the rest in every folder ----------
function togglePin(id) {
  const n = byId(id);
  if (!n) return;
  n.pinned = !n.pinned;
  n.updatedAt = Date.now();
  persist();
  renderTree();
  flashNote(n.pinned ? 'Pinned to the top' : 'Unpinned', true);
}

// ---------- folder colours: one accent per folder, stored on the project ----------
const FOLDER_PALETTE = {
  theme: ['#b8b0a1', '#8fa9c4', '#9ab08f', '#c08f8f', '#a58fc4', '#c4a55f', '#6fb3b3', '#9a9a9a'],
  bright: ['#e74c3c', '#e67e22', '#f1c40f', '#2ecc71', '#1abc9c', '#3498db', '#9b59b6', '#ec87bf', '#ff6b6b', '#ffa502', '#7bed9f', '#70a1ff'],
  pastel: ['#ffcdd2', '#f8bbd0', '#e1bee7', '#d1c4e9', '#c5cae9', '#bbdefb', '#b3e5fc', '#b2dfdb', '#c8e6c9', '#dcedc8', '#fff9c4', '#ffe0b2'],
  gray: ['#2b2b2b', '#4a4a4a', '#6e6e6a', '#94948f', '#c9c9c9', '#f0ebe0']
};
function folderColorsOf() {
  const p = activeProject();
  if (!p) return {};
  if (!p.folderColors || typeof p.folderColors !== 'object') p.folderColors = {};
  return p.folderColors;
}
function folderColor(f) {
  try { return folderColorsOf()[f] || null; } catch (e) { return null; }
}
function setFolderColor(f, color) {
  const p = activeProject();
  if (!p) return;
  if (!p.folderColors || typeof p.folderColors !== 'object') p.folderColors = {};
  if (color) p.folderColors[f] = color;
  else delete p.folderColors[f];
  persist();
  renderTree();
}

// ---------- version history: auto snapshots per note, kept on the project ----------
const VERSION_CAP = 30;
const VERSION_MIN_GAP = 10 * 60 * 1000;
function versionsOf(noteId) {
  try {
    const p = activeProject();
    if (!p) return [];
    if (!p.versions || typeof p.versions !== 'object') p.versions = {};
    const list = p.versions[noteId];
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}
function snapshotNote(id, force) {
  try {
    const n = byId(id);
    if (!n) return false;
    const p = activeProject();
    if (!p) return false;
    if (!p.versions || typeof p.versions !== 'object') p.versions = {};
    const list = Array.isArray(p.versions[id]) ? p.versions[id] : (p.versions[id] = []);
    const html = String(n.html || '');
    const last = list[0];
    if (last && last.html === html && !force) return false;
    if (last && !force && (Date.now() - (last.at || 0)) < VERSION_MIN_GAP) return false;
    let words = 0;
    try {
      const d = document.createElement('div');
      d.innerHTML = html;
      words = countWordsText(d.textContent || '');
    } catch (e) { words = 0; }
    list.unshift({ at: Date.now(), title: n.title || 'Untitled', html, words });
    while (list.length > VERSION_CAP) list.pop();
    // No persist() here: persist() calls us, so saving is the caller's job.
    return true;
  } catch (e) { return false; }
}
async function restoreVersion(noteId, idx) {
  try {
    const list = versionsOf(noteId);
    const v = list[idx];
    if (!v) return;
    const n = byId(noteId);
    if (!n) { flashNote('That note is gone', true); return; }
    const ok = await confirmDialog({
      title: 'Restore this version?',
      body: `"${(v.title || 'Untitled').slice(0, 60)}" from ${new Date(v.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} replaces what is there now. The current text is saved as a new version first, so nothing is lost.`,
      ok: 'Restore'
    });
    if (!ok) return;
    snapshotNote(noteId, true);
    n.html = v.html;
    n.title = v.title || n.title;
    n.updatedAt = Date.now();
    await persist();
    if (noteId === activeId) await openNote(noteId);
    else renderTree();
    try { renderSettingsContent(); } catch (e) { /* settings closed */ }
    try { renderHistoryModal(); } catch (e) { /* history window closed */ }
    flashNote('Version restored — current text kept as newest version', true);
  } catch (e) { flashNote('Could not restore that version', true); }
}
// History diff: line-based LCS between a snapshot and the live note.
// Capped so a pasted novel never freezes the window; oversized diffs fall
// back to "whole block changed" instead of lying by truncation.
function htmlToLines(html) {
  try {
    const d = document.createElement('div');
    d.innerHTML = String(html || '');
    const text = d.textContent || '';
    return text.replace(/\r/g, '').split('\n').map((s) => s.replace(/\s+$/g, '')).slice(0, 400);
  } catch (e) { return String(html || '').split('\n').slice(0, 400); }
}
function diffLines(oldLines, newLines) {
  const a = oldLines.slice(0, 200);
  const b = newLines.slice(0, 200);
  const n = a.length, m = b.length;
  if (n * m > 40000) {
    // Too big for the table: report honestly instead of hanging.
    return [{ type: 'same', text: `Large change — ${n} vs ${m} lines, showing counts only` }];
  }
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ type: 'same', text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ type: 'del', text: a[i] }); i++; }
    else { out.push({ type: 'add', text: b[j] }); j++; }
  }
  while (i < n) out.push({ type: 'del', text: a[i++] });
  while (j < m) out.push({ type: 'add', text: b[j++] });
  return out.slice(0, 300);
}
let historyModalNote = null;
let historyModalIdx = 0;
function renderHistoryModal() {
  const sel = $('historyNoteSel');
  const list = $('historyVerList');
  const diff = $('historyDiff');
  if (!sel || !list || !diff) return;
  const all = notes.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  sel.innerHTML = '';
  if (all.length === 0) {
    list.innerHTML = '';
    diff.innerHTML = '';
    return;
  }
  for (const n of all) {
    const o = document.createElement('option');
    o.value = n.id;
    o.textContent = (n.pinned ? '📌 ' : '') + (folderOf(n) ? folderOf(n) + ' / ' : '') + (n.title || 'Untitled');
    if (n.id === (historyModalNote || activeId)) o.selected = true;
    sel.appendChild(o);
  }
  historyModalNote = sel.value || all[0].id;
  const vers = versionsOf(historyModalNote);
  list.innerHTML = '';
  if (vers.length === 0) {
    const em = document.createElement('div');
    em.className = 'set-status';
    em.textContent = 'No versions yet for this note.';
    list.appendChild(em);
  }
  vers.forEach((v, i) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'hist-row-btn' + (i === historyModalIdx ? ' on' : '');
    const when = new Date(v.at || Date.now()).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    row.innerHTML = `<span class="hist-row-t">${esc((i === 0 ? '● ' : '○ ') + (v.title || 'Untitled'))}</span><span class="hist-row-m">${esc(when + (v.words ? ` · ${v.words} words` : ''))}</span>`;
    row.addEventListener('click', () => { historyModalIdx = i; renderHistoryModal(); });
    const rs = document.createElement('span');
    rs.className = 'hist-row-restore';
    const rb = document.createElement('button');
    rb.type = 'button';
    rb.className = 'btn small';
    rb.textContent = 'Restore';
    rb.addEventListener('click', async (e) => { e.stopPropagation(); await restoreVersion(historyModalNote, i); });
    row.appendChild(rb);
    list.appendChild(row);
  });
  diff.innerHTML = '';
  const v = vers[Math.min(historyModalIdx, Math.max(0, vers.length - 1))];
  const cur = byId(historyModalNote);
  if (!v || !cur) {
    diff.textContent = vers.length === 0 ? 'Edit the note, then come back — a snapshot appears automatically.' : 'Pick a version to compare against the live note.';
    return;
  }
  const head = document.createElement('div');
  head.className = 'diff-head';
  head.textContent = `Snapshot vs live note — green is new, red is gone`;
  diff.appendChild(head);
  const rows = diffLines(htmlToLines(v.html), htmlToLines(cur.html));
  for (const r of rows) {
    const d = document.createElement('div');
    d.className = 'diff-line ' + r.type;
    d.textContent = (r.type === 'add' ? '+ ' : r.type === 'del' ? '− ' : '  ') + (r.text || '(blank line)');
    d.title = d.textContent;
    diff.appendChild(d);
  }
}
function openHistoryModal() {
  historyModalNote = activeId || (notes[0] && notes[0].id) || null;
  historyModalIdx = 0;
  try { closeModals(); } catch (e) {}
  $('modalBack').classList.remove('hidden');
  document.querySelectorAll('#modalBack .modal').forEach((m) => m.classList.add('hidden'));
  $('historyModal').classList.remove('hidden');
  renderHistoryModal();
}

function noteMenu(n) {
  const multi = selection.kind === 'notes' && selection.ids.length > 1 && selection.ids.includes(n.id);
  if (multi) {
    const k = selection.ids.length;
    return [
      { label: `Copy ${k} notes`, action: () => copyExplorerSelection(false) },
      { label: `Cut ${k} notes`, action: () => copyExplorerSelection(true) },
      { sep: true },
      { label: `Delete ${k} notes`, danger: true, action: () => removeNotes(selection.ids.slice()) }
    ];
  }
  const items = [];
  if (n.id !== activeId) items.push({ label: 'Open', action: () => openNote(n.id) });
  if (n.id !== splitId) items.push({ label: 'Open in split view', action: () => openSplit(n.id) });
  items.push({ label: n.pinned ? 'Unpin from top' : 'Pin to top', action: () => togglePin(n.id) });
  items.push({ label: 'Copy', action: () => copyExplorerSelection(false) });
  items.push({ label: 'Cut', action: () => copyExplorerSelection(true) });
  items.push({ label: 'Copy room code', action: async () => {
    const p = activeProject();
    const code = (p && p.room) || '';
    try { await navigator.clipboard.writeText(code); }
    catch (e) { prompt('Room code:', code); }
  }});
  items.push({ label: 'Rename', action: () => renameNote(n.id) });
  items.push({ label: 'Duplicate', action: () => duplicateNote(n.id) });
  items.push({ sep: true });
  items.push({ label: 'Delete note', danger: true, action: () => removeNotes([n.id]) });
  return items;
}

function folderMenu(f) {
  const multi = selection.kind === 'folders' && selection.ids.length > 1 && selection.ids.includes(f);
  const countInside = (names) => {
    const s = new Set(names);
    return notes.filter((n) => s.has(folderOf(n))).length;
  };
  if (multi) {
    const k = selection.ids.length;
    const nk = countInside(selection.ids);
    return [
      { label: `Copy ${k} folders`, action: () => copyExplorerSelection(false) },
      { label: `Cut ${k} folders`, action: () => copyExplorerSelection(true) },
      { sep: true },
      { label: `Delete ${k} folders (${nk} note${nk === 1 ? '' : 's'} inside)`, danger: true, action: () => removeFolders(selection.ids.slice()) }
    ];
  }
  const nk = countInside([f]);
  const cur = folderSortMode(f);
  const fc = folderColor(f);
  return [
    { label: 'New note here', action: () => { collapsed.delete(f); createNote(f, false); } },
    { label: 'Rename', action: () => { renamingFolder = f; renderTree(); } },
    {
      label: 'Sort', children: SORT_MODES.map(([v, name]) => ({
        label: (cur === v ? '✓ ' : '') + name,
        action: () => setFolderSortMode(f, v)
      }))
    },
    { label: (fc ? 'Color ● ' + fc : 'Color…'), action: (x, y) => openFolderColorPicker(f, x, y) },
    { label: 'Copy', action: () => copyExplorerSelection(false) },
    { label: 'Cut', action: () => copyExplorerSelection(true) },
    ...(clipBoard && clipBoard.ids.length ? [{ label: 'Paste here', action: () => pasteExplorerInto(f) }] : []),
    { label: collapsed.has(f) ? 'Expand' : 'Collapse', action: () => {
      if (collapsed.has(f)) collapsed.delete(f); else collapsed.add(f);
      persist();
      renderTree();
    }},
    { sep: true },
    { label: `Delete folder (${nk} note${nk === 1 ? '' : 's'} inside)`, danger: true, action: () => removeFolders([f]) }
  ];
}

// Big, detailed folder colour studio: themed rows + custom hex + live preview.
// Same right-click home as Sort, but a full panel instead of a submenu.
let colorStudioEl = null;
function closeFolderColorPicker() {
  try { if (colorStudioEl && colorStudioEl.parentNode) colorStudioEl.parentNode.removeChild(colorStudioEl); } catch (e) {}
  colorStudioEl = null;
  try { document.removeEventListener('mousedown', colorStudioOutside, true); } catch (e) {}
  try { document.removeEventListener('keydown', colorStudioEsc, true); } catch (e) {}
}
function colorStudioOutside(e) {
  if (colorStudioEl && !colorStudioEl.contains(e.target)) closeFolderColorPicker();
}
function colorStudioEsc(e) {
  if (e.key === 'Escape') { e.stopPropagation(); closeFolderColorPicker(); }
}
function openFolderColorPicker(f, x, y) {
  closeFolderColorPicker();
  hideMenu();
  const cur = folderColor(f);
  const studio = document.createElement('div');
  studio.className = 'color-studio';
  studio.innerHTML =
    `<div class="cs-head"><span class="cs-title">Folder colour — ${esc(f)}</span><button class="tool cs-x" title="Close">×</button></div>` +
    `<div class="cs-preview"><span class="cs-dot"></span><span class="cs-hex">No colour</span><span class="cs-sub">shows as a dot + tint in the sidebar</span></div>` +
    `<div class="cs-sec">Theme</div><div class="cs-grid" data-group="theme"></div>` +
    `<div class="cs-sec">Bright</div><div class="cs-grid" data-group="bright"></div>` +
    `<div class="cs-sec">Pastel</div><div class="cs-grid" data-group="pastel"></div>` +
    `<div class="cs-sec">Gray</div><div class="cs-grid" data-group="gray"></div>` +
    `<div class="cs-sec">Custom</div>` +
    `<div class="cs-custom"><input type="color" class="cs-native" value="${esc(/^#[0-9a-fA-F]{6}$/.test(cur || '') ? cur : '#8fa9c4')}" title="Pick any colour" />` +
    `<input type="text" class="cs-hexin" maxlength="7" spellcheck="false" placeholder="#8fa9c4" value="${esc(cur || '')}" />` +
    `<button class="btn small cs-apply">Apply</button>` +
    `<button class="btn small cs-clear">No colour</button></div>` +
    `<div class="cs-hint">Click a swatch to apply instantly. Custom needs Apply.</div>`;
  document.body.appendChild(studio);
  colorStudioEl = studio;
  const dot = studio.querySelector('.cs-dot');
  const hexLab = studio.querySelector('.cs-hex');
  const paintPreview = (c) => {
    if (c && /^#[0-9a-fA-F]{6}$/.test(c)) { dot.style.background = c; dot.style.display = ''; hexLab.textContent = c; }
    else { dot.style.display = 'none'; hexLab.textContent = 'No colour'; }
  };
  paintPreview(cur);
  for (const g of ['theme', 'bright', 'pastel', 'gray']) {
    const grid = studio.querySelector(`.cs-grid[data-group="${g}"]`);
    for (const c of (FOLDER_PALETTE[g] || [])) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cs-swatch' + (cur && cur.toLowerCase() === c.toLowerCase() ? ' sel' : '');
      b.style.background = c;
      b.title = c;
      b.addEventListener('click', () => {
        setFolderColor(f, c);
        try {
          const rec = Array.isArray(settings.folderColorRecent) ? settings.folderColorRecent.slice() : [];
          const ix = rec.indexOf(c);
          if (ix >= 0) rec.splice(ix, 1);
          rec.unshift(c);
          settings.folderColorRecent = rec.slice(0, 6);
          persistSettings();
        } catch (e) { /* recent is best-effort */ }
        studio.querySelectorAll('.cs-swatch').forEach((s) => s.classList.remove('sel'));
        b.classList.add('sel');
        paintPreview(c);
      });
      grid.appendChild(b);
    }
  }
  const hexIn = studio.querySelector('.cs-hexin');
  const native = studio.querySelector('.cs-native');
  native.addEventListener('input', () => { hexIn.value = native.value; paintPreview(native.value); });
  studio.querySelector('.cs-apply').addEventListener('click', () => {
    let v = (hexIn.value || '').trim();
    if (!v.startsWith('#')) v = '#' + v;
    if (!/^#[0-9a-fA-F]{6}$/.test(v)) { flashNote('Use a 6-digit hex like #8fa9c4', true); hexIn.focus(); return; }
    setFolderColor(f, v.toLowerCase());
    paintPreview(v.toLowerCase());
    studio.querySelectorAll('.cs-swatch').forEach((s) => s.classList.toggle('sel', s.title.toLowerCase() === v.toLowerCase()));
  });
  studio.querySelector('.cs-clear').addEventListener('click', () => {
    setFolderColor(f, null);
    paintPreview(null);
    studio.querySelectorAll('.cs-swatch').forEach((s) => s.classList.remove('sel'));
  });
  studio.querySelector('.cs-x').addEventListener('click', closeFolderColorPicker);
  const w = 340, h = 430;
  studio.style.left = Math.max(8, Math.min((x == null ? window.innerWidth / 2 : x), window.innerWidth - w - 8)) + 'px';
  studio.style.top = Math.max(8, Math.min((y == null ? 200 : y), window.innerHeight - h - 8)) + 'px';
  setTimeout(() => {
    document.addEventListener('mousedown', colorStudioOutside, true);
    document.addEventListener('keydown', colorStudioEsc, true);
  }, 0);
}

function tabMenu(id) {
  return [
    { label: 'New note', action: () => createNote(null, false) },
    { label: 'Open in split view', action: () => openSplit(id) },
    { sep: true },
    { label: 'Close', action: () => closeTab(id) },
    { label: 'Close others', action: async () => {
      if (!byId(id)) { await showEmpty(); return; }
      openTabs = [id];
      await openNote(id);
    }}
  ];
}

// ---------- folder tree ----------
function byOrder(a, b) {
  const ao = typeof a.order === 'number' ? a.order : -(a.updatedAt || 0);
  const bo = typeof b.order === 'number' ? b.order : -(b.updatedAt || 0);
  return ao - bo;
}
function rowPeersHtml(ids) {
  const seen = new Map();
  for (const id of ids) {
    for (const p of noteViewers[id] || []) {
      if (!seen.has(p.name)) seen.set(p.name, p);
    }
  }
  const list = [...seen.values()].slice(0, 5);
  if (list.length === 0) return '';
  return `<span class="row-peers">${list.map((p) => `<span class="mdot" style="background:${esc(p.color || '#999')}" title="${esc(p.name)} is here"></span>`).join('')}</span>`;
}
function clearDropMarks() {
  document.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-into'));
}
let dragPayload = null; // {kind:'note'|'folder', id}
let dragGhost = null;
function noteDragLabel(id) {
  const n = byId(id);
  const t = (n && n.title) || (dragPayload && dragPayload.kind === 'folder' ? dragPayload.id : '') || 'Untitled';
  return String(t).slice(0, 60);
}
function startRowDrag(e, kind, id, el) {
  dragPayload = { kind, id };
  try {
    e.dataTransfer.setData('application/x-plainnotes', JSON.stringify({ kind, id }));
    e.dataTransfer.effectAllowed = 'move';
    // Floating pill under the cursor (Google Docs style) instead of the
    // browser's default semi-transparent screenshot.
    try {
      const g = document.createElement('div');
      g.className = 'drag-ghost';
      g.textContent = (kind === 'folder' ? '📁 ' : '📄 ') + noteDragLabel(id);
      document.body.appendChild(g);
      dragGhost = g;
      e.dataTransfer.setDragImage(g, 24, 20);
    } catch (err) { /* default drag image */ }
  } catch (err) { dragPayload = null; }
  el.classList.add('dragging');
}
function clearDragGhost() {
  try { if (dragGhost && dragGhost.parentNode) dragGhost.parentNode.removeChild(dragGhost); } catch (e) {}
  dragGhost = null;
}
function rowDragOver(e, kind, el) {
  if (!dragPayload) return;
  const elId = kind === 'note' ? el.dataset.noteId : el.dataset.folder;
  if (dragPayload.kind === kind && dragPayload.id === elId) return;
  e.preventDefault();
  e.stopPropagation();
  try { e.dataTransfer.dropEffect = 'move'; } catch (err) { /* ignore */ }
  clearDropMarks();
  if (dragPayload.kind === kind) {
    const r = el.getBoundingClientRect();
    const before = e.clientY < r.top + r.height / 2;
    el.classList.add(before ? 'drop-before' : 'drop-after');
    el._dropPos = before ? 'before' : 'after';
  } else if (dragPayload.kind === 'note' && kind === 'folder') {
    el.classList.add('drop-into');
    el._dropPos = 'into';
  }
}
function orderedIds(f) {
  return notes.filter((n) => folderOf(n) === f).sort(byOrder).map((n) => n.id);
}
function renumberFolder(f) {
  const byIdMap = new Map(notes.map((n) => [n.id, n]));
  orderedIds(f).forEach((id, i) => { const nn = byIdMap.get(id); if (nn) nn.order = (i + 1) * 10; });
}
// Order/folder snapshot so drags are undoable (and any new action clears redo).
function orderSnapshot() {
  const cells = {};
  for (const n of notes) cells[n.id] = { order: n.order, folder: n.folder };
  return { cells, folderOrder: folderOrder.slice() };
}
function restoreOrderSnapshot(snap) {
  if (!snap) return false;
  const byIdMap = new Map(notes.map((n) => [n.id, n]));
  for (const id of Object.keys(snap.cells || {})) {
    const n = byIdMap.get(id);
    if (n) { n.order = snap.cells[id].order; n.folder = snap.cells[id].folder; }
  }
  if (Array.isArray(snap.folderOrder)) folderOrder = snap.folderOrder.slice();
  return true;
}
function pushMoveHistory(label, before, after) {
  pushHistory({
    label,
    undo: async () => { const ok = restoreOrderSnapshot(before); await persist(); renderTree(); return ok; },
    redo: async () => { const ok = restoreOrderSnapshot(after); await persist(); renderTree(); return ok; }
  });
}
function moveNote(dragId, targetId, pos) {
  const drag = byId(dragId), target = byId(targetId);
  if (!drag || !target || dragId === targetId) return;
  const before = orderSnapshot();
  const fromF = folderOf(drag);
  const toF = folderOf(target);
  const ids = orderedIds(toF).filter((x) => x !== dragId);
  const at = Math.max(0, ids.indexOf(targetId) + (pos === 'after' ? 1 : 0));
  ids.splice(at, 0, dragId);
  drag.folder = toF === '' ? null : toF;
  drag.updatedAt = Date.now();
  const byIdMap = new Map(notes.map((n) => [n.id, n]));
  ids.forEach((id, i) => { byIdMap.get(id).order = (i + 1) * 10; });
  if (fromF !== toF) renumberFolder(fromF);
  selection = { kind: 'notes', ids: [dragId] };
  anchor = { kind: 'notes', id: dragId };
  persist();
  renderTree();
  pushMoveHistory('move note', before, orderSnapshot());
}
function moveNoteInto(dragId, folder) {
  const drag = byId(dragId);
  if (!drag) return;
  const before = orderSnapshot();
  const fromF = folderOf(drag);
  const ids = orderedIds(folder).filter((x) => x !== dragId);
  ids.push(dragId);
  drag.folder = folder === '' ? null : folder;
  drag.updatedAt = Date.now();
  const byIdMap = new Map(notes.map((n) => [n.id, n]));
  ids.forEach((id, i) => { byIdMap.get(id).order = (i + 1) * 10; });
  if (fromF !== folder) renumberFolder(fromF);
  selection = { kind: 'notes', ids: [dragId] };
  anchor = { kind: 'notes', id: dragId };
  persist();
  renderTree();
  pushMoveHistory('move note', before, orderSnapshot());
}
function moveFolder(dragF, targetF, pos) {
  if (dragF === targetF) return;
  const before = orderSnapshot();
  const arr = viewFolders.filter((f) => f !== dragF);
  if (!arr.includes(targetF)) arr.push(targetF);
  const at = Math.max(0, arr.indexOf(targetF) + (pos === 'after' ? 1 : 0));
  arr.splice(at, 0, dragF);
  folderOrder = arr.slice();
  selection = { kind: 'folders', ids: [dragF] };
  anchor = { kind: 'folders', id: dragF };
  persist();
  renderTree();
  pushMoveHistory('move folder', before, orderSnapshot());
}
function noteRowEl(n) {
  const b = document.createElement('div');
  b.className = 'note-item' + (n.id === activeId ? ' active' : '') + (isSelected('notes', n.id) ? ' selected' : '') + (n.pinned ? ' pinned' : '');
  b.draggable = true;
  b.dataset.noteId = n.id;
  const pinBtn = document.createElement('button');
  pinBtn.type = 'button';
  pinBtn.className = 'pin' + (n.pinned ? ' on' : '');
  pinBtn.title = n.pinned ? 'Unpin from top' : 'Pin to top';
  pinBtn.innerHTML = ICON_PIN;
  pinBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePin(n.id); });
  pinBtn.addEventListener('mousedown', (e) => e.stopPropagation());
  pinBtn.addEventListener('dblclick', (e) => e.stopPropagation());
  const t = document.createElement('div');
  t.className = 't';
  t.appendChild(pinBtn);
  const ic = document.createElement('span');
  ic.className = 'doc-ic';
  ic.innerHTML = DOC_ICON;
  t.appendChild(ic);
  const tt = document.createElement('span');
  tt.className = 'tt';
  tt.textContent = n.title || 'Untitled';
  t.appendChild(tt);
  const peers = document.createElement('span');
  peers.innerHTML = rowPeersHtml([n.id]);
  if (peers.firstChild) t.appendChild(peers.firstChild);
  b.appendChild(t);
  b.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey) { toggleSelect('notes', n.id); return; }
    if (e.shiftKey) { rangeSelect('notes', n.id); return; }
    selection = { kind: 'notes', ids: [n.id] };
    anchor = { kind: 'notes', id: n.id };
    document.querySelectorAll('.note-item.selected').forEach((x) => x.classList.remove('selected'));
    document.querySelectorAll('.folder-head.selected').forEach((x) => x.classList.remove('selected'));
    b.classList.add('selected');
  });
  b.addEventListener('dblclick', () => {
    selection = { kind: 'notes', ids: [n.id] };
    anchor = { kind: 'notes', id: n.id };
    openNote(n.id);
  });
  b.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!(selection.kind === 'notes' && selection.ids.includes(n.id))) {
      selection = { kind: 'notes', ids: [n.id] };
      anchor = { kind: 'notes', id: n.id };
      renderTree();
    }
    showMenu(e.clientX, e.clientY, noteMenu(n));
  });
  b.addEventListener('dragstart', (e) => startRowDrag(e, 'note', n.id, b));
  b.addEventListener('dragover', (e) => rowDragOver(e, 'note', b));
  b.addEventListener('dragleave', () => { b.classList.remove('drop-before', 'drop-after'); });
  b.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const dd = b._dropPos || 'after';
    const payload = dragPayload;
    clearDropMarks();
    dragPayload = null;
    if (!payload) return;
    if (payload.kind === 'note') moveNote(payload.id, n.id, dd);
  });
  return b;
}
function folderHeadEl(f, total, isCollapsed) {
  const kids = (viewNotes[f] || []);
  const head = document.createElement('div');
  head.className = 'folder-head' + (isSelected('folders', f) ? ' selected' : '');
  head.draggable = true;
  head.dataset.folder = f;
  if (renamingFolder === f) {
    const inp = document.createElement('input');
    inp.className = 'folder-rename';
    inp.value = f;
    inp.spellcheck = false;
    inp.autocomplete = 'off';
    let settled = false;
    const commit = (save) => {
      if (settled) return;
      settled = true;
      if (save) renameFolder(f, inp.value);
      else { renamingFolder = null; renderTree(); }
    };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') commit(true);
      else if (e.key === 'Escape') commit(false);
    });
    inp.addEventListener('blur', () => commit(true));
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('mousedown', (e) => e.stopPropagation());
    inp.addEventListener('contextmenu', (e) => e.stopPropagation());
    head.appendChild(inp);
    head.addEventListener('click', (e) => e.stopPropagation());
    requestAnimationFrame(() => { try { inp.focus(); inp.select(); } catch (err) { /* headless */ } });
    return head;
  }
  head.innerHTML =
    `<span class="caret">${isCollapsed ? '▸' : '▾'}</span>` +
    (folderColor(f) ? `<span class="fcolor" style="background:${esc(folderColor(f))}"></span>` : '') +
    `<span>${esc(f)}</span>${rowPeersHtml(kids)}<span class="count">${total}</span>` +
    `<button class="add" title="New note in ${esc(f)}">+</button>`;
  if (folderColor(f)) {
    try { head.style.setProperty('--fcolor', folderColor(f)); head.classList.add('tinted'); } catch (e) { /* decorative */ }
  }
  head.addEventListener('click', (e) => {
    if (e.target.classList.contains('add')) return;
    if (e.ctrlKey || e.metaKey) { toggleSelect('folders', f); return; }
    if (e.shiftKey) { rangeSelect('folders', f); return; }
    selection = { kind: 'folders', ids: [f] };
    anchor = { kind: 'folders', id: f };
    if (collapsed.has(f)) collapsed.delete(f); else collapsed.add(f);
    persist();
    renderTree();
  });
  head.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!(selection.kind === 'folders' && selection.ids.includes(f))) {
      selection = { kind: 'folders', ids: [f] };
      anchor = { kind: 'folders', id: f };
      renderTree();
    }
    showMenu(e.clientX, e.clientY, folderMenu(f));
  });
  head.querySelector('.add').addEventListener('click', (e) => {
    e.stopPropagation();
    collapsed.delete(f);
    createNote(f, false);
  });
  head.addEventListener('dragstart', (e) => startRowDrag(e, 'folder', f, head));
  head.addEventListener('dragover', (e) => rowDragOver(e, 'folder', head));
  head.addEventListener('dragleave', () => { head.classList.remove('drop-before', 'drop-after', 'drop-into'); });
  head.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const dd = head._dropPos || 'into';
    const payload = dragPayload;
    clearDropMarks();
    dragPayload = null;
    if (!payload) return;
    if (payload.kind === 'note') moveNoteInto(payload.id, f);
    else if (payload.kind === 'folder' && dd !== 'into') {
      // Filtered heads hide folders, so before/after has no honest target:
      // refuse rather than misplace. (Dropping a note uses the head itself
      // and stays well-defined, so only folder-reorder is gated.)
      if ((($('search').value || '').trim())) {
        flashNote('Clear search to reorder folders', true);
        return;
      }
      moveFolder(payload.id, f, dd);
    }
  });
  return head;
}
function renderTree() {
  renderTabs();
  try { renderTagBar(); } catch (e) { /* tags are decorative */ }
  if (splitId && !byId(splitId)) closeSplit();
  else try { renderSplitHead(); } catch (e) { /* split head is decorative */ }
  const q = ($('search').value || '').toLowerCase();
  const box = $('tree');
  box.innerHTML = '';

  const matchQ = (n) => {
    if (activeTagFilter && !noteTags(n).includes(activeTagFilter)) return false;
    return !q || (n.title || '').toLowerCase().includes(q) || (n.html || '').toLowerCase().includes(q);
  };
  const groups = new Map();
  for (const n of notes) {
    const f = folderOf(n);
    if (!groups.has(f)) groups.set(f, []);
    groups.get(f).push(n);
  }

  // Ungrouped notes live at the top, in plain sight.
  const loose = sortNotesForDisplay('', groups.get('') || []).filter(matchQ);
  viewNotes = { '': loose.map((n) => n.id) };
  for (const n of loose) box.appendChild(noteRowEl(n));

  let names = [...groups.keys()].filter((f) => f !== '');
  // Explicitly created folders render even with zero notes inside —
  // an empty folder is just a label, never an error.
  const proj = activeProject();
  if (proj && Array.isArray(proj.folders)) {
    for (const raw of proj.folders) {
      const cf = cleanFolder(raw);
      if (cf && !names.includes(cf)) names.push(cf);
    }
  }
  const rank = new Map(folderOrder.map((f, i) => [f, i]));
  names.sort((a, b) => {
    const ra = rank.has(a) ? rank.get(a) : 1e9;
    const rb = rank.has(b) ? rank.get(b) : 1e9;
    return ra - rb || a.localeCompare(b);
  });
  viewFolders = names;

  if (names.length === 0 && loose.length === 0) {
    const d = document.createElement('div');
    d.className = 'tree-empty';
    d.textContent = 'No notes yet. Right-click here for options.';
    box.appendChild(d);
  }

  for (const f of names) {
    const items = sortNotesForDisplay(f, groups.get(f) || []).filter(matchQ);
    const total = (groups.get(f) || []).length;
    if (q && items.length === 0) continue;
    viewNotes[f] = items.map((n) => n.id);

    const head = folderHeadEl(f, total, collapsed.has(f));
    box.appendChild(head);

    if (collapsed.has(f)) continue;
    const kids = document.createElement('div');
    kids.className = 'folder-kids';
    box.appendChild(kids);
    for (const n of items) kids.appendChild(noteRowEl(n));
    if (items.length === 0) {
      const e = document.createElement('div');
      e.className = 'tree-empty-small';
      e.textContent = 'Empty — drag notes here';
      kids.appendChild(e);
    }
    kids.addEventListener('dragover', (e) => {
      if (!dragPayload || dragPayload.kind !== 'note') return;
      const last = kids.lastElementChild;
      if (!last || !last.dataset || !last.dataset.noteId) {
        // Empty folder body: accept the drop (the head highlights on hover).
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      clearDropMarks();
      last.classList.add('drop-after');
      last._dropPos = 'after';
    });
    kids.addEventListener('drop', (e) => {
      const last = kids.lastElementChild;
      const payload = dragPayload;
      if (!payload || payload.kind !== 'note') return;
      if (!last || !last.dataset || !last.dataset.noteId) {
        // Dropped onto an empty folder body.
        e.preventDefault();
        e.stopPropagation();
        clearDropMarks();
        dragPayload = null;
        moveNoteInto(payload.id, f);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      clearDropMarks();
      dragPayload = null;
      if ((($('search').value || '').trim())) moveNoteInto(payload.id, f); // filtered: "after last visible" is the folder end
      else moveNote(payload.id, last.dataset.noteId, 'after');
    });
  }
  updateCrumbs();
}

function updateCrumbs() {
  const n = activeNote();
  $('crumbFolder').textContent = n ? (folderOf(n) || 'Unfiled') : '—';
  document.title = (n ? (n.title || 'Untitled') + ' — ' : '') + 'FernNote';
}

// ---------- peers / account / connection ----------
function setAvatarContent(el, p) {
  el.innerHTML = '';
  if (p.avatar) {
    const im = document.createElement('img');
    im.src = p.avatar;
    im.alt = '';
    el.appendChild(im);
  } else {
    el.textContent = (p.name || '?').trim().charAt(0).toUpperCase() || '?';
  }
}

function renderPeers(peers) {
  const host = resolveHost();
  const box = $('rbPeers');
  box.innerHTML = '';
  const list = (peers && peers.length ? peers : [{ name: settings.name, color: myColor(), avatar: settings.avatar, self: true }]).slice(0, 24);
  for (const p of list) {
    const row = document.createElement('div');
    row.className = 'rb-peer';
    const a = document.createElement('div');
    a.className = 'avatar xs';
    a.style.background = p.color || '#999';
    setAvatarContent(a, p);
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = p.name || '?';
    row.appendChild(a);
    row.appendChild(nm);
    if ((!p.self && host && p.deviceId && p.deviceId === host) || (p.self && host === settings.deviceId)) {
      const htag = document.createElement('span');
      htag.className = 'host-tag';
      htag.textContent = 'HOST';
      htag.title = p.self ? 'You host this room' : 'Hosts this room — room settings follow them';
      row.appendChild(htag);
    }
    if (p.self) {
      const you = document.createElement('span');
      you.className = 'you';
      you.textContent = 'you';
      row.appendChild(you);
    } else {
      row.title = p.name;
    }
    box.appendChild(row);
  }
  const n = peers && peers.length ? peers.length : 1;
  const pc = $('peers');
  if (pc) pc.textContent = n === 1 ? '1 here (just you)' : `${n} here`;
  const m = {};
  for (const p of (peers && peers.length ? peers : [])) {
    if (p.self || !p.openNote || !byId(p.openNote)) continue;
    (m[p.openNote] = m[p.openNote] || []).push({ name: p.name, color: p.color, avatar: p.avatar || null });
  }
  if (JSON.stringify(m) !== JSON.stringify(noteViewers)) {
    noteViewers = m;
    renderTree();
  }
  const othersHere = peers && peers.length ? peers.filter((x) => !x.self).length : 0;
  if (prevHost && prevHost !== settings.deviceId && !host && othersHere > 0) {
    flashNote('Host is away — P2P keeps running on this device with ' + othersHere + ' peer' + (othersHere === 1 ? '' : 's'), true);
  }
  prevHost = host;
  try {
    const others = (peers || []).filter((x) => x && !x.self && x.deviceId);
    const ids = new Set(others.map((x) => String(x.deviceId)));
    const names = {};
    for (const x of others) names[String(x.deviceId)] = x.name || 'Someone';
    if (prevPeerIds !== null && settings.presence && settings.presence.peerAlerts !== false) {
      for (const id of ids) if (!prevPeerIds.has(id)) flashNote(`${names[id] || 'Someone'} joined the room`);
      for (const id of prevPeerIds) if (!ids.has(id)) flashNote('A peer left the room');
    }
    prevPeerIds = ids;
  } catch (e) { /* presence toasts are best-effort */ }
  renderRoomSettings();
  renderToolbarState();
}

function renderAccount() {
  const av = $('accountAvatar');
  av.style.background = myColor();
  setAvatarContent(av, { name: settings.name, avatar: settings.avatar });
  $('accountName').textContent = settings.name || 'user';
}

function renderConn() {
  const box = $('rbStatusBox');
  if (box) {
    box.classList.toggle('live', !!live);
    $('rbStatus').textContent = live ? 'Live' : 'Offline';
    $('rbConn').textContent = live ? 'Disconnect' : 'Connect';
  }
  const sr = $('rbStartRow');
  if (sr) sr.classList.toggle('hidden', !!live);
  const jr = $('rbJoinRow');
  if (jr && live) jr.classList.add('hidden');
  const dot = $('connDot');
  if (dot) {
    dot.style.display = (settings.mpDisabled || settings.autoStart) ? 'none' : '';
    dot.classList.toggle('online', !!live);
    dot.title = live ? 'Connected — click to disconnect' : 'Offline — click to connect';
  }
  const mp = $('mpToggle');
  if (mp) mp.style.display = settings.mpDisabled ? 'none' : '';
}

// ---------- host & room settings (host-only controls) ----------
let prevHost = null;
let prevPeerIds = null; // deviceIds seen at the last renderPeers, for join/leave toasts
let roomModalSeq = 0; // generation guard: stale relay probes never overwrite fresh state

function resolveHost() {
  const p = activeProject();
  const room = p && p.room;
  if (!session || !room) return null;
  const seen = [];
  if (settings.deviceId) seen.push({ deviceId: settings.deviceId, hostClaim: session.hostClaim || null });
  try {
    for (const u of session.getAwarenessUsers()) {
      if (u && u.deviceId) seen.push(u);
    }
  } catch (e) { /* ignore */ }
  const claimants = seen.filter((u) => u.hostClaim === room && u.deviceId);
  if (claimants.length === 0) return null;
  claimants.sort((a, b) => String(a.deviceId).localeCompare(String(b.deviceId)));
  return claimants[0].deviceId;
}
function amHost() {
  const h = resolveHost();
  return !!h && h === settings.deviceId;
}
function livePeerCount() {
  try {
    return session && session.peers ? session.peers.filter((p) => !p.self).length : 0;
  } catch (e) { return 0; }
}
// Alone in a room, you're effectively the host — no one to defer to.
function canConfigureRoom() {
  if (amHost()) return true;
  if (!resolveHost() && livePeerCount() === 0) return true;
  return false;
}
function hostDisplayName(id) {
  if (!id) return null;
  if (id === settings.deviceId) return 'you';
  try {
    const all = (session && session.peers ? session.peers : []).concat(session ? session.getAwarenessUsers() : []);
    for (const u of all) {
      if (u && (u.deviceId === id) && u.name) return u.name;
    }
  } catch (e) { /* ignore */ }
  return 'unknown peer';
}
function renderRoomSettings() {
  const host = resolveHost();
  const mine = !!host && host === settings.deviceId;
  const others = livePeerCount();
  // host line
  const hl = $('rbHostLine');
  if (hl) {
    hl.innerHTML = '';
    const t = document.createElement('span');
    if (!host) {
      t.textContent = others > 0 ? 'No host right now' : 'Host: you';
    } else {
      t.textContent = mine ? 'Host: you' : 'Host: ' + (hostDisplayName(host) || 'a peer');
    }
    hl.appendChild(t);
    if (!host && others > 0) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small';
      b.textContent = 'Claim host';
      b.title = 'Become the host so room settings stay editable';
      b.addEventListener('click', claimHost);
      hl.appendChild(b);
    }
  }
  // gate host-only controls
  const ok = canConfigureRoom();
  const newB = $('rbNew');
  if (newB) {
    newB.disabled = !ok;
    newB.title = ok ? '' : 'Only the host can start a fresh code';
  }
}
async function claimHost() {
  const p = activeProject();
  if (!p || !session) return;
  p.hostId = settings.deviceId;
  await persist();
  session.setHostClaim(p.room);
  renderRoomSettings();
  renderPeers(session.peers);
}
// Fresh explicit start: no confirm when nobody is here to disturb.
async function startRoom() {
  const p = activeProject();
  if (!p || !session) return;
  if (settings.mpDisabled) { flashNote('Multiplayer is disabled — turn it on in Settings → General', true); return; }
  if (live) { flashNote('Already in a room — Disconnect first to start over', true); return; }
  if (livePeerCount() > 0 || !canConfigureRoom()) return void (await newRoomCode());
  p.room = genCode();
  p.roomKey = genSecret();
  p.hostId = settings.deviceId;
  await persist();
  renderRoom();
  updateConnRow();
  if (session) session.setHostClaim(p.room);
  try { await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } catch (e) { /* offline */ }
  try { renderRoomModal(); } catch (e) { /* panel closed */ }
}
async function newRoomCode() {
  const p = activeProject();
  if (!p) return false;
  if (!canConfigureRoom()) {
    flashNote('Only the host can start a fresh code', true);
    return false;
  }
  const go = await confirmRoomCode();
  if (!go) return false;
  p.room = genCode();
  p.roomKey = genSecret();
  p.hostId = settings.deviceId;
  await persist();
  renderRoom();
  updateConnRow();
  if (session) session.setHostClaim(p.room);
  try { await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } catch (e) { /* offline */ }
  return true;
}
let pendingConfirm = null;
function confirmRoomCode() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      pendingConfirm = null;
      document.removeEventListener('click', hide, true);
      resolve(v);
    };
    pendingConfirm = finish;
    const hide = (e) => {
      if (e && e.target && e.target.closest && e.target.closest('#ctx')) return;
      hideMenu();
      finish(false);
    };
    showMenu(Math.max(8, window.innerWidth / 2 - 110), 200, [
      { header: 'Start a fresh room code?' },
      { header: 'Friends on the old code will no longer sync' },
      { sep: true },
      { label: 'Start fresh', danger: true, action: () => finish(true) },
      { label: 'Keep this one', action: () => finish(false) }
    ]);
    setTimeout(() => document.addEventListener('click', hide, true), 0);
  });
}
async function joinRoom(raw) {
  const p = activeProject();
  if (!p) return false;
  let text = String(raw || '').trim();
  if (!text) { flashNote('Paste a room invite first'); return false; }
  // Invites may carry the host relay: "code.secret @ ws://host:port".
  // Adopt it so both sides share one reachable relay without typing it.
  let hintedRelay = null;
  try {
    const hm = text.match(/@\s*(wss?:\/\/[^\s]+|https?:\/\/[^\s]+)/i) || text.match(/relay\s*[:=]\s*(wss?:\/\/[^\s]+)/i);
    if (hm) {
      const n = normalizeRelayUrl(hm[1].replace(/[.,;:!?)\]]+$/, ''));
      if (n && isShareableRelayUrl(n)) hintedRelay = n;
      text = text.replace(hm[0], ' ');
    }
  } catch (e) { /* invite without relay hint */ }
  // Invites carry the password: <code>.<secret>. The secret is case-sensitive,
  // so it is extracted before the code is normalized.
  let code = text;
  let secret = null;
  const m = text.match(/([A-Za-z]+-[A-Za-z]+-\d+)(?:\.([A-Za-z0-9_-]{16,}))?/);
  if (m) {
    code = m[1].toLowerCase();
    secret = m[2] || null;
  } else {
    code = text.toLowerCase().replace(/\s+/g, '-');
  }
  if (!code) { flashNote('Paste a room invite first'); return false; }
  if (!secret && p.roomKey && code === p.room) {
    // Same code, dropping the password: you'd land alone in an empty room
    // while passworded friends keep syncing without you.
    const go = await confirmDialog({
      title: 'Join without the password?',
      body: 'This invite has no password, but the room is locked. You will end up alone in an empty copy — ask your friend for the full invite instead.',
      ok: 'Join anyway'
    });
    if (!go) return false;
  }
  p.room = code;
  p.roomKey = secret; // null = unprotected room
  p.hostId = null; // unknown host until someone in-room claims it
  if (hintedRelay) {
    try {
      const cur = normalizeRelayUrl(settings && settings.relayUrl);
      if (cur !== hintedRelay) {
        settings.relayUrl = hintedRelay;
        settings.lastRelayOk = hintedRelay;
        try { await persistSettings(); } catch (e) { /* relay hint is best-effort */ }
        flashNote('Relay set from invite: ' + hintedRelay, true);
      }
    } catch (e) { /* relay hint is best-effort */ }
  }
  try {
    await persist();
  } catch (e) {
    flashNote('Could not join — saving failed', true);
    return false;
  }
  renderRoom();
  updateConnRow();
  if (session) session.setHostClaim(null);
  try { await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } catch (e) { /* offline */ }
  return true;
}

// ---------- docs-style code blocks: language picker + mini-LSP + paste ask ----------
const CODE_LANGS = [
  ['none', 'none'],
  ['javascript', 'JavaScript'],
  ['typescript', 'TypeScript'],
  ['python', 'Python'],
  ['java', 'Java'],
  ['c', 'C'],
  ['cpp', 'C++'],
  ['csharp', 'C#'],
  ['go', 'Go'],
  ['rust', 'Rust'],
  ['lua', 'Lua'],
  ['xml', 'HTML'],
  ['css', 'CSS'],
  ['json', 'JSON'],
  ['markdown', 'Markdown'],
  ['bash', 'Bash'],
  ['sql', 'SQL'],
  ['php', 'PHP'],
  ['ruby', 'Ruby'],
  ['kotlin', 'Kotlin'],
  ['swift', 'Swift']
];
function langLabel(v) {
  const f = CODE_LANGS.find((l) => l[0] === v);
  return f ? f[1] : 'none';
}
let openLangList = null;
function closeLangList() {
  if (openLangList) { openLangList.classList.add('hidden'); openLangList = null; }
}

function looksLikeCode(t) {
  if (!t || t.length > 5000) return false;
  const lines = t.split('\n').map((l) => l.replace(/\s+$/, ''));
  if (lines.length < 3) return false;
  let score = 0;
  if (/[{}]/.test(t) && /;/.test(t)) score += 2;
  if (/\b(function|def |class |import |from\s+\S+\s+import|const |let |var |=>|fn |func |package |#include|public |private |static |SELECT\s+\S+\s+FROM|CREATE\s+TABLE)\b/i.test(t)) score += 2;
  const indented = lines.filter((l) => /^( {2,}|\t+)\S/.test(l)).length;
  if (indented >= 2) score += 2;
  else if (indented === 1) score += 1;
  if (/^\s*(\/\/|--|#|\/\*|<!--)/m.test(t)) score += 1;
  if (/^\s*(if|for|while|return|else|elif|try|except|catch|switch|case)\b.*[{:]\s*$/m.test(t)) score += 1;
  const numbered = lines.filter((l) => /^\s*\d+[.)]\s+\S/.test(l)).length;
  if (numbered >= 2) score -= 3;
  const proseLike = lines.filter((l) => l.length > 80 && !/[{};=>]/.test(l)).length;
  if (proseLike >= 3) score -= 2;
  return score >= 4;
}

const COMMENT_STYLES = {
  c: { line: ['//'], block: [['/*', '*/']] },
  hash: { line: ['#'], block: [] },
  dash: { line: ['--'], block: [] },
  lua: { line: ['--'], block: [['--[[', ']]']] },
  html: { line: [], block: [['<!--', '-->']] }
};
function langStyle(lang) {
  if (!lang) return 'c';
  if (['python', 'bash', 'shell', 'ruby', 'yaml', 'makefile', 'r', 'perl', 'ini', 'graphql'].includes(lang)) return 'hash';
  if (lang === 'lua') return 'lua';
  if (lang === 'sql') return 'dash';
  if (['xml', 'html', 'markdown'].includes(lang)) return 'html';
  return 'c';
}
// Tiny bracket-balance diagnostic: skips strings and comments, reports
// unmatched closers and unclosed openers with line numbers.
function diagnoseCode(text, lang) {
  const issues = [];
  if (!text || !/[()\[\]{}]/.test(text)) return issues;
  const style = COMMENT_STYLES[langStyle(lang)];
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const closers = { ')': '(', ']': '[', '}': '{' };
  const stack = [];
  let line = 1, i = 0;
  const n = text.length;
  const triple = lang === 'python';
  while (i < n && issues.length < 6) {
    const ch = text[i];
    if (ch === '\n') { line++; i++; continue; }
    let hit = null;
    for (const [o, c] of style.block) {
      if (text.startsWith(o, i)) { hit = [o, c]; break; }
    }
    if (hit) {
      const end = text.indexOf(hit[1], i + hit[0].length);
      if (end === -1) { i = n; continue; }
      line += text.slice(i, end).split('\n').length - 1;
      i = end + hit[1].length;
      continue;
    }
    if (triple && (text.startsWith("'''", i) || text.startsWith('"""', i))) {
      const q = text.slice(i, i + 3);
      const end = text.indexOf(q, i + 3);
      if (end === -1) { i = n; continue; }
      line += text.slice(i, end).split('\n').length - 1;
      i = end + 3;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === ch) { j++; break; }
        if (text[j] === '\n') { line++; if (ch !== '`') break; }
        j++;
      }
      i = j;
      continue;
    }
    let isComment = false;
    for (const lc of style.line) {
      if (text.startsWith(lc, i)) { isComment = true; break; }
    }
    if (isComment) {
      const end = text.indexOf('\n', i);
      i = end === -1 ? n : end;
      continue;
    }
    if (pairs[ch]) { stack.push({ ch, line }); i++; continue; }
    if (closers[ch]) {
      const top = stack[stack.length - 1];
      if (top && pairs[top.ch] === ch) stack.pop();
      else issues.push({ msg: `Unmatched ${ch} on line ${line}` });
      i++;
      continue;
    }
    i++;
  }
  for (const left of stack) {
    if (issues.length >= 6) break;
    issues.push({ msg: `Unclosed ${left.ch} from line ${left.line}` });
  }
  const splitLines = text.split('\n');
  for (let li = 0; li < splitLines.length && issues.length < 6; li++) {
    if (/[ \t]+$/.test(splitLines[li]) && splitLines[li].trim().length > 0) {
      issues.push({ msg: `Trailing whitespace on line ${li + 1}` });
    }
  }
  let sawSpace = false, sawTab = false;
  for (const l of splitLines) {
    if (/^ +\S/.test(l)) sawSpace = true;
    if (/^\t+\S/.test(l)) sawTab = true;
  }
  if (sawSpace && sawTab && issues.length < 6) {
    issues.push({ msg: 'Mixed tabs and spaces for indentation' });
  }
  return issues;
}

// ---------- advanced diagnostics: deeper static rules with technical names ----------
// Runs only when settings.code.advanced is on. Stricter than diagnoseCode and
// deliberately opinionated: style-level findings included, capped per block.
const ADV_VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
function lineOfText(text, idx) {
  return text.slice(0, Math.max(0, idx)).split('\n').length;
}
function diagnoseAdvanced(text, lang, maxLine) {
  const issues = [];
  if (!text) return issues;
  const push = (msg) => { if (issues.length < 10) issues.push({ msg }); };
  const codeLang = lang && lang !== 'none';
  const lines = text.split('\n');
  // -- universal hygiene (all code languages, not prose) --
  if (codeLang && lang !== 'markdown') {
    const limit = Math.max(40, maxLine || 120);
    for (let li = 0; li < lines.length; li++) {
      if (lines[li].length > limit) push(`Line ${li + 1} exceeds ${limit} chars (line-length)`);
      if (issues.length >= 10) break;
    }
    let blankRun = 0;
    for (let li = 0; li < lines.length; li++) {
      if (lines[li].trim() === '') {
        blankRun++;
        if (blankRun === 3) push(`Multiple consecutive blank lines from line ${li - 1} (no-multiple-empty-lines)`);
      } else blankRun = 0;
    }
    if (!text.endsWith('\n')) push('Missing trailing newline at end of block (eof-newline)');
    // indentation width consistency (tabs-vs-spaces already covered by base check)
    const widths = new Map();
    for (let li = 0; li < lines.length; li++) {
      const m = /^( +)\S/.exec(lines[li]);
      if (m) widths.set(m[1].length, (widths.get(m[1].length) || 0) + 1);
    }
    if (widths.size > 1) {
      const ws = [...widths.keys()].sort((a, b) => a - b);
      const min = ws[0];
      if (!ws.every((w) => w % min === 0)) push(`Inconsistent indentation widths (${ws.join(' vs ')}) (indentation-width)`);
    }
  }
  if (lang === 'json' || lang === 'none' || lang === 'markdown') return issues;
  // token-based rules
  const toks = tokenizeBlock(text, lang);
  const at = (k) => toks[k] || null;
  const identBefore = (k, v) => { const p = prevSig(toks, k - 1).tok; return !!(p && p.v === v); };
  const identAfter = (k, v) => { const n = nextSig(toks, k + 1).tok; return !!(n && n.v === v); };
  const capKind = {};
  const cap = (kind, n) => { capKind[kind] = (capKind[kind] || 0) + 1; return capKind[kind] <= (n || 2); };
  const L = lang;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.t === 'punct' && (t.v === '==' || t.v === '!=') && ['javascript', 'typescript', 'php'].includes(L)) {
      if (cap('eq', 2)) push(`Abstract equality '${t.v}' on line ${t.line} - prefer strict comparison (abstract-equality)`);
      continue;
    }
    if (t.t === 'keyword' && t.v === 'var' && ['javascript', 'typescript'].includes(L)) {
      if (cap('var', 2)) push(`Legacy 'var' declaration on line ${t.line} - prefer let/const (legacy-var)`);
      continue;
    }
    if (t.t === 'ident' && t.v === 'console' && ['javascript', 'typescript'].includes(L) && identAfter(k, '.')) {
      if (cap('dbg', 2)) push(`Debug output call on line ${t.line} (debug-call)`);
      continue;
    }
    const EVALS = { javascript: ['eval'], typescript: ['eval'], python: ['eval', 'exec'], php: ['eval'], ruby: ['eval'], lua: ['loadstring'] };
    if (t.t === 'ident' && (EVALS[L] || []).includes(t.v) && identAfter(k, '(')) {
      if (cap('eval', 2)) push(`Dynamic code evaluation '${t.v}(' on line ${t.line} (unsafe-eval)`);
      continue;
    }
    const PRINTS = { python: ['print'], lua: ['print'], kotlin: ['print', 'println'], swift: ['print', 'debugPrint'] };
    if ((t.t === 'ident' || t.t === 'keyword') && (PRINTS[L] || []).includes(t.v) && identAfter(k, '(')) {
      if (cap('dbg', 2)) push(`Debug output call '${t.v}(' on line ${t.line} (debug-call)`);
      continue;
    }
    if (t.t === 'punct' && t.v === '!=' && L === 'lua') {
      if (cap('op', 2)) push(`'!=' is invalid in Lua on line ${t.line} - use '~=' (invalid-operator)`);
      continue;
    }
  }
  // raw-text rules with line numbers
  const rawCap = {};
  const rawPush = (re, kind, fmt) => {
    let m;
    const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    while ((m = rx.exec(text))) {
      rawCap[kind] = (rawCap[kind] || 0) + 1;
      if (rawCap[kind] > 2) break;
      const ln = lineOfText(text, m.index);
      if (isCommentLine(ln)) continue;
      const s = fmt(m, ln);
      if (s) push(s);
    }
  };
  // full-line comments never count (inline trailing comments still do)
  const isCommentLine = (ln) => {
    const t = lines[ln - 1] || '';
    if (L === 'python' || L === 'bash' || L === 'ruby') return /^\s*#/.test(t);
    if (['javascript', 'typescript', 'java', 'c', 'cpp', 'csharp', 'go', 'rust', 'kotlin', 'swift', 'php', 'css'].includes(L)) return /^\s*\/\//.test(t);
    if (L === 'lua' || L === 'sql') return /^\s*--/.test(t);
    return false;
  };
  if (L === 'python') {
    rawPush(/^[ \t]*except\s*:/m, 'except', (m, ln) => 'Bare except: on line ' + ln + ' - catch a specific error (bare-except)');
    rawPush(/==\s*(None|True|False)\b|!=\s*(None|True|False)\b/, 'singleton', (m, ln) => `Singleton comparison '${m[0].trim()}' on line ${ln} - use 'is' (singleton-comparison)`);
    rawPush(/def\s+\w+\s*\([^)]*(?:=\s*(?:\[|\{|set\s*\())/, 'mutable', (m, ln) => `Mutable default argument on line ${ln} (mutable-default-arg)`);
  }
  if (L === 'java') rawPush(/System\.out\.print/, 'dbg', (m, ln) => `Debug output call on line ${ln} (debug-call)`);
  if (L === 'csharp') rawPush(/Console\.Write/, 'dbg', (m, ln) => `Debug output call on line ${ln} (debug-call)`);
  if (L === 'go') rawPush(/(?:^|[^\w.])(?:fmt\.)?(Print|Println|Printf|print)\s*\(/m, 'dbg', (m, ln) => `Debug output call on line ${ln} (debug-call)`);
  if (L === 'rust') rawPush(/(println!|print!|eprintln!|dbg!)\s*\(/, 'dbg', (m, ln) => `Debug output call '${m[1]}' on line ${ln} (debug-call)`);
  if (L === 'ruby') rawPush(/(?:^|[^\w.])(p|pp)\s*\(/m, 'dbg', (m, ln) => `Debug output call '${m[1]}(' on line ${ln} (debug-call)`);
  if (L === 'php') rawPush(/(var_dump|print_r)\s*\(/, 'dbg', (m, ln) => `Debug output call '${m[1]}(' on line ${ln} (debug-call)`);
  if (L === 'sql') rawPush(/SELECT\s+\*/i, 'wild', (m, ln) => `'SELECT *' on line ${ln} - list columns explicitly (wildcard-projection)`);
  if (L === 'bash') rawPush(/`[^`\n]*`/, 'subst', (m, ln) => `Legacy backtick substitution on line ${ln} - prefer $() (legacy-substitution)`);
  if (L === 'css') {
    rawPush(/!important/, 'imp', (m, ln) => `'!important' override on line ${ln} (important-override)`);
    let bm;
    const blockRe = /\{([^{}]*)\}/g;
    while ((bm = blockRe.exec(text)) && issues.length < 10) {
      const seen = new Set();
      const propRe = /([\w-]+)\s*:/g;
      let pm;
      while ((pm = propRe.exec(bm[1]))) {
        const name = pm[1].toLowerCase();
        if (seen.has(name)) { push(`Duplicate property '${name}' (line ${lineOfText(text, bm.index + pm.index)}) (duplicate-property)`); break; }
        seen.add(name);
      }
    }
  }
  if (L === 'xml') {
    const noComments = text.replace(/<!--[.\n]*?-->/g, (s) => '\n'.repeat((s.match(/\n/g) || []).length));
    const tagRe = /<\/?([A-Za-z][\w:.-]*)(?:\s[^<>]*)?\/?>/g;
    const stack = [];
    let tm;
    while ((tm = tagRe.exec(noComments)) && issues.length < 10) {
      const full = tm[0];
      const name = tm[1].toLowerCase();
      const closing = full[1] === '/';
      const selfClose = /\/>$/.test(full) || ADV_VOID_TAGS.has(name);
      const ln = lineOfText(text, tm.index);
      if (closing) {
        if (stack.length && stack[stack.length - 1].name === name) stack.pop();
        else push(`Mismatched closing tag '</${tm[1]}>' on line ${ln} (tag-balance)`);
      } else if (!selfClose) {
        stack.push({ name, line: ln });
      }
    }
    for (const left of stack) {
      if (issues.length >= 10) break;
      push(`Unclosed tag '<${left.name}>' from line ${left.line} (tag-balance)`);
    }
  }
  // unused imports via the symbol table (js/ts/python/lua have import symbols)
  if (['javascript', 'typescript', 'python', 'lua'].includes(L) && text.length < 12000) {
    try {
      const parsed = parseBlock(text, lang);
      const imports = parsed.symbols.filter((s) => s.kind === 'import');
      const useCount = new Map();
      for (const tk of parsed.toks) {
        if (tk.t === 'ident') useCount.set(tk.v, (useCount.get(tk.v) || 0) + 1);
      }
      const defCount = new Map();
      for (const s of imports) defCount.set(s.name, (defCount.get(s.name) || 0) + 1);
      let shown = 0;
      for (const [name, d] of defCount) {
        if (shown >= 3) break;
        if ((useCount.get(name) || 0) <= d) {
          push(`Imported '${name}' appears unused (unused-import)`);
          shown++;
        }
      }
    } catch (e) { /* heuristic only — never break the badge */ }
  }
  return issues;
}
// Badge path runs on every keystroke: a rule bug must never break rendering,
// so the advanced engine is invoked only through this diagnostic guard.
function safeAdvanced(text, lang, maxLine) {
  try {
    return diagnoseAdvanced(text, lang, maxLine);
  } catch (e) {
    try { console.error('[advanced diagnostic guard]', e); } catch (err) {}
    return [];
  }
}

function setBlockLanguage(view, widgetEl, value, getPos) {
  let blockPos = null;
  try {
    if (getPos) blockPos = getPos() - 1;
  } catch (e) { /* fall through */ }
  if (blockPos == null) {
    let pos = null;
    try { pos = view.posAtDOM(widgetEl, 0); } catch (e) { return; }
    blockPos = pos - 1;
  }
  let node = null;
  try { node = view.state.doc.nodeAt(blockPos); } catch (e) { return; }
  if (!node || node.type.name !== 'codeBlock') return;
  view.dispatch(view.state.tr.setNodeMarkup(blockPos, undefined, { ...node.attrs, language: value === 'none' ? null : value }));
  view.focus();
}

function formatJsonBlock(view, getPos) {
  let blockPos = null;
  try {
    if (getPos) blockPos = getPos() - 1;
  } catch (e) { return; }
  if (blockPos == null) return;
  let node = null;
  try { node = view.state.doc.nodeAt(blockPos); } catch (e) { return; }
  if (!node || node.type.name !== 'codeBlock') return;
  try {
    const pretty = JSON.stringify(JSON.parse(node.textContent || ''), null, 2);
    view.dispatch(view.state.tr.replaceWith(blockPos + 1, blockPos + 1 + node.textContent.length, view.state.schema.text(pretty)));
    view.focus();
  } catch (e) { /* diagnostic badge already explains */ }
}

function buildLangWidget(view, node, issues, getPos) {
  const wrap = document.createElement('div');
  wrap.className = 'lang-picker';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'lang-btn';
  btn.title = 'Code language';
  const label = document.createElement('span');
  label.textContent = langLabel(node.attrs.language);
  const arr = document.createElement('span');
  arr.className = 'arr';
  arr.textContent = ' ▾';
  btn.appendChild(label);
  btn.appendChild(arr);
  const list = document.createElement('div');
  list.className = 'lang-list hidden';
  for (const [value, name] of CODE_LANGS) {
    const opt = document.createElement('button');
    opt.type = 'button';
    opt.textContent = name;
    if ((node.attrs.language || 'none') === value) opt.classList.add('sel');
    opt.addEventListener('mousedown', (e) => e.preventDefault());
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      closeLangList();
      setBlockLanguage(view, wrap, value, getPos);
    });
    list.appendChild(opt);
  }
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (openLangList === list) { closeLangList(); return; }
    closeLangList();
    const r = btn.getBoundingClientRect();
    list.style.top = Math.min(r.bottom + 5, window.innerHeight - 60) + 'px';
    list.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 190)) + 'px';
    list.classList.remove('hidden');
    openLangList = list;
  });
  wrap.appendChild(btn);
  wrap.appendChild(list);
  if ((node.attrs.language || 'none') === 'json') {
    const fmt = document.createElement('button');
    fmt.type = 'button';
    fmt.className = 'lang-mini';
    fmt.textContent = 'Format';
    fmt.title = 'Pretty-print JSON';
    fmt.addEventListener('mousedown', (e) => e.preventDefault());
    fmt.addEventListener('click', (e) => { e.stopPropagation(); formatJsonBlock(view, getPos); });
    wrap.appendChild(fmt);
  }
  const symBtn = document.createElement('button');
  symBtn.type = 'button';
  symBtn.className = 'lang-mini';
  symBtn.textContent = '≡';
  symBtn.title = 'Symbols in this block (Ctrl+click a name to jump, F2 to rename)';
  symBtn.addEventListener('mousedown', (e) => e.preventDefault());
  symBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSymList(view, wrap, node, getPos);
  });
  wrap.appendChild(symBtn);
  if (issues.length > 0) {
    const badge = document.createElement('span');
    badge.className = 'diag-badge';
    badge.textContent = '⚠ ' + issues.length;
    badge.title = issues.map((x) => x.msg).join('\n');
    wrap.appendChild(badge);
  }
  return wrap;
}

function toggleSymList(view, wrap, node, getPos) {
  const old = wrap.querySelector('.sym-list');
  if (old) { old.remove(); return; }
  closeLangList();
  const parsed = parseBlock(node.textContent || '', node.attrs.language || 'none');
  const list = document.createElement('div');
  list.className = 'lang-list sym-list';
  if (parsed.symbols.length === 0) {
    const d = document.createElement('div');
    d.className = 'sym-empty';
    d.textContent = 'No symbols found';
    list.appendChild(d);
  }
  for (const s of parsed.symbols.slice(0, 30)) {
    const b = document.createElement('button');
    b.type = 'button';
    const mark = document.createElement('span');
    mark.className = 'sym-kind';
    mark.textContent = s.kind === 'class' ? '■' : s.kind === 'method' ? 'ƒ' : s.kind === 'import' ? '⇄' : s.kind === 'function' ? 'ƒ' : '×';
    const nm = document.createElement('span');
    nm.textContent = s.name;
    const ln = document.createElement('span');
    ln.className = 'sym-line';
    ln.textContent = 'L' + s.line;
    b.appendChild(mark);
    b.appendChild(nm);
    b.appendChild(ln);
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      list.remove();
      let blockPos = null;
      try {
        if (getPos) blockPos = getPos() - 1;
      } catch (err) { /* fall through */ }
      if (blockPos == null) return;
      jumpToLine(view, blockPos, s.line, s.col || 0);
    });
    list.appendChild(b);
  }
  const r = wrap.getBoundingClientRect();
  list.style.top = Math.min(r.bottom + 5, window.innerHeight - 60) + 'px';
  list.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 220)) + 'px';
  wrap.appendChild(list);
}

// word + keyword completion (Ctrl+Space inside code blocks)
const CODE_KEYWORDS = {
  javascript: ['function', 'const', 'let', 'var', 'return', 'if', 'else', 'for', 'while', 'class', 'import', 'export', 'from', 'new', 'typeof', 'await', 'async', 'try', 'catch', 'throw', 'switch', 'case', 'break', 'continue', 'this', 'true', 'false', 'null', 'undefined'],
  typescript: ['function', 'const', 'let', 'var', 'return', 'if', 'else', 'for', 'while', 'class', 'import', 'export', 'from', 'interface', 'type', 'enum', 'implements', 'extends', 'private', 'public', 'readonly', 'as', 'new', 'typeof', 'await', 'async', 'try', 'catch', 'this', 'true', 'false', 'null', 'undefined'],
  python: ['def', 'return', 'if', 'elif', 'else', 'for', 'while', 'import', 'from', 'as', 'class', 'try', 'except', 'finally', 'with', 'lambda', 'pass', 'True', 'False', 'None', 'in', 'is', 'not', 'and', 'or', 'print', 'len', 'range'],
  lua: ['function', 'end', 'local', 'if', 'then', 'else', 'elseif', 'for', 'while', 'do', 'return', 'in', 'and', 'or', 'not', 'true', 'false', 'nil', 'require', 'print'],
  html: ['div', 'span', 'p', 'a', 'img', 'ul', 'li', 'button', 'input', 'form', 'head', 'body', 'script', 'style', 'class', 'id'],
  css: ['color', 'background', 'margin', 'padding', 'display', 'flex', 'border', 'font-size', 'width', 'height', 'position'],
  default: ['if', 'else', 'for', 'while', 'return', 'true', 'false', 'null']
};
let compState = null;
let compAccepting = false;
function closeCompletion() {
  const el = $('complete');
  if (el) el.remove();
  compState = null;
}
function collectCandidates(lang, text, exclude) {
  const words = new Set();
  for (const w of text.split(/[^A-Za-z0-9_]+/)) {
    if (w.length >= 3 && w !== exclude) words.add(w);
  }
  const keys = CODE_KEYWORDS[lang] || CODE_KEYWORDS.default;
  const out = [];
  const seen = new Set();
  for (const k of keys.concat([...words])) {
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ word: k, kind: keys.includes(k) ? 'keyword' : 'word' });
  }
  return out;
}
function renderCompletionItems(box, items, prefix) {
  box.innerHTML = '';
  const shown = items.filter((it) => !prefix || it.word.toLowerCase().startsWith(prefix.toLowerCase())).slice(0, 9);
  shown.forEach((it, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'comp-item' + (i === compState.index ? ' on' : '');
    const k = document.createElement('span');
    k.className = 'k';
    k.textContent = it.word;
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = it.kind;
    b.appendChild(k);
    b.appendChild(t);
    b.addEventListener('mousedown', (e) => { e.preventDefault(); acceptCompletion(i); });
    box.appendChild(b);
  });
  compState.shown = shown;
  if (shown.length === 0) closeCompletion();
}
function showCompletion(view) {
  closeCompletion();
  const { state } = view;
  const cursor = state.selection.$cursor;
  if (!cursor || cursor.parent.type.name !== 'codeBlock') return;
  const lang = cursor.parent.attrs.language || 'none';
  const text = cursor.parent.textContent;
  const before = text.slice(0, cursor.parentOffset);
  const m = before.match(/[A-Za-z0-9_.$-]+$/);
  const prefix = m ? m[0] : '';
  const from = cursor.pos - prefix.length;
  const box = document.createElement('div');
  box.id = 'complete';
  document.body.appendChild(box);
  const coords = view.coordsAtPos(cursor.pos);
  box.style.left = Math.max(8, Math.min(coords.left, window.innerWidth - 310)) + 'px';
  box.style.top = Math.min(coords.bottom + 6, window.innerHeight - 60) + 'px';
  compState = { view, from, fromParentOffset: cursor.parentOffset, index: 0, shown: [], all: collectCandidates(lang, text, prefix) };
  renderCompletionItems(box, compState.all, prefix);
}
function refreshCompletion() {
  if (!compState) return;
  const { view, from } = compState;
  if (from > view.state.doc.content.size) { closeCompletion(); return; }
  const cursor = view.state.selection.$cursor;
  if (!cursor || cursor.parent.type.name !== 'codeBlock') { closeCompletion(); return; }
  const box = $('complete');
  if (!box) { compState = null; return; }
  if (cursor.pos < from) { closeCompletion(); return; }
  const prefix = view.state.doc.textBetween(from, cursor.pos, '', '');
  if (/[^A-Za-z0-9_.$-]/.test(prefix)) { closeCompletion(); return; }
  compState.index = 0;
  renderCompletionItems(box, compState.all, prefix);
  const coords = view.coordsAtPos(cursor.pos);
  box.style.left = Math.max(8, Math.min(coords.left, window.innerWidth - 310)) + 'px';
  box.style.top = Math.min(coords.bottom + 6, window.innerHeight - 60) + 'px';
}
function moveCompletion(d) {
  if (!compState || !compState.shown.length) return;
  const box = $('complete');
  if (!box) return;
  compState.index = (compState.index + d + compState.shown.length) % compState.shown.length;
  box.querySelectorAll('.comp-item').forEach((el, i) => el.classList.toggle('on', i === compState.index));
}
function acceptCompletion(i) {
  if (!compState) return;
  const { view, from, shown } = compState;
  const idx = typeof i === 'number' ? i : compState.index;
  const word = shown[idx] && shown[idx].word;
  compAccepting = true;
  try {
    const cursor = view.state.selection.$cursor;
    if (word && cursor && from <= cursor.pos) {
      view.dispatch(view.state.tr.insertText(word, from, cursor.pos));
      view.focus();
    }
  } finally { compAccepting = false; }
  closeCompletion();
}

function handleCodeKey(view, event) {
  const { state } = view;
  const sel = state.selection;
  const covers = !sel.empty ? codeBlocksInRange(state, sel.from, sel.to) : [];
  const isPasteKey = (event.ctrlKey || event.metaKey) && (event.key === 'v' || event.key === 'V');
  if (isPasteKey && covers.length > 0) {
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, sel.from)));
    flashNote('Kept the code block — pasted at its start instead');
    return false;
  }
  const isCutKey = (event.ctrlKey || event.metaKey) && (event.key === 'x' || event.key === 'X');
  if (isCutKey && covers.length > 0) {
    event.preventDefault();
    try {
      const text = state.doc.textBetween(sel.from, sel.to, '\n', '\n');
      if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
    } catch (e) { /* clipboard unavailable */ }
    flashNote('Copied — code blocks can only be removed with right-click → Remove');
    return true;
  }
  const isDelKey = event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Enter';
  const isTypeKey = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
  if ((isDelKey || isTypeKey) && covers.length > 0) {
    event.preventDefault();
    flashNote('Code blocks can only be removed with right-click → Remove');
    return true;
  }
  const cursor = state.selection.$cursor;
  if (!cursor) return false;
  if (cursor.parent.type.name !== 'codeBlock') {
    try {
      if (event.key === 'Backspace' && cursor.parentOffset === 0) {
        const grand = cursor.node(cursor.depth - 1);
        const idx = cursor.index(cursor.depth - 1);
        if (idx > 0 && grand.child(idx - 1).type.name === 'codeBlock') {
          event.preventDefault();
          flashNote('Backspace can’t remove code blocks — right-click → Remove', true);
          return true;
        }
      }
      if (event.key === 'Delete' && cursor.parentOffset === cursor.parent.content.size) {
        const grand = cursor.node(cursor.depth - 1);
        const idx = cursor.index(cursor.depth - 1);
        if (idx < grand.childCount - 1 && grand.child(idx + 1).type.name === 'codeBlock') {
          event.preventDefault();
          flashNote('Delete can’t remove code blocks — right-click → Remove', true);
          return true;
        }
      }
    } catch (e) { /* unusual selection shape — let it through */ }
    return false;
  }
  if (compState && compState.view === view) {
    if (event.key === 'ArrowDown') { event.preventDefault(); moveCompletion(1); return true; }
    if (event.key === 'ArrowUp') { event.preventDefault(); moveCompletion(-1); return true; }
    if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); acceptCompletion(); return true; }
    if (event.key === 'Escape') { event.preventDefault(); closeCompletion(); return true; }
  }
  if (event.key === 'F2') {
    event.preventDefault();
    showRenameBox(view);
    return true;
  }
  if ((event.ctrlKey || event.metaKey) && event.code === 'Space') {
    event.preventDefault();
    showCompletion(view);
    return true;
  }
  if (openLangList) closeLangList();
  const tabWidth = (settings.code && settings.code.tabWidth) === 4 ? '    ' : '  ';
  if (event.key === 'Tab') {
    event.preventDefault();
    view.dispatch(state.tr.insertText(tabWidth));
    return true;
  }
  const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
  const text = cursor.parent.textContent;
  const off = cursor.parentOffset;
  if (event.key === 'Backspace' && off > 0 && off < text.length) {
    const before = text[off - 1], after = text[off];
    if (pairs[before] === after) {
      event.preventDefault();
      view.dispatch(state.tr.delete(cursor.pos - 1, cursor.pos + 1));
      return true;
    }
    return false;
  }
  if (event.key === ')' || event.key === ']' || event.key === '}') {
    if (text[off] === event.key) {
      event.preventDefault();
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, cursor.pos + 1)));
      return true;
    }
    return false;
  }
  if (pairs[event.key]) {
    event.preventDefault();
    const tr = state.tr.insertText(event.key + pairs[event.key], cursor.pos);
    tr.setSelection(TextSelection.create(tr.doc, cursor.pos + 1));
    view.dispatch(tr);
    return true;
  }
  return false;
}

function codeUiPlugin() {
  return new Plugin({
    key: new PluginKey('plainnotes-code-ui'),
    props: {
      decorations(state) {
        const decos = [];
        let blocks = 0;
        state.doc.descendants((node, pos) => {
          if (node.type.name !== 'codeBlock') return;
          // Cap the per-keystroke scan: huge notes keep typing smooth while
          // still diagnosing the first blocks on screen.
          if (++blocks > 60) return false;
          const issues = !settings.code || settings.code.diagnostics === false
            ? []
            : diagnoseCode(node.textContent || '', node.attrs.language).concat(
              settings.code && settings.code.advanced ? safeAdvanced(node.textContent || '', node.attrs.language || 'none', settings.code.maxLine) : []
            ).slice(0, 12);
          decos.push(Decoration.widget(pos + 1, (view, getPos) => buildLangWidget(view, node, issues, getPos)));
        });
        return DecorationSet.create(state.doc, decos);
      },
      handleKeyDown(view, event) {
        return handleCodeKey(view, event);
      },
      handleClick(view, pos, event) {
        return handleCodeClick(view, pos, event);
      },
      stopEvent(view, event) {
        return !!(event.target && event.target.closest && event.target.closest('.lang-picker'));
      }
    }
  });
}

const CodeUi = Extension.create({
  name: 'plainnotesCodeUi',
  addProseMirrorPlugins() {
    return [codeUiPlugin()];
  }
});

// Font size as a TextStyle attribute (no official package): A− / A+ step
// through FIXED_SIZES, stored as px. Unset = editor default (15px).
const FONT_SIZES = [8, 9, 10, 11, 12, 14, 18, 24, 32, 48, 72];
const FontSizeAttr = TextStyle.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      fontSize: {
        default: null,
        parseHTML: (el) => (el.style && el.style.fontSize) || null,
        renderHTML: (attrs) => (attrs.fontSize ? { style: `font-size: ${attrs.fontSize}` } : {})
      }
    };
  }
});
function currentFontPx() {
  try {
    const fed = focusedEditor();
    const v = fed ? fed.getAttributes('textStyle').fontSize : null;
    const n = parseInt(String(v || '').replace('px', ''), 10);
    return Number.isFinite(n) ? n : 15;
  } catch (e) {
    return 15;
  }
}
function stepFontSize(dir) {
  const fed = focusedEditor();
  if (!fed) return;
  const cur = currentFontPx();
  let next = dir > 0 ? FONT_SIZES.find((s) => s > cur) : [...FONT_SIZES].reverse().find((s) => s < cur);
  if (next == null) next = dir > 0 ? FONT_SIZES[FONT_SIZES.length - 1] : FONT_SIZES[0];
  let attrs = {};
  try { attrs = fed.getAttributes('textStyle') || {}; } catch (e) { attrs = {}; }
  fed.chain().focus().setMark('textStyle', { ...attrs, fontSize: next + 'px' }).run();
  renderToolbarState();
}

// Yjs-backed undo for the editor body (StarterKit history stays off under
// Collaboration). Remote-applied transactions carry { isChangeOrigin: true }
// in their ProseMirror meta — stats and undo treat those as peer edits.
function isRemoteYjsTx(t) {
  try {
    const md = (t && t.meta) || {};
    return Object.keys(md).some((k) => { const v = md[k]; return v && v.isChangeOrigin === true; });
  } catch (e) {
    return false;
  }
}
const YjsUndo = Extension.create({
  name: 'fernNoteYjsUndo',
  addKeyboardShortcuts() {
    return {
      'Mod-z': () => { try { if (session) session.undoNote(); } catch (e) {} return true; },
      'Mod-Shift-z': () => { try { if (session) session.redoNote(); } catch (e) {} return true; },
      'Mod-y': () => { try { if (session) session.redoNote(); } catch (e) {} return true; }
    };
  }
});

// ---------- paste ask: only when it really looks like code ----------
let pendingPaste = null;
let pasteTimer = null;
let pasteCommitting = false;
function showPasteBar() {
  $('pasteBar').classList.remove('hidden');
}
function hidePasteBar() {
  $('pasteBar').classList.add('hidden');
  pendingPaste = null;
  if (pasteTimer) { clearTimeout(pasteTimer); pasteTimer = null; }
}
function handlePasteCode(view, event) {
  const dt = event.clipboardData;
  const text = dt ? dt.getData('text/plain') : '';
  if (!text || !text.includes('\n')) return false;
  if (!event.target || !event.target.closest || !event.target.closest('#editor')) return false;
  try {
    if (view.state.selection.$from.parent.type.name === 'codeBlock') return false;
  } catch (e) { return false; }
  if (!looksLikeCode(text)) return false;
  // Only pastes that reach the offer count as pasted (see onUpdate stats).
  try { pendingPastedWords += countWordsText(text); } catch (e) { /* best-effort */ }
  // Let the normal paste happen; offer the conversion right after.
  const from = view.state.selection.from;
  setTimeout(() => {
    try {
      const cursor = view.state.selection.$cursor;
      const end = cursor ? cursor.pos : from;
      if (end <= from) return;
      pendingPaste = { from, end, text };
      showPasteBar();
      if (pasteTimer) clearTimeout(pasteTimer);
      pasteTimer = setTimeout(hidePasteBar, 15000);
    } catch (e) { /* editor torn down */ }
  }, 0);
  return false;
}
function insertPendingAsCode() {
  if (!pendingPaste || !editor) { hidePasteBar(); return; }
  pasteCommitting = true;
  try {
    const size = editor.state.doc.content.size;
    const from = Math.max(0, Math.min(pendingPaste.from, size - 1));
    const end = Math.max(from + 1, Math.min(pendingPaste.end, size - 1));
    // The doc moved under us (typing, remote edit, note switch): the stored
    // range no longer holds the pasted text, so refuse rather than convert
    // the wrong range.
    let current = '';
    try { current = editor.state.doc.textBetween(from, end); } catch (e) { current = ''; }
    if (current !== pendingPaste.text) {
      flashNote('That text moved — paste it again to convert it', true);
      hidePasteBar();
      return;
    }
    editor.chain().focus().setTextSelection({ from, to: end }).toggleCodeBlock().run();
  } catch (e) { /* range went stale */ }
  finally { pasteCommitting = false; }
  hidePasteBar();
}

// ---------- FernNote Lang: a tiny purpose-built language engine ----------
// Tokenizer -> symbols -> providers (hover, definition, references, rename,
// completion, diagnostics). Hand-rolled for code blocks so it stays offline,
// dependency-free, and measured in kilobytes instead of megabytes.
const WORD_RE = /[A-Za-z0-9_$]/;
const OP3 = ['===', '!=='];
const OP2 = ['=>', '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '++', '--', '<<', '>>', '**'];
const BUILTINS = {
  javascript: ['console', 'window', 'document', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Promise', 'setTimeout', 'setInterval', 'fetch', 'module', 'exports', 'require', 'process', 'parseInt', 'parseFloat', 'isNaN', 'arguments', 'globalThis'],
  typescript: ['console', 'window', 'document', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Promise', 'setTimeout', 'setInterval', 'fetch', 'module', 'exports', 'require', 'process', 'parseInt', 'parseFloat', 'isNaN', 'arguments', 'globalThis'],
  python: ['print', 'len', 'range', 'str', 'int', 'float', 'list', 'dict', 'set', 'tuple', 'open', 'self', 'cls', '__name__', '__init__', 'enumerate', 'zip', 'map', 'filter', 'sorted', 'reversed', 'isinstance', 'hasattr', 'getattr'],
  lua: ['print', 'require', 'pairs', 'ipairs', 'tostring', 'tonumber', 'table', 'string', 'math', 'os', 'self', 'true', 'false', 'nil', '_G'],
  default: []
};

function tokenizeBlock(text, lang) {
  const toks = [];
  const style = COMMENT_STYLES[langStyle(lang)] || COMMENT_STYLES.c;
  const triple = lang === 'python';
  const kw = new Set([...(CODE_KEYWORDS[lang] || CODE_KEYWORDS.default), 'true', 'false', 'null', 'undefined', 'True', 'False', 'None']);
  let i = 0, line = 1, col = 0;
  const n = text.length;
  const push = (t, v, start, l, c) => toks.push({ t, v, line: l, col: c, start, end: start + v.length });
  const consumeNewlines = (v, l, c) => {
    const parts = v.split('\n');
    if (parts.length === 1) return [l, c + v.length];
    return [l + parts.length - 1, parts[parts.length - 1].length];
  };
  while (i < n) {
    const ch = text[i];
    if (ch === '\n') { line++; col = 0; i++; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r') { col++; i++; continue; }
    let hit = null;
    for (const [o, c] of style.block) {
      if (text.startsWith(o, i)) { hit = [o, c]; break; }
    }
    if (hit) {
      const end = text.indexOf(hit[1], i + hit[0].length);
      const stop = end === -1 ? n : end + hit[1].length;
      const v = text.slice(i, stop);
      push('comment', v, i, line, col);
      [line, col] = consumeNewlines(v, line, col);
      i = stop;
      continue;
    }
    if (triple && (text.startsWith("'''", i) || text.startsWith('"""', i))) {
      const q = text.slice(i, i + 3);
      const end = text.indexOf(q, i + 3);
      const stop = end === -1 ? n : end + 3;
      const v = text.slice(i, stop);
      push('string', v, i, line, col);
      [line, col] = consumeNewlines(v, line, col);
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '\\') { j += 2; continue; }
        if (text[j] === ch) { j++; break; }
        if (text[j] === '\n' && ch !== '`') break;
        j++;
      }
      const v = text.slice(i, j);
      push('string', v, i, line, col);
      [line, col] = consumeNewlines(v, line, col);
      i = j;
      continue;
    }
    let isComment = false;
    for (const lc of style.line) {
      if (text.startsWith(lc, i)) { isComment = true; break; }
    }
    if (isComment) {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      push('comment', text.slice(i, stop), i, line, col);
      col += stop - i;
      i = stop;
      continue;
    }
    const num = text.slice(i).match(/^(?:0[xX][0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?)/);
    if (num) {
      push('number', num[0], i, line, col);
      col += num[0].length;
      i += num[0].length;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && WORD_RE.test(text[j])) j++;
      const v = text.slice(i, j);
      push(kw.has(v) ? 'keyword' : 'ident', v, i, line, col);
      col += v.length;
      i = j;
      continue;
    }
    let op = ch;
    if (OP3.includes(text.slice(i, i + 3))) op = text.slice(i, i + 3);
    else if (OP2.includes(text.slice(i, i + 2))) op = text.slice(i, i + 2);
    push('punct', op, i, line, col);
    col += op.length;
    i += op.length;
  }
  return toks;
}

function nextSig(toks, k) {
  for (let j = k; j < toks.length; j++) {
    if (toks[j].t !== 'comment' && toks[j].t !== 'string') return { tok: toks[j], idx: j };
  }
  return { tok: null, idx: -1 };
}
function prevSig(toks, k) {
  for (let j = k; j >= 0; j--) {
    if (toks[j].t !== 'comment' && toks[j].t !== 'string') return { tok: toks[j], idx: j };
  }
  return { tok: null, idx: -1 };
}

function parseBlock(text, lang) {
  const toks = tokenizeBlock(text, lang);
  const symbols = [];
  const defined = new Set();
  const lines = text.split('\n');
  const lineText = (l) => (lines[l - 1] || '').trim().slice(0, 90);
  const define = (name, kind, tok, detail) => {
    if (!name || defined.has(name)) {
      if (name && kind !== 'param') {
        const s = symbols.find((x) => x.name === name);
        if (s) return;
      } else if (name) return;
    }
    defined.add(name);
    if (kind !== 'param') symbols.push({ name, kind, line: tok.line, col: tok.col, start: tok.start, detail: detail || lineText(tok.line) });
  };
  const matchParen = (openIdx) => {
    let depth = 0;
    for (let j = openIdx; j < Math.min(toks.length, openIdx + 60); j++) {
      if (toks[j].v === '(') depth++;
      else if (toks[j].v === ')') {
        depth--;
        if (depth === 0) return j;
      }
    }
    return -1;
  };
  const collectParams = (openIdx) => {
    const close = matchParen(openIdx);
    if (close === -1) return;
    for (let j = openIdx + 1; j < close; j++) {
      if (toks[j].t === 'ident') define(toks[j].v, 'param', toks[j]);
    }
  };

  if (lang === 'javascript' || lang === 'typescript') {
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k];
      if (t.t === 'keyword' && t.v === 'import') {
        let j = k + 1;
        let guard = 0;
        while (j < toks.length && guard++ < 30) {
          const u = toks[j];
          if (u.t === 'string' || u.v === ';') break;
          if (u.t === 'keyword' && u.v === 'from') break;
          if (u.t === 'ident' && u.v !== 'as') define(u.v, 'import', u);
          j++;
        }
        continue;
      }
      if (t.t === 'keyword' && t.v === 'export' && nextSig(toks, k + 1).tok && nextSig(toks, k + 1).tok.v === '{') {
        let j = nextSig(toks, k + 1).idx + 1;
        let guard = 0;
        while (j < toks.length && guard++ < 30 && toks[j].v !== '}') {
          if (toks[j].t === 'ident' && toks[j].v !== 'as') {
            const after = nextSig(toks, j + 1).tok;
            if (!(after && after.t === 'ident')) define(toks[j].v, 'import', toks[j]);
          }
          j++;
        }
        continue;
      }
      if (t.t === 'keyword' && (t.v === 'function' || t.v === 'class')) {
        const nt = nextSig(toks, k + 1).tok;
        if (nt && nt.t === 'ident') {
          if (t.v === 'class') define(nt.v, 'class', nt);
          else {
            const op = nextSig(toks, toks.indexOf(nt) + 1).tok;
            if (op && op.v === '(') {
              collectParams(toks.indexOf(nt) + 1);
              define(nt.v, 'function', nt, `${nt.v}(${textBetweenParens(text, toks, toks.indexOf(nt) + 1)})`);
            } else define(nt.v, 'function', nt);
          }
        }
        continue;
      }
      if (t.t === 'keyword' && (t.v === 'const' || t.v === 'let' || t.v === 'var')) {
        const nt = nextSig(toks, k + 1);
        if (nt.tok && nt.tok.t === 'ident') {
          const after = nextSig(toks, nt.idx + 1).tok;
          if (after && (after.v === '{' || after.v === '[')) {
            let j = nt.idx + 1;
            let guard = 0;
            while (j < toks.length && guard++ < 30) {
              if (toks[j].t === 'ident') define(toks[j].v, 'variable', toks[j]);
              if (toks[j].v === '=' || toks[j].v === ';') break;
              j++;
            }
          } else {
            let kind = 'variable';
            for (let j = nt.idx + 1; j < Math.min(toks.length, nt.idx + 14); j++) {
              if (toks[j].v === '=>') { kind = 'function'; break; }
              if (toks[j].t === 'keyword' && (toks[j].v === 'function' || toks[j].v === 'class')) { kind = 'function'; break; }
              if (toks[j].v === ';') break;
            }
            define(nt.tok.v, kind, nt.tok);
          }
        }
        continue;
      }
      if (t.t === 'ident' && t.v === 'as') continue;
      if (t.t === 'ident') {
        const nx = nextSig(toks, k + 1).tok;
        const pv = prevSig(toks, k - 1).tok;
        if (nx && nx.v === '(') {
          let depth = 0, j = k + 1, found = false, braceAfter = false;
          for (; j < Math.min(toks.length, k + 42); j++) {
            if (toks[j].v === '(') depth++;
            else if (toks[j].v === ')') {
              depth--;
              if (depth === 0) {
                const after = nextSig(toks, j + 1).tok;
                braceAfter = !!(after && after.v === '{');
                found = true;
                break;
              }
            }
          }
          if (found && braceAfter && pv && (pv.v === '{' || pv.v === '}' || pv.v === ';' || pv.v === ':' || pv.v === '(')) {
            define(t.v, 'method', t);
            continue;
          }
        }
        if (nx && nx.v === '=' && !(nextSig(toks, toks.indexOf(nx) + 1).tok && ['=', '>'].includes(nextSig(toks, toks.indexOf(nx) + 1).tok.v))) {
          if (!(pv && pv.v === '.')) define(t.v, 'variable', t);
          continue;
        }
        if (nx && nx.v === '=>' ) {
          define(t.v, 'function', t);
          continue;
        }
      }
    }
    // (a, b) => arrow params: walk back from =>
    for (let k = 0; k < toks.length; k++) {
      if (toks[k].v === '=>') {
        const pv = prevSig(toks, k - 1);
        if (pv.tok && pv.tok.v === ')') {
          let depth = 0;
          for (let j = pv.idx; j >= Math.max(0, pv.idx - 24); j--) {
            if (toks[j].v === ')') depth++;
            else if (toks[j].v === '(') {
              depth--;
              if (depth === 0) {
                for (let m = j + 1; m < pv.idx; m++) {
                  if (toks[m].t === 'ident') define(toks[m].v, 'param', toks[m]);
                }
                break;
              }
            }
          }
        }
      }
    }
  } else if (lang === 'python') {
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k];
      if (t.t === 'keyword' && (t.v === 'def' || t.v === 'class')) {
        const nt = nextSig(toks, k + 1).tok;
        if (nt && nt.t === 'ident') {
          if (t.v === 'class') define(nt.v, 'class', nt);
          else {
            const op = nextSig(toks, toks.indexOf(nt) + 1).tok;
            if (op && op.v === '(') collectParams(toks.indexOf(nt) + 1);
            define(nt.v, 'function', nt);
          }
        }
        continue;
      }
      if (t.t === 'keyword' && t.v === 'import') {
        let j = k + 1, guard = 0;
        while (j < toks.length && guard++ < 24) {
          const u = toks[j];
          if (u.t === 'string' || u.v === ';' || u.v === '(' || u.v === ')') break;
          if (u.t === 'keyword' && (u.v === 'from' || u.v === 'import')) break;
          if (u.t === 'ident' && u.v !== 'as') define(u.v, 'import', u);
          j++;
        }
        continue;
      }
      if (t.t === 'keyword' && t.v === 'from') {
        let j = k + 1, guard = 0, sawImport = false;
        while (j < toks.length && guard++ < 30) {
          const u = toks[j];
          if (u.t === 'keyword' && u.v === 'import') { sawImport = true; j++; continue; }
          if (u.t === 'string' || u.v === ';' || u.v === '(' || u.v === ')') { j++; continue; }
          if (sawImport && u.t === 'ident' && u.v !== 'as') define(u.v, 'import', u);
          j++;
        }
        continue;
      }
      if (t.t === 'keyword' && t.v === 'for') {
        let j = k + 1, guard = 0;
        while (j < toks.length && guard++ < 12) {
          const u = toks[j];
          if (u.t === 'keyword' && u.v === 'in') break;
          if (u.t === 'ident') define(u.v, 'variable', u);
          j++;
        }
        continue;
      }
      if (t.t === 'ident' && t.v === 'as') {
        const nt = nextSig(toks, k + 1).tok;
        if (nt && nt.t === 'ident') define(nt.v, 'import', nt);
        continue;
      }
      if (t.t === 'ident') {
        const nx = nextSig(toks, k + 1).tok;
        const pv = prevSig(toks, k - 1).tok;
        if (nx && nx.v === '=' && !(nextSig(toks, toks.indexOf(nx) + 1).tok && nextSig(toks, toks.indexOf(nx) + 1).tok.v === '=')) {
          if (!(pv && (pv.v === '.' || (pv.t === 'keyword' && pv.v === 'as')))) define(t.v, 'variable', t);
        }
      }
    }
  } else if (lang === 'lua') {
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k];
      if (t.t === 'keyword' && t.v === 'function') {
        let name = '';
        let j = k + 1, guard = 0, lastIdent = null;
        while (j < toks.length && guard++ < 12) {
          const u = toks[j];
          if (u.t === 'ident') { name += (name ? '' : '') + u.v; lastIdent = u; }
          else if (u.v === '.' || u.v === ':') name += u.v;
          else if (u.v === '(') break;
          else break;
          j++;
        }
        if (lastIdent) define(name || lastIdent.v, 'function', lastIdent);
        continue;
      }
      if (t.t === 'keyword' && t.v === 'local') {
        const nt = nextSig(toks, k + 1);
        if (nt.tok && nt.tok.t === 'keyword' && nt.tok.v === 'function') {
          const nm = nextSig(toks, nt.idx + 1).tok;
          if (nm && nm.t === 'ident') define(nm.v, 'function', nm);
        } else if (nt.tok && nt.tok.t === 'ident') {
          let j = nt.idx, guard = 0;
          while (j < toks.length && guard++ < 12) {
            if (toks[j].t === 'ident') define(toks[j].v, 'variable', toks[j]);
            const nx2 = nextSig(toks, j + 1).tok;
            if (!nx2 || nx2.v !== ',') break;
            j = toks.indexOf(nx2) + 1;
            const nxt = nextSig(toks, j).tok;
            if (!nxt || nxt.t !== 'ident') break;
            j = toks.indexOf(nxt);
          }
        }
        continue;
      }
      if (t.t === 'keyword' && t.v === 'for') {
        let j = k + 1, guard = 0;
        while (j < toks.length && guard++ < 12) {
          const u = toks[j];
          if (u.t === 'keyword' && (u.v === 'in' || u.v === 'do')) break;
          if (u.t === 'ident') define(u.v, 'variable', u);
          j++;
        }
      }
    }
  }

  const builtins = new Set(BUILTINS[lang] || BUILTINS.default);
  const undefinedNames = [];
  const seenUndef = new Set();
  const fullParse = ['javascript', 'typescript', 'python', 'lua'].includes(lang);
  let jsonError = null;
  let dupKeys = [];
  if (lang === 'json') {
    try {
      JSON.parse(text);
    } catch (e) {
      const m = /position (\d+)/.exec(e.message || '');
      let ln = 1;
      if (m) {
        const p = Math.min(Number(m[1]), text.length);
        ln = text.slice(0, p).split('\n').length;
      }
      jsonError = { msg: `Invalid JSON: ${(e.message || 'parse error').split('\n')[0]} (line ${ln})` };
    }
    if (!jsonError) {
      const counts = new Map();
      const firstLine = new Map();
      let depth = 0;
      const stack = [];
      for (const tk of toks) {
        if (tk.t !== 'string' && (tk.v === '{' || tk.v === '[')) { stack.push(tk.v); depth++; continue; }
        if (tk.t !== 'string' && (tk.v === '}' || tk.v === ']')) { stack.pop(); depth--; continue; }
        if (tk.t === 'string') {
          const nx = toks[toks.indexOf(tk) + 1];
          if (nx && nx.v === ':' && depth === 1 && stack[stack.length - 1] === '{') {
            let key = tk.v;
            try { key = JSON.parse(tk.v); } catch (e) { /* keep raw */ }
            counts.set(key, (counts.get(key) || 0) + 1);
            if (!firstLine.has(key)) firstLine.set(key, tk.line);
          }
        }
      }
      for (const [k, c] of counts) {
        if (c > 1 && dupKeys.length < 4) dupKeys.push({ msg: `Duplicate key "${k}" (line ${firstLine.get(k)})` });
      }
    }
  }
  if (fullParse) {
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k];
      if (t.t !== 'ident' || defined.has(t.v) || builtins.has(t.v) || seenUndef.has(t.v)) continue;
      const pv = prevSig(toks, k - 1).tok;
      if (pv && (pv.v === '.' || pv.v === '@' || (pv.t === 'keyword' && pv.v === 'as'))) continue;
      const nx = nextSig(toks, k + 1).tok;
      if (nx && nx.v === ':' && pv && (pv.v === '{' || pv.v === ',')) continue;
      if (/^\d/.test(t.v)) continue;
      seenUndef.add(t.v);
      if (undefinedNames.length < 3) undefinedNames.push({ msg: `'${t.v}' is not defined (line ${t.line})` });
    }
  }
  return { toks, symbols, defined, undefinedNames, jsonError, dupKeys };
}
function textBetweenParens(text, toks, openIdx) {
  let depth = 0;
  let start = -1;
  for (let j = openIdx; j < Math.min(toks.length, openIdx + 40); j++) {
    if (toks[j].v === '(') {
      if (depth === 0) start = toks[j].end;
      depth++;
    } else if (toks[j].v === ')') {
      depth--;
      if (depth === 0 && start !== -1) {
        return text.slice(start, toks[j].start).replace(/\s+/g, ' ').trim().slice(0, 60);
      }
    }
  }
  return '';
}
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function countRefs(text, name) {
  try {
    const m = text.match(new RegExp('\\b' + escapeRegExp(name) + '\\b', 'g'));
    return m ? m.length : 0;
  } catch (e) { return 0; }
}
function tokenAt(toks, off) {
  for (const t of toks) {
    if (t.start <= off && off < t.end) return t;
  }
  return null;
}
function decodeJwtPayload(tok) {
  try {
    const parts = tok.split('.');
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(escape(atob(b64)));
    const obj = JSON.parse(json);
    if (!obj || typeof obj !== 'object') return null;
    const keys = Object.keys(obj);
    const head = keys.slice(0, 4).map((k) => `${k}: ${JSON.stringify(obj[k])}`).join(', ');
    return `JWT payload — ${head}${keys.length > 4 ? ` (+${keys.length - 4} more)` : ''}`;
  } catch (e) { return null; }
}
function openExternal(url) {
  try {
    if (hasNeutralino() && window.Neutralino && window.Neutralino.os && window.Neutralino.os.open) {
      window.Neutralino.os.open(url);
      return;
    }
  } catch (e) { /* fall through */ }
  try { window.open(url, '_blank', 'noopener'); } catch (e) { /* blocked */ }
}
const URL_RE = /https?:\/\/[^\s"'<>`\\]+/;
const JWT_RE = /\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*\b/;

function hoverFor(view, pos) {
  let $pos = null;
  try { $pos = view.state.doc.resolve(pos); } catch (e) { return null; }
  if (!$pos || $pos.parent.type.name !== 'codeBlock') return null;
  const lang = $pos.parent.attrs.language || 'none';
  const text = $pos.parent.textContent;
  const start = $pos.pos - $pos.parentOffset;
  const off = pos - start;
  const parsed = parseBlock(text, lang);
  const tok = tokenAt(parsed.toks, off);
  if (!tok) return null;
  const urlM = URL_RE.exec(tok.v);
  if (urlM) return { title: 'Link', body: urlM[0] + '  (Ctrl+Click opens it)' };
  if (tok.t === 'string') {
    const jwtM = JWT_RE.exec(tok.v);
    if (jwtM) {
      const info = decodeJwtPayload(jwtM[0]);
      if (info) return { title: 'Token', body: info };
    }
  }
  if (tok.t !== 'ident') return null;
  const sym = parsed.symbols.find((s) => s.name === tok.v);
  if (sym) {
    const refs = countRefs(text, tok.v);
    const kindMark = sym.kind === 'class' ? '■' : sym.kind === 'method' ? 'ƒ' : sym.kind === 'import' ? '⇄' : sym.kind === 'function' ? 'ƒ' : '×';
    return { title: `${kindMark} ${sym.name}`, body: `${sym.detail}  ·  line ${sym.line} · ${refs} reference${refs === 1 ? '' : 's'}` };
  }
  const und = parsed.undefinedNames.find((u) => u.msg.startsWith(`'${tok.v}'`));
  if (und) return { title: 'Problem', body: und.msg, warn: true };
  const refs = countRefs(text, tok.v);
  if (refs > 1) return { title: tok.v, body: `${refs} references in this block` };
  return null;
}
function jumpToLine(view, blockPos, line, col) {
  const node = view.state.doc.nodeAt(blockPos);
  if (!node || node.type.name !== 'codeBlock') return;
  const lines = (node.textContent || '').split('\n');
  const li = Math.max(1, Math.min(line, lines.length)) - 1;
  const off = lines.slice(0, li).join('\n').length + (li > 0 ? 1 : 0) + Math.min(col || 0, lines[li].length);
  const defPos = blockPos + 1 + off;
  const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, defPos));
  tr.scrollIntoView();
  view.dispatch(tr);
  view.focus();
}
function blockRangeOf(view) {
  const cursor = view.state.selection.$cursor;
  if (!cursor || cursor.parent.type.name !== 'codeBlock') return null;
  const start = cursor.pos - cursor.parentOffset;
  return { start, end: start + cursor.parent.nodeSize - 2, text: cursor.parent.textContent };
}
function showRenameBox(view) {
  hideRenameBox();
  const cursor = view.state.selection.$cursor;
  if (!cursor || cursor.parent.type.name !== 'codeBlock') return;
  const text = cursor.parent.textContent;
  const before = text.slice(0, cursor.parentOffset);
  const m = before.match(/[A-Za-z0-9_$]+$/);
  if (!m) return;
  const oldName = m[0];
  const box = document.createElement('div');
  box.id = 'renameBox';
  const input = document.createElement('input');
  input.type = 'text';
  input.value = oldName;
  input.spellcheck = false;
  input.autocomplete = 'off';
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'btn small';
  go.textContent = 'Rename';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'tool';
  cancel.textContent = '×';
  cancel.title = 'Cancel';
  const apply = () => {
    const next = (input.value || '').trim();
    hideRenameBox();
    if (!next || next === oldName || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(next)) return;
    const range = blockRangeOf(view);
    if (!range) return;
    const fresh = view.state.doc.textBetween(range.start, range.end, '\n', '\n');
    const replaced = fresh.replace(new RegExp('\\b' + escapeRegExp(oldName) + '\\b', 'g'), next);
    if (replaced !== fresh) {
      view.dispatch(view.state.tr.replaceWith(range.start, range.end, view.state.schema.text(replaced)));
      view.focus();
    }
  };
  go.addEventListener('click', apply);
  cancel.addEventListener('click', hideRenameBox);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') apply();
    else if (e.key === 'Escape') hideRenameBox();
  });
  input.addEventListener('mousedown', (e) => e.stopPropagation());
  box.appendChild(input);
  box.appendChild(go);
  box.appendChild(cancel);
  document.body.appendChild(box);
  try {
    const coords = view.coordsAtPos(cursor.pos);
    box.style.left = Math.max(8, Math.min(coords.left, window.innerWidth - 250)) + 'px';
    box.style.top = Math.min(coords.bottom + 6, window.innerHeight - 60) + 'px';
  } catch (e) { /* centered fallback via CSS */ }
  input.focus();
  input.select();
}
function hideRenameBox() {
  const el = $('renameBox');
  if (el) el.remove();
}
let hoverTimer = null;
function hideHover() {
  const el = $('hoverTip');
  if (el) el.remove();
  if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
}
function showHoverAt(clientX, clientY) {
  if (!editor) return;
  const view = editor.view;
  let pos = null;
  try { pos = view.posAtCoords({ left: clientX, top: clientY }); } catch (e) { return; }
  if (!pos) { hideHover(); return; }
  const info = hoverFor(view, pos.pos);
  if (!info) { hideHover(); return; }
  let tip = $('hoverTip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'hoverTip';
    document.body.appendChild(tip);
  }
  tip.innerHTML = '';
  const h = document.createElement('div');
  h.className = 'hover-title' + (info.warn ? ' warn' : '');
  h.textContent = info.title;
  const b = document.createElement('div');
  b.className = 'hover-body';
  b.textContent = info.body;
  tip.appendChild(h);
  tip.appendChild(b);
  tip.style.left = Math.max(8, Math.min(clientX + 14, window.innerWidth - 330)) + 'px';
  tip.style.top = Math.max(8, Math.min(clientY + 16, window.innerHeight - 90)) + 'px';
}
function handleCodeClick(view, pos, event) {
  if (!(event.ctrlKey || event.metaKey)) return false;
  let $pos = null;
  try { $pos = view.state.doc.resolve(pos); } catch (e) { return false; }
  if (!$pos || $pos.parent.type.name !== 'codeBlock') return false;
  const lang = $pos.parent.attrs.language || 'none';
  const text = $pos.parent.textContent;
  const start = $pos.pos - $pos.parentOffset;
  const parsed = parseBlock(text, lang);
  const tok = tokenAt(parsed.toks, pos - start);
  if (!tok) return false;
  const urlM = URL_RE.exec(tok.v);
  if (urlM) { openExternal(urlM[0]); return true; }
  if (tok.t !== 'ident') return false;
  const sym = parsed.symbols.find((s) => s.name === tok.v);
  if (!sym) return false;
  const lines = text.split('\n');
  const li = Math.max(1, Math.min(sym.line, lines.length)) - 1;
  const off = lines.slice(0, li).join('\n').length + (li > 0 ? 1 : 0) + Math.min(sym.col || 0, lines[li].length);
  const blockPos = start - 1;
  const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, blockPos + 1 + off));
  tr.scrollIntoView();
  view.dispatch(tr);
  view.focus();
  return true;
}

// ---------- projects ----------
async function attachSession() {
  if (session) { try { session.destroy(); } catch (e) {} session = null; }
  session = new CollabSession({
    displayName: settings.name,
    color: myColor(),
    avatar: settings.avatar,
    deviceId: settings.deviceId,
    onPeers: renderPeers,
    onStatus: (c) => { live = c; renderConn(); updateConnRow(); }
  });
  const p = activeProject();
  if (!settings.mpDisabled && settings.autoStart && p && p.room) {
    try { await session.ensureOnline(p.room, netOpts()); } catch (e) { /* offline start */ }
  }
  if (p && p.hostId === settings.deviceId && p.room) session.setHostClaim(p.room);
}

async function switchProject(id) {
  if (id === activeProjectId && session) return;
  renamingFolder = null;
  flushCurrent();
  destroyLive();
  syncProjectState();
  await saveProjects(projects);
  activeProjectId = id;
  const p = activeProject();
  notes = (p && p.notes) || [];
  openTabs = ((p && p.tabs) || []).filter((x) => byId(x));
  collapsed = new Set((p && p.collapsed) || []);
  folderOrder = Array.isArray(p && p.folderOrder) ? p.folderOrder.slice() : [];
  selection = { kind: null, ids: [] };
  anchor = null;
  await saveActiveProjectId(activeProjectId);
  await attachSession();
  closeModals();
  closeSplit();
  lbSelf = (p && p.lbSelf && typeof p.lbSelf === 'object') ? p.lbSelf : {};
  renderProjectBar();
  renderRoom();
  renderRoomSettings();
  if (openTabs.length > 0) await openNote(openTabs[openTabs.length - 1]);
  else if (notes.length > 0) await openNote(sortedNotes()[0].id);
  else await showEmpty();
}

function defaultProject(name) {
  return { id: uid(), name: name || 'My Notes', dir: null, kind: 'friends', leaderboard: true, lbSelf: {}, notes: [], tabs: [], collapsed: [], folderOrder: [], sorts: {}, folderColors: {}, versions: {}, trash: [], room: genCode(), roomKey: genSecret(), hostId: (typeof settings !== 'undefined' && settings.deviceId) || null };
}

async function deleteProject(id) {
  projects = projects.filter((p) => p.id !== id);
  undoStack = undoStack.filter((e) => e.projectId !== id);
  redoStack = redoStack.filter((e) => e.projectId !== id);
  if (projects.length === 0) projects = [defaultProject('My Notes')];
  if (activeProjectId === id || !activeProject()) {
    await switchProject(projects[0].id);
  } else {
    await saveProjects(projects);
  }
  renderProjectBar();
  // Disk folders are never touched — deleting a project only forgets it in the app.
}

function renderProjectBar() {
  const p = activeProject();
  $('projectName').textContent = (p && p.name) || 'No project';
}

function renderProjectList() {
  const box = $('projectList');
  box.innerHTML = '';
  for (const p of projects) {
    const row = document.createElement('div');
    row.className = 'project-row' + (p.id === activeProjectId ? ' active' : '');
    const sub = `${(p.notes || []).length} notes · ${p.dir ? p.dir : 'in app'}`;
    row.innerHTML =
      `<div class="pi"><div class="pn">${esc(p.name)}</div><div class="ps">${esc(sub)}</div></div>` +
      `<button class="px" title="Delete project">×</button>`;
    row.addEventListener('click', (e) => {
      if (e.target.classList.contains('px')) return;
      closeModals();
      switchProject(p.id);
    });
    row.querySelector('.px').addEventListener('click', async (e) => {
      e.stopPropagation();
      await deleteProject(p.id);
      renderProjectList();
      renderProjectBar();
    });
    box.appendChild(row);
  }
}

// ----- new-project scaffold (one folder, one plain text file, nothing else) -----
function safeFolderName(name) {
  return (name || '').trim().replace(/[\\/:*?"<>|]/g, '').slice(0, 60) || 'Untitled project';
}
function joinDiskPath(a, b) {
  return a.replace(/[/\\]+$/, '') + '/' + b;
}
function welcomeText(name) {
  return `${name}\nA fresh FernNote project.\n\nNotes/\n  Welcome.txt (this file)\n\nOpen Multiplayer in the app and send the room code to write together.`;
}
function welcomeHtml(name) {
  return `<h1>Welcome</h1><p>A fresh page in ${esc(name)}.</p><p>Open <b>Multiplayer</b> and send the code to write together.</p>`;
}
function showProjectError(msg) {
  const el = $('projectError');
  el.textContent = msg;
  el.classList.remove('hidden');
}
function updateProjectPreview() {
  const name = safeFolderName($('projectNameInput').value);
  const dir = $('projectDirInput').value.trim();
  $('projectPreview').textContent = dir
    ? `${joinDiskPath(dir, name)}/\n  Notes/\n    Welcome.txt`
    : 'In-app project — no folder will be created on disk.';
}
async function openNewProjectModal() {
  $('projectNameInput').value = '';
  $('projectDirInput').value = '';
  $('projectError').classList.add('hidden');
  const desktop = hasNeutralino();
  $('projectBrowse').style.display = desktop ? '' : 'none';
  $('projectDirInput').disabled = !desktop;
  $('projectDirInput').placeholder = desktop ? 'Choose a folder on disk (optional)' : 'Desktop app only';
  if (desktop) {
    if (settings.defaultDir) $('projectDirInput').value = settings.defaultDir;
    else {
      try {
        const docs = await window.Neutralino.os.getPath('documents');
        if (docs) $('projectDirInput').value = docs;
      } catch (e) { /* leave empty */ }
    }
  }
  updateProjectPreview();
  openModal('newProject');
}
async function browseProjectDir() {
  const picked = await pickFolder($('projectDirInput').value.trim());
  if (picked) {
    $('projectDirInput').value = picked;
    updateProjectPreview();
  }
}
async function createProject() {
  const rawName = $('projectNameInput').value;
  const name = (rawName || '').trim().slice(0, 80) || 'Untitled project';
  const dir = $('projectDirInput').value.trim();
  let projPath = null;
  if (dir) {
    if (!hasNeutralino()) {
      showProjectError('Folders on disk need the desktop app. Clear the location to make an in-app project.');
      return;
    }
    projPath = joinDiskPath(dir, safeFolderName(name));
    try {
      // Refuse to touch anything that already exists — only fresh scaffolds.
      await window.Neutralino.filesystem.getStats(projPath);
      showProjectError('That folder already exists. Pick another name or location.');
      return;
    } catch (e) { /* missing — good, we can create it */ }
    try {
      await window.Neutralino.filesystem.createDirectory(projPath);
      await window.Neutralino.filesystem.createDirectory(joinDiskPath(projPath, 'Notes'));
      await window.Neutralino.filesystem.writeFile(
        joinDiskPath(joinDiskPath(projPath, 'Notes'), 'Welcome.txt'),
        welcomeText(name)
      );
    } catch (e) {
      showProjectError('Could not create the folder. Check the location and try again.');
      return;
    }
  }
  const proj = { id: uid(), name, dir: projPath, kind: 'friends', leaderboard: true, lbSelf: {}, notes: [], tabs: [], collapsed: [], folderOrder: [], sorts: {}, folderColors: {}, versions: {}, trash: [], room: genCode(), roomKey: genSecret(), hostId: settings.deviceId || null };
  projects.push(proj);
  await saveProjects(projects);
  // A fresh project starts with a fresh history: Ctrl+Z here must never
  // yank you back into the previous project to undo there.
  undoStack = [];
  redoStack = [];
  closeModals();
  await switchProject(proj.id);
}

// ---------- leaderboards: per-device writing stats, task-manager style ----------
const LB_PEERS_KEY = 'plainnotes.lb.v1';
const LB_PAGE_SIZE = 8;
let lbSelf = {}; // noteId -> {w,p,t,e} for this device
let lbSort = { key: 'written', dir: -1 };
let lbPage = 1;
let lbNoteId = null;
let lbTimer = null;
let lbLastSave = 0;
let lastWords = 0;
let pendingPastedWords = 0;
let lastActivity = 0;
let lastActivityNote = null; // which note the last edit belonged to (leaderboard time goes there, not wherever you idled to)
let lbDirty = false;

function lbSelfFor(noteId) {
  if (!lbSelf[noteId]) lbSelf[noteId] = { w: 0, p: 0, t: 0, e: 0 };
  return lbSelf[noteId];
}
function countWordsText(t) {
  const m = (t || '').trim().match(/\S+/g);
  return m ? m.length : 0;
}
function broadcastLb() {
  if (!session || !activeId) return;
  try { session.setStats(activeId, lbSelfFor(activeId)); } catch (e) { /* offline */ }
  lbDirty = false;
}
function loadLbPeers() {
  try {
    const raw = localStorage.getItem(LB_PEERS_KEY);
    const p = raw ? JSON.parse(raw) : null;
    return p && typeof p === 'object' ? p : {};
  } catch (e) { return {}; }
}
function saveLbPeers(store) {
  try { localStorage.setItem(LB_PEERS_KEY, JSON.stringify(store)); } catch (e) { /* full */ }
}
function lbBucket() {
  const p = activeProject();
  const store = loadLbPeers();
  const pk = (p && p.id) || 'none';
  if (!store[pk]) store[pk] = {};
  if (!store[pk][lbNoteId]) store[pk][lbNoteId] = {};
  return { store, bucket: store[pk][lbNoteId] };
}
function fmtLbTime(ms) {
  const s = Math.floor((ms || 0) / 1000);
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ' + (s % 60) + 's';
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
}
function noteLbRows() {
  const dev = settings.deviceId;
  const { store, bucket } = lbBucket();
  const me = lbSelfFor(lbNoteId);
  bucket[dev] = { name: settings.name, color: myColor(), avatar: settings.avatar || null, stats: { ...me }, seen: Date.now(), self: true };
  if (session) {
    for (const u of session.getAwarenessUsers()) {
      if (!u.deviceId || u.deviceId === dev) continue;
      if (!u.stats || (u.statsNote && u.statsNote !== lbNoteId)) continue;
      const prev = bucket[u.deviceId] || {};
      bucket[u.deviceId] = {
        name: u.name || prev.name || 'anon',
        color: u.color || prev.color || '#999',
        avatar: u.avatar !== undefined ? u.avatar : (prev.avatar || null),
        stats: { w: u.stats.w | 0, p: u.stats.p | 0, t: u.stats.t | 0, e: u.stats.e | 0 },
        seen: Date.now(),
        self: false
      };
    }
  }
  const now = Date.now();
  const rows = Object.entries(bucket).map(([id, r]) => ({
    id,
    name: r.name || 'anon',
    color: r.color || '#999',
    avatar: r.avatar || null,
    stats: r.stats || { w: 0, p: 0, t: 0, e: 0 },
    self: !!r.self,
    online: !!r.self || (now - (r.seen || 0) < 45000)
  }));
  if (Date.now() - lbLastSave > 10000) { lbLastSave = Date.now(); saveLbPeers(store); }
  return rows;
}
function lbStatVal(r, key) {
  return key === 'written' ? r.stats.w : key === 'pasted' ? r.stats.p : key === 'time' ? r.stats.t : r.stats.e;
}
function lbStatText(r, key) {
  return key === 'time' ? fmtLbTime(r.stats.t) : String(lbStatVal(r, key));
}
function renderLb() {
  const n = byId(lbNoteId);
  $('lbNote').textContent = n ? (n.title || 'Untitled') : '—';
  document.querySelectorAll('#lbHeadRow .lb-col').forEach((c) => {
    const on = c.dataset.sort === lbSort.key;
    c.classList.toggle('on', on);
    c.innerHTML = '';
    const t = document.createElement('span');
    t.textContent = c.dataset.label || c.dataset.sort;
    c.appendChild(t);
    if (on) {
      const a = document.createElement('span');
      a.className = 'lb-arrow';
      a.textContent = lbSort.dir === -1 ? ' ▼' : ' ▲';
      c.appendChild(a);
    }
  });
  let rows = noteLbRows();
  rows.sort((a, b) => {
    const d = (lbStatVal(a, lbSort.key) - lbStatVal(b, lbSort.key)) * (lbSort.dir === 1 ? 1 : -1);
    return d !== 0 ? d : String(a.name).localeCompare(String(b.name));
  });
  const pages = Math.max(1, Math.ceil(rows.length / LB_PAGE_SIZE));
  lbPage = Math.min(Math.max(1, lbPage), pages);
  $('lbPage').textContent = lbPage + ' / ' + pages;
  const box = $('lbRows');
  box.innerHTML = '';
  rows.slice((lbPage - 1) * LB_PAGE_SIZE, lbPage * LB_PAGE_SIZE).forEach((r, i) => {
    const rank = (lbPage - 1) * LB_PAGE_SIZE + i + 1;
    const row = document.createElement('div');
    row.className = 'lb-row' + (r.self ? ' me' : '') + (r.online ? '' : ' away');
    row.title = r.online ? r.name : (r.name + ' · away');
    const rk = document.createElement('span');
    rk.className = 'lb-rank' + (rank <= 3 ? ' r' + rank : '');
    rk.textContent = rank;
    const who = document.createElement('span');
    who.className = 'lb-who';
    const av = document.createElement('div');
    av.className = 'avatar xs';
    av.style.background = r.color;
    setAvatarContent(av, r);
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = r.name;
    who.appendChild(av);
    who.appendChild(nm);
    if (r.self) {
      const you = document.createElement('span');
      you.className = 'you';
      you.textContent = 'you';
      who.appendChild(you);
    }
    row.appendChild(rk);
    row.appendChild(who);
    for (const key of ['written', 'pasted', 'time', 'edits']) {
      const c = document.createElement('span');
      c.className = 'lb-cell' + (lbSort.key === key ? ' on' : '');
      c.textContent = lbStatText(r, key);
      row.appendChild(c);
    }
    box.appendChild(row);
  });
}
function openLeaderboard() {
  const p = activeProject();
  if (p && p.leaderboard === false) { flashNote('Leaderboard is off — enable it in Room settings'); return; }
  const n = activeNote();
  if (!n) { flashNote('Open a note first'); return; }
  lbNoteId = n.id;
  lbSort = { key: 'written', dir: -1 };
  lbPage = 1;
  renderLb();
  openModal('leaderboard');
  if (lbTimer) clearInterval(lbTimer);
  lbTimer = setInterval(() => {
    if ($('lbModal').classList.contains('hidden')) { clearInterval(lbTimer); lbTimer = null; return; }
    renderLb();
  }, 2000);
}
function renderRoomModal() {
  const p = activeProject();
  if ($('roomProjectLine')) $('roomProjectLine').textContent = p ? `Project · ${p.name}` : 'No project';
  // status
  const pill = document.querySelector('#roomModal .room-status');
  if (pill) pill.classList.toggle('live', !!live);
  if ($('roomStatusText')) $('roomStatusText').textContent = live ? 'Live' : 'Offline';
  if ($('roomPeerCount')) {
    const n = livePeerCount();
    $('roomPeerCount').textContent = n === 0 ? 'just you' : `${n} peer${n === 1 ? '' : 's'} with you`;
  }
  if ($('roomConnBtn')) $('roomConnBtn').textContent = live ? 'Disconnect' : 'Connect';
  // room code
  if ($('roomCodeEl')) $('roomCodeEl').textContent = (p && p.room) || '—';
  // relay status (async probe, never blocks the panel)
  if ($('roomRelayState')) {
    $('roomRelayState').textContent = 'checking…';
    const url = activeRelayUrl();
    const seq = (roomModalSeq = (roomModalSeq + 1) >>> 0);
    checkRelay(url).then((ok) => {
      if (seq !== roomModalSeq) return; // a newer open superseded this probe
      const el = $('roomRelayState');
      if (!el || !el.isConnected) return;
      if (ok) el.textContent = 'relay online (' + url + ')';
      else if (url === F2F_RELAY_URL) el.textContent = 'relay offline — start it: node f2f/relay.cjs (friends on other machines need a shared address in Settings → Connection)';
      else el.textContent = 'relay offline (' + url + ') — both friends must use the same reachable address';
    });
  }
  // room password: explicit lock state so a missing password never reads as a bug
  if ($('roomPwEl')) $('roomPwEl').textContent = (p && p.roomKey) ? (p.roomKey) : 'none (unprotected)';
  // host
  const mine = canConfigureRoom();
  if ($('roomHostLine')) {
    const host = resolveHost();
    if (!host) {
      const others = livePeerCount();
      $('roomHostLine').textContent = others > 0 ? 'No host right now' : 'You host this room';
    } else {
      $('roomHostLine').textContent = 'Host: ' + (host === settings.deviceId ? 'you' : (hostDisplayName(host) || 'a peer'));
    }
  }
  if ($('roomClaimBtn')) {
    const show = !resolveHost() && livePeerCount() > 0;
    $('roomClaimBtn').classList.toggle('hidden', !show);
  }
  // host-gated controls
  for (const id of ['roomLbToggle', 'roomNewBtn', 'roomPwNew']) {
    const el = $(id);
    if (!el) continue;
    el.disabled = !mine;
    el.title = mine ? '' : 'Only the host can change room settings';
  }
  if ($('roomMaxPeers')) {
    const locked = !mine;
    $('roomMaxPeers').querySelectorAll('button').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.val) === settings.maxPeers);
      b.disabled = locked;
      b.title = locked ? 'Only the host can change room settings' : '';
    });
    $('roomMaxPeers').classList.toggle('locked', locked);
  }
  // personal controls (never gated)
  if ($('roomLbToggle') && p) $('roomLbToggle').checked = p.leaderboard !== false;
  if ($('roomPresenceNote')) $('roomPresenceNote').checked = !settings.presence || settings.presence.showNote !== false;
  if ($('roomPeerAlerts')) $('roomPeerAlerts').checked = !settings.presence || settings.presence.peerAlerts !== false;
  const ob = $('roomLbOpen');
  if (ob) ob.disabled = !p || p.leaderboard === false;
  const note = $('roomHostNote');
  if (note) note.style.display = mine ? 'none' : '';
}

// ---------- editor ----------
function destroyLive() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (titleTreeTimer) { clearTimeout(titleTreeTimer); titleTreeTimer = null; }
  try { hidePasteBar(); } catch (e) { /* bar lives with the editor */ }
  if (editor) { try { editor.destroy(); } catch (e) {} editor = null; }
}
function focusedEditor() {
  return (focusedPane === 'split' && splitEditor) ? splitEditor : editor;
}
function destroySplit() {
  if (splitEditor) { try { splitEditor.destroy(); } catch (e) {} splitEditor = null; }
  try { if (splitUndo) splitUndo.destroy(); } catch (e) {}
  splitUndo = null;
  splitId = null;
  if (focusedPane === 'split') focusedPane = 'main';
  const w = $('splitWrap');
  if (w) { w.classList.add('hidden'); }
  try { $('paperWrap').classList.remove('split-open'); } catch (e) {}
  const t = $('splitToggle');
  if (t) t.classList.remove('on');
}
async function openSplit(id) {
  const note = byId(id) || byId(activeId);
  if (!note) { flashNote('Open a note first', true); return; }
  if (note.id === activeId) {
    // Same note twice is pointless: pick the most recent other tab instead.
    const other = openTabs.map(byId).filter((n) => n && n.id !== activeId).pop() || notes.filter((n) => n.id !== activeId).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (!other) { flashNote('Open a second note first — split needs two notes', true); return; }
    return openSplit(other.id);
  }
  flushCurrent();
  destroySplit();
  splitId = note.id;
  const frag = session.fragmentFor(splitId);
  const startHtml = (frag.length === 0 && note.html) ? note.html : undefined;
  splitEditor = makeSplitEditor(frag, startHtml);
  try { splitUndo = new Y.UndoManager(frag, { captureTimeout: 500 }); } catch (e) { splitUndo = null; }
  $('splitWrap').classList.remove('hidden');
  $('splitToggle').classList.add('on');
  $('paperWrap').classList.add('split-open');
  renderSplitHead();
  focusedPane = 'split';
  try { splitEditor.commands.focus(); } catch (e) { /* headless */ }
}
function renderSplitHead() {
  const n = splitId ? byId(splitId) : null;
  const el = $('splitTitle');
  if (el) el.textContent = n ? ((n.pinned ? '📌 ' : '') + (folderOf(n) ? folderOf(n) + ' / ' : '') + (n.title || 'Untitled')) : '—';
  const t = $('splitToggle');
  if (t) t.classList.toggle('on', !!splitId);
}
function closeSplit() {
  flushCurrent();
  destroySplit();
  renderSplitHead();
}

function safePeerColor(c) {
  return /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(String(c || '')) ? c : '#999';
}
function cursorRender(user) {
  const color = safePeerColor(user && user.color);
  const cursor = document.createElement('span');
  cursor.classList.add('collaboration-cursor__caret');
  cursor.setAttribute('style', `border-color: ${color}`);
  const label = document.createElement('div');
  label.classList.add('collaboration-cursor__label');
  label.setAttribute('style', `background-color: ${color}`);
  label.textContent = user.name;
  cursor.appendChild(label);
  return cursor;
}

function makeEditor(frag, startHtml) {
  const extensions = [
    StarterKit.configure({ history: false, codeBlock: false }),
    YjsUndo,
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: (settings.code && settings.code.defaultLang) || null }),
    CodeUi,
    Underline,
    Link.configure({ openOnClick: false, autolink: true }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder: 'Start writing… Type # + space for a heading, [] for a task.' }),
    CharacterCount,
    TextStyle,
    FontSizeAttr,
    FontFamily.configure({ types: ['textStyle'] }),
    Color.configure({ types: ['textStyle'] }),
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Subscript,
    Superscript,
    Collaboration.configure({ fragment: frag })
  ];
  // Live cursors only exist while attached to the room; offline is plain local editing.
  if (session && session.provider) {
    extensions.push(CollaborationCursor.configure({
      provider: session.provider,
      user: { name: settings.name, color: myColor() },
      render: cursorRender
    }));
  }
  return new Editor({
    element: $('editor'),
    extensions,
    content: startHtml,
    editorProps: {
      attributes: { spellcheck: (settings.editor || {}).spellcheck === false ? 'false' : 'true' },
      handlePaste: (view, event) => handlePasteCode(view, event)
    },
    onUpdate: ({ transaction } = {}) => {
      hideHover();
      if (pendingPaste && !pasteCommitting) hidePasteBar();
      if (compState && !compAccepting) refreshCompletion();
      const n = activeNote();
      if (!n || !editor) return;
      if (isRemoteYjsTx(transaction)) { updateCounts(); renderToolbarState(); return; }
      n.html = editor.getHTML();
      n.updatedAt = Date.now();
      updateCounts();
      schedulePersist();
      try {
        const w = editor.storage.characterCount.words();
        const delta = w - lastWords;
        lastWords = w;
        const s = lbSelfFor(activeId);
        const pasted = pendingPastedWords;
        pendingPastedWords = 0;
        s.w += Math.max(0, delta - pasted);
        s.p += pasted;
        s.e += 1;
        lastActivity = Date.now();
        lastActivityNote = activeId;
        lbDirty = true;
      } catch (e) { /* stats are best-effort */ }
    },
    onTransaction: ({ transaction } = {}) => { if (!isRemoteYjsTx(transaction)) renderToolbarState(); }
  });
}

function makeSplitEditor(frag, startHtml) {
  const extensions = [
    StarterKit.configure({ history: false, codeBlock: false }),
    Extension.create({
      name: 'fernNoteSplitUndo',
      addKeyboardShortcuts() {
        return {
          'Mod-z': () => { try { if (splitUndo) splitUndo.undo(); } catch (e) {} return true; },
          'Mod-Shift-z': () => { try { if (splitUndo) splitUndo.redo(); } catch (e) {} return true; },
          'Mod-y': () => { try { if (splitUndo) splitUndo.redo(); } catch (e) {} return true; }
        };
      }
    }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: (settings.code && settings.code.defaultLang) || null }),
    CodeUi,
    Underline,
    Link.configure({ openOnClick: false, autolink: true }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder: 'Second note — compare or copy over.' }),
    CharacterCount,
    TextStyle,
    FontSizeAttr,
    FontFamily.configure({ types: ['textStyle'] }),
    Color.configure({ types: ['textStyle'] }),
    Highlight.configure({ multicolor: true }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Subscript,
    Superscript,
    Collaboration.configure({ fragment: frag })
  ];
  const ed = new Editor({
    element: $('editor2'),
    extensions,
    content: startHtml,
    editorProps: {
      attributes: { spellcheck: (settings.editor || {}).spellcheck === false ? 'false' : 'true' }
    },
    onUpdate: ({ transaction } = {}) => {
      if (!splitId || !splitEditor) return;
      if (isRemoteYjsTx(transaction)) { renderToolbarState(); return; }
      const s = byId(splitId);
      if (s) {
        try { s.html = splitEditor.getHTML(); } catch (e) {}
        s.updatedAt = Date.now();
      }
      renderSplitHead();
      schedulePersist();
    },
    onTransaction: ({ transaction } = {}) => { if (!isRemoteYjsTx(transaction)) renderToolbarState(); }
  });
  try {
    ed.view.dom.addEventListener('focus', () => { focusedPane = 'split'; renderToolbarState(); });
    ed.view.dom.addEventListener('mousedown', () => { focusedPane = 'split'; });
  } catch (e) { /* focus tracking is best-effort */ }
  return ed;
}

// Rebind the open note to the session (e.g. after going online/offline).
async function rebindEditor() {
  const n = activeNote();
  if (!n || !editor) return;
  flushCurrent();
  const id = activeId;
  const keepSplit = splitId;
  destroyLive();
  destroySplit();
  await openNote(id);
  if (keepSplit && byId(keepSplit)) {
    try { await openSplit(keepSplit); } catch (e) { /* split is optional */ }
    focusedPane = 'main';
  }
}

async function openNote(id) {
  const note = byId(id);
  if (!note) return;
  if (id === activeId && editor) { $('docTitle').focus(); $('docTitle').select(); return; }
  const mySeq = (openNoteSeq = (openNoteSeq + 1) >>> 0);
  flushCurrent();
  destroyLive();
  try { hidePasteBar(); } catch (e) { /* no bar yet */ }
  activeId = id;
  if (session) session.setOpenNote(settings.presence && settings.presence.showNote === false ? null : id);
  // Most-recent-last: closing the active tab returns to the tab used before it.
  openTabs = openTabs.filter((x) => x !== id && byId(x));
  openTabs.push(id);
  $('docTitle').value = note.title || 'Untitled';
  sizeDocTitle();
  const _jc = $('rbJoinCode');
  if (_jc) _jc.value = '';
  $('paper').classList.remove('hidden');
  $('emptyState').classList.add('hidden');
  document.body.classList.remove('no-note');

  await session.whenSynced();
  // IndexedDB is local only — give the WebRTC mesh a beat so a peer's
  // content is in the fragment before we decide it is "empty".
  try { await session.whenProviderSynced(600); } catch (e) { /* offline */ }
  if (mySeq !== openNoteSeq || id !== activeId) return; // superseded: a newer open owns the editor now
  const frag = session.fragmentFor(id);
  const startHtml = (frag.length === 0 && note.html) ? note.html : undefined;
  editor = makeEditor(frag, startHtml);
  try { if (session) session.attachUndo(frag); } catch (e) { /* undo is best-effort */ }
  try { attachSlashListener(); } catch (e) { /* slash is optional */ }
  try {
    editor.view.dom.addEventListener('focus', () => { focusedPane = 'main'; renderToolbarState(); });
    editor.view.dom.addEventListener('mousedown', () => { focusedPane = 'main'; });
  } catch (e) { /* focus tracking is best-effort */ }
  try { lastWords = editor.storage.characterCount.words(); } catch (e) { lastWords = 0; }
  pendingPastedWords = 0;
  // Opening is not editing: no clock starts until the first keystroke here.
  lastActivity = 0;
  lastActivityNote = id;
  broadcastLb();
  updateCounts();
  renderToolbarState();
  renderTree();
  persist();
}

function updateCounts() {
  const el = $('counts');
  if (!el) return;
  try {
    const w = editor.storage.characterCount.words();
    const c = editor.storage.characterCount.characters();
    el.textContent = `${w} words · ${c} chars`;
  } catch (e) {
    el.textContent = '';
  }
}

function renderToolbarState() {
  const fed = focusedEditor();
  if (!fed) return;
  const map = [
    ['bold', 'bold'], ['italic', 'italic'], ['underline', 'underline'], ['strike', 'strike'],
    ['sub', 'subscript'], ['sup', 'superscript'],
    ['h1', 'heading', { level: 1 }], ['h2', 'heading', { level: 2 }], ['h3', 'heading', { level: 3 }],
    ['para', 'paragraph'],
    ['bullet', 'bulletList'], ['ordered', 'orderedList'], ['task', 'taskList'],
    ['quote', 'blockquote'], ['code', 'codeBlock'],
    ['alignLeft', { textAlign: 'left' }], ['alignCenter', { textAlign: 'center' }],
    ['alignRight', { textAlign: 'right' }], ['alignJustify', { textAlign: 'justify' }]
  ];
  document.querySelectorAll('#toolbar button[data-cmd]').forEach((btn) => {
    const cmd = btn.getAttribute('data-cmd');
    const found = map.find((m) => m[0] === cmd);
    if (!found) { btn.classList.remove('on'); return; }
    try {
      const on = found[2]
        ? (typeof found[1] === 'string' ? fed.isActive(found[1], found[2]) : fed.isActive(found[2]))
        : fed.isActive(found[1]);
      btn.classList.toggle('on', !!on);
    } catch (e) { btn.classList.remove('on'); }
  });
  // Live labels: current font + size in their tooltips.
  try {
    const fb = document.querySelector('#toolbar button[data-cmd="fontFamily"] .tb-label');
    if (fb) {
      let ff = '';
      try { ff = fed.getAttributes('textStyle').fontFamily || ''; } catch (e) {}
      fb.textContent = shortFontName(ff);
      const fbtn = document.querySelector('#toolbar button[data-cmd="fontFamily"]');
      if (fbtn) fbtn.title = ff ? 'Font: ' + ff : 'Font';
    }
    const px = currentFontPx() + 'px';
    const sd = document.querySelector('#toolbar button[data-cmd="sizeDown"]');
    if (sd) sd.title = 'Smaller text (now ' + px + ')';
    const su = document.querySelector('#toolbar button[data-cmd="sizeUp"]');
    if (su) su.title = 'Bigger text (now ' + px + ')';
  } catch (e) { /* labels are decorative */ }
}

const FONTS = [
  ['Default', ''],
  ['Arial', 'Arial, sans-serif'],
  ['Georgia', 'Georgia, serif'],
  ['Times New Roman', '"Times New Roman", serif'],
  ['Courier New', '"Courier New", monospace'],
  ['Verdana', 'Verdana, sans-serif'],
  ['Trebuchet MS', '"Trebuchet MS", sans-serif']
];
function shortFontName(ff) {
  const s = String(ff || '').toLowerCase();
  for (const [name, val] of FONTS) {
    if (!val) continue;
    const first = val.split(',')[0].replace(/"/g, '').trim().toLowerCase();
    if (s.includes(first)) return name;
  }
  return 'Font';
}
function pickFont(btnEl) {
  const fed = focusedEditor();
  if (!fed) return;
  let cur = '';
  try { cur = fed.getAttributes('textStyle').fontFamily || ''; } catch (e) {}
  const r = (btnEl && btnEl.getBoundingClientRect) ? btnEl.getBoundingClientRect() : null;
  const x = r ? r.left : Math.max(8, window.innerWidth / 2 - 110);
  const y = r ? r.bottom + 4 : 200;
  showMenu(x, y, FONTS.map(([name, val]) => ({
    label: (((cur === val) || (!cur && !val)) ? '✓ ' : '') + name,
    action: () => {
      try {
        if (!val) {
          let a = {};
          try { a = { ...(fed.getAttributes('textStyle') || {}) }; } catch (e) {}
          delete a.fontFamily;
          fed.chain().focus().setMark('textStyle', a).run();
        } else {
          fed.chain().focus().setFontFamily(val).run();
        }
      } catch (e) { /* font is decorative */ }
      renderToolbarState();
    }
  })));
}
function pickColor(kind) {
  const fed0 = focusedEditor();
  if (!fed0) return;
  try {
    const input = document.createElement('input');
    input.type = 'color';
    input.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;';
    input.setAttribute('aria-hidden', 'true');
    let cur = '';
    try {
      cur = kind === 'text'
        ? (fed0.getAttributes('textStyle').color || '')
        : (fed0.getAttributes('highlight').color || '');
    } catch (e) {}
    input.value = /^#[0-9a-fA-F]{6}$/.test(cur) ? cur : (kind === 'text' ? '#161616' : '#ffff00');
    input.addEventListener('input', () => {
      try {
        const fed = focusedEditor();
        if (!fed) return;
        if (kind === 'text') {
          let a = {};
          try { a = { ...(fed.getAttributes('textStyle') || {}) }; } catch (e) {}
          fed.chain().focus().setMark('textStyle', { ...a, color: input.value }).run();
        } else {
          fed.chain().focus().setHighlight({ color: input.value }).run();
        }
      } catch (e) { /* color is decorative */ }
      renderToolbarState();
    });
    input.addEventListener('change', () => {
      try { input.remove(); } catch (e) {}
      try { const fed = focusedEditor(); if (fed) fed.view.dom.focus(); } catch (e) {}
    }, { once: true });
    document.body.appendChild(input);
    input.click();
    setTimeout(() => { try { if (input.parentNode) input.remove(); } catch (e) {} }, 60000);
  } catch (e) { /* picker unavailable */ }
}

function runCmd(cmd, btnEl) {
  const fed = focusedEditor();
  if (!fed) return;
  const ch = fed.chain().focus();
  switch (cmd) {
    case 'bold': ch.toggleBold().run(); break;
    case 'italic': ch.toggleItalic().run(); break;
    case 'underline': ch.toggleUnderline().run(); break;
    case 'strike': ch.toggleStrike().run(); break;
    case 'h1': ch.toggleHeading({ level: 1 }).run(); break;
    case 'h2': ch.toggleHeading({ level: 2 }).run(); break;
    case 'h3': ch.toggleHeading({ level: 3 }).run(); break;
    case 'para': ch.setParagraph().run(); break;
    case 'sub': try { ch.toggleSubscript().run(); } catch (e) {} break;
    case 'sup': try { ch.toggleSuperscript().run(); } catch (e) {} break;
    case 'alignLeft': try { ch.setTextAlign('left').run(); } catch (e) {} break;
    case 'alignCenter': try { ch.setTextAlign('center').run(); } catch (e) {} break;
    case 'alignRight': try { ch.setTextAlign('right').run(); } catch (e) {} break;
    case 'alignJustify': try { ch.setTextAlign('justify').run(); } catch (e) {} break;
    case 'indent': try { ch.sinkListItem('listItem').run(); } catch (e) {} break;
    case 'outdent': try { ch.liftListItem('listItem').run(); } catch (e) {} break;
    case 'fontFamily': pickFont(btnEl); break;
    case 'sizeDown': stepFontSize(-1); break;
    case 'sizeUp': stepFontSize(1); break;
    case 'textColor': pickColor('text'); break;
    case 'highlight': pickColor('mark'); break;
    case 'p': ch.setParagraph().run(); break;
    case 'bullet': ch.toggleBulletList().run(); break;
    case 'ordered': ch.toggleOrderedList().run(); break;
    case 'task': ch.toggleTaskList().run(); break;
    case 'quote': ch.toggleBlockquote().run(); break;
    case 'code': {
      const sel = editor.state.selection;
      const inCode = sel.$cursor && sel.$cursor.parent.type.name === 'codeBlock';
      if (inCode || (!sel.empty && codeBlocksInRange(editor.state, sel.from, sel.to).length > 0)) {
        flashNote('Code blocks can only be removed with right-click → Remove');
        break;
      }
      ch.toggleCodeBlock().run();
      break;
    }
    case 'link': {
      const prev = editor.getAttributes('link').href || '';
      const url = prompt('Link URL:', prev || 'https://');
      if (url === null) break;
      if (url === '') { ch.unsetLink().run(); break; }
      ch.setLink({ href: url }).run();
      break;
    }
    case 'clear': {
      const sel = editor.state.selection;
      const inCode = sel.$cursor && sel.$cursor.parent.type.name === 'codeBlock';
      if (inCode || (!sel.empty && codeBlocksInRange(editor.state, sel.from, sel.to).length > 0)) {
        flashNote('Clear formatting skips code blocks — right-click → Remove to delete one');
        break;
      }
      ch.clearNodes().unsetAllMarks().run();
      break;
    }
    case 'undo': try { if (session) session.undoNote(); } catch (e) {} break;
    case 'redo': try { if (session) session.redoNote(); } catch (e) {} break;
  }
  renderToolbarState();
}

// Slash menu: type "/" for blocks. Off by default? No — on, with a Settings → Editor toggle.
const SLASH_ITEMS = [
  { label: 'Heading 1', hint: 'Big section', cmd: 'h1' },
  { label: 'Heading 2', hint: 'Medium section', cmd: 'h2' },
  { label: 'Heading 3', hint: 'Small section', cmd: 'h3' },
  { label: 'Normal text', hint: 'Plain paragraph', cmd: 'para' },
  { label: 'Bulleted list', hint: 'Dot points', cmd: 'bullet' },
  { label: 'Numbered list', hint: '1. 2. 3.', cmd: 'ordered' },
  { label: 'Checklist', hint: 'Tick boxes', cmd: 'task' },
  { label: 'Quote', hint: 'Quoted block', cmd: 'quote' },
  { label: 'Code block', hint: 'Monospace', cmd: 'code' }
];
function slashEnabled() {
  try { return (settings.editor && settings.editor.slashMenu) !== false; } catch (e) { return true; }
}
function deleteSlashTrigger() {
  try {
    const fed = focusedEditor();
    if (!fed) return;
    const { state } = fed;
    const pos = state.selection.$cursor ? state.selection.$cursor.pos : state.selection.from;
    const before = state.doc.textBetween(Math.max(0, pos - 1), pos, '');
    if (before === '/') fed.chain().focus().deleteRange({ from: pos - 1, to: pos }).run();
  } catch (e) { /* slash char stays — harmless */ }
}
function openSlashMenu() {
  if (!editor) return;
  let x = window.innerWidth / 2 - 110, y = 220;
  try {
    const { from } = editor.state.selection;
    const coords = editor.view.coordsAtPos(from);
    x = coords.left;
    y = coords.bottom + 6;
  } catch (e) { /* centered fallback */ }
  showMenu(x, y, [
    { header: 'Type to insert — Esc to dismiss' },
    ...SLASH_ITEMS.map((s) => ({
      label: `${s.label}  ·  ${s.hint}`,
      action: () => { deleteSlashTrigger(); runCmd(s.cmd); }
    }))
  ]);
}
function attachSlashListener() {
  try {
    const dom = editor && editor.view && editor.view.dom;
    if (!dom || dom._slashWired) return;
    dom._slashWired = true;
    dom.addEventListener('keydown', (e) => {
      if (e.key !== '/' || !slashEnabled()) return;
      try {
        const inCode = editor.isActive('codeBlock');
        if (inCode) return;
      } catch (err) { /* assume prose */ }
      setTimeout(() => { try { openSlashMenu(); } catch (err) { /* menu is optional */ } }, 0);
    });
  } catch (e) { /* slash is optional */ }
}

async function createNote(folder, silent) {
  const f = folder ? cleanFolder(folder) : null;
  const clean = f || null; // null = ungrouped, shown at the top level
  if (clean) collapsed.delete(clean);
  let order = 0;
  for (const n of notes) {
    if ((n.folder || null) === clean && typeof n.order === 'number' && n.order < order) order = n.order;
  }
  const note = { id: uid(), title: 'Untitled', folder: clean, order: order - 10, html: '<p></p>', updatedAt: Date.now() };
  notes.push(note);
  selection = { kind: 'notes', ids: [note.id] };
  anchor = { kind: 'notes', id: note.id };
  await persist();
  await openNote(note.id);
  if (!silent) $('docTitle').select();
  const created = snapNote(note);
  pushHistory({
    label: 'create note',
    undo: async () => { await removeNotes([created.id]); },
    redo: async () => {
      if (!byId(created.id)) {
        notes.push(snapNote(created));
        selection = { kind: 'notes', ids: [created.id] };
        anchor = { kind: 'notes', id: created.id };
        await persist();
        await openNote(created.id);
      } else renderTree();
    }
  });
}

const ICON_LIST = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>';

// Toolbar buttons: id, label, one-line description, group. Groups render
// separated; empty groups collapse away.
const TOOLBAR_DEFS = [
  { id: 'undo', label: 'Undo', desc: 'Undo last change (Ctrl+Z)', group: 0 },
  { id: 'redo', label: 'Redo', desc: 'Redo last change (Ctrl+Y)', group: 0 },
  { id: 'fontFamily', label: 'Font', desc: 'Typeface for the selection', group: 1 },
  { id: 'sizeDown', label: 'Smaller text', desc: 'Step the text size down', group: 1 },
  { id: 'sizeUp', label: 'Bigger text', desc: 'Step the text size up', group: 1 },
  { id: 'bold', label: 'Bold', desc: 'Make text bold (Ctrl+B)', group: 2 },
  { id: 'italic', label: 'Italic', desc: 'Italic text (Ctrl+I)', group: 2 },
  { id: 'underline', label: 'Underline', desc: 'Underline text (Ctrl+U)', group: 2 },
  { id: 'strike', label: 'Strikethrough', desc: 'Strike through text', group: 2 },
  { id: 'sub', label: 'Subscript', desc: 'Lowered small text, like H2O', group: 2 },
  { id: 'sup', label: 'Superscript', desc: 'Raised small text, like 2 squared', group: 2 },
  { id: 'textColor', label: 'Text color', desc: 'Color of the letters', group: 3 },
  { id: 'highlight', label: 'Highlight color', desc: 'Marker behind the text', group: 3 },
  { id: 'clear', label: 'Clear formatting', desc: 'Strip styles back to plain text', group: 3 },
  { id: 'alignLeft', label: 'Align left', desc: 'Lines hug the left edge', group: 4 },
  { id: 'alignCenter', label: 'Align center', desc: 'Lines centered', group: 4 },
  { id: 'alignRight', label: 'Align right', desc: 'Lines hug the right edge', group: 4 },
  { id: 'alignJustify', label: 'Justify', desc: 'Lines stretch edge to edge', group: 4 },
  { id: 'outdent', label: 'Decrease indent', desc: 'Move the list item left', group: 5 },
  { id: 'indent', label: 'Increase indent', desc: 'Move the list item right', group: 5 },
  { id: 'bullet', label: 'Bulleted list', desc: 'Dot-point list', group: 6 },
  { id: 'ordered', label: 'Numbered list', desc: 'Numbered list', group: 6 },
  { id: 'task', label: 'Checklist', desc: 'Tick-box task list', group: 6 },
  { id: 'h1', label: 'Heading 1', desc: 'Big section heading', group: 7 },
  { id: 'h2', label: 'Heading 2', desc: 'Medium section heading', group: 7 },
  { id: 'h3', label: 'Heading 3', desc: 'Small section heading', group: 7 },
  { id: 'para', label: 'Normal text', desc: 'Plain paragraph, no heading', group: 7 },
  { id: 'quote', label: 'Quote', desc: 'Quoted block', group: 8 },
  { id: 'code', label: 'Code block', desc: 'Monospace code block', group: 8 },
  { id: 'link', label: 'Link', desc: 'Attach a hyperlink', group: 8 }
];
function applyToolbarVisibility() {
  const vis = settings.toolbarVis || {};
  const kids = Array.from(document.querySelectorAll('#toolbar > *'));
  const btnVisible = new Map();
  kids.forEach((el) => {
    if (el.tagName !== 'BUTTON') return;
    const on = vis[el.dataset.cmd] !== false;
    el.classList.toggle('hidden', !on);
    btnVisible.set(el, on);
  });
  const anyAfter = new Array(kids.length).fill(false);
  let found = false;
  for (let i = kids.length - 1; i >= 0; i--) {
    anyAfter[i] = found;
    if (kids[i].tagName === 'BUTTON' && btnVisible.get(kids[i])) found = true;
  }
  let seen = false;
  kids.forEach((el, i) => {
    if (el.tagName === 'BUTTON') {
      if (btnVisible.get(el)) seen = true;
      return;
    }
    if (el.classList.contains('sep')) el.classList.toggle('hidden', !(seen && anyAfter[i]));
  });
}
function applyCursorVisibility() {
  const paper = $('paper');
  if (!paper) return;
  paper.classList.toggle('hide-peer-cursors', settings.editor && settings.editor.showCursors === false);
}

// ---------- settings window: sections left, settings right, searchable ----------
const ICON_SLIDERS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>';
const ICON_SHARE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg>';
const ICON_PEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
const ICON_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_USER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
const ICON_USERS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
const ICON_DOWNLOAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
const ICON_POWER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/></svg>';
const ICON_HASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/></svg>';
const ICON_JOIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>';
const ICON_ACTIVITY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>';
const ICON_WARN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
const ICON_STAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
const ICON_PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l1 7 3 3v2H5v-2l3-3z"/><line x1="12" y1="16" x2="12" y2="21"/></svg>';
const ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
const ICON_HISTORY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v5h5"/><path d="M3.05 13a9 9 0 1 0 .5-5L3 8"/><polyline points="12 7 12 12 15 15"/></svg>';

const ICON_CODE = '<svg viewBox="0 0 24 24"><text x="12" y="17" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" font-family="ui-monospace, Consolas, monospace">&lt;/&gt;</text></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
const ICON_BOX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8"/><polyline points="1 3 1 8 23 8 23 3"/><line x1="10" y1="12" x2="14" y2="12"/></svg>';
const SETTING_SECTIONS = [
  { id: 'recommended', title: 'Recommended', icon: ICON_STAR },
  { id: 'project', title: 'This project', icon: ICON_FOLDER },
  { id: 'general', title: 'General', icon: ICON_SLIDERS },
  { id: 'connection', title: 'Connection', icon: ICON_SHARE },
  { id: 'editor', title: 'Editor', icon: ICON_PEN },
  { id: 'toolbar', title: 'Toolbar', icon: ICON_LIST },
  { id: 'code', title: 'Code blocks', icon: ICON_CODE },
  { id: 'appearance', title: 'Appearance', icon: ICON_EYE },
  { id: 'account', title: 'Account', icon: ICON_USER }
];
const ACCENTS = ['#b8b0a1', '#8fa9c4', '#9ab08f', '#c08f8f', '#a58fc4'];
let settingsSection = 'recommended';

function switchControl(value, onChange) {
  const lab = document.createElement('label');
  lab.className = 'switch-row slim';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = !!value;
  const sw = document.createElement('span');
  sw.className = 'switch';
  lab.appendChild(input);
  lab.appendChild(sw);
  input.addEventListener('change', () => onChange(!!input.checked));
  return lab;
}
function segControl(options, current, onChange) {
  const box = document.createElement('div');
  box.className = 'seg';
  for (const o of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = o.label;
    if (o.value === current) b.classList.add('on');
    b.addEventListener('click', () => {
      box.querySelectorAll('button').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      onChange(o.value);
    });
    box.appendChild(b);
  }
  return box;
}
function rangeControl(min, max, value, suffix, onInput) {
  const wrap = document.createElement('span');
  wrap.style.display = 'flex';
  wrap.style.alignItems = 'center';
  wrap.style.gap = '8px';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.value = String(value);
  const val = document.createElement('span');
  val.className = 'range-val';
  val.textContent = value + suffix;
  input.addEventListener('input', () => {
    val.textContent = input.value + suffix;
    onInput(Number(input.value));
  });
  wrap.appendChild(input);
  wrap.appendChild(val);
  return wrap;
}
function numberControl(value, min, max, onChange) {
  const input = document.createElement('input');
  input.type = 'number';
  input.min = String(min);
  input.max = String(max);
  input.value = String(value);
  input.addEventListener('change', () => {
    let v = Math.round(Number(input.value));
    if (!Number.isFinite(v)) v = value;
    v = Math.max(min, Math.min(max, v));
    input.value = String(v);
    onChange(v);
  });
  return input;
}
function selectControl(options, current, onChange) {
  const sel = document.createElement('select');
  sel.className = 'set-select';
  for (const o of options) {
    const op = document.createElement('option');
    op.value = o.value;
    op.textContent = o.label;
    if (o.value === current) op.selected = true;
    sel.appendChild(op);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}
function textButtonRow(inputWidth, placeholder, buttonLabel, onGo) {
  const wrap = document.createElement('span');
  wrap.style.display = 'flex';
  wrap.style.alignItems = 'center';
  wrap.style.gap = '7px';
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = placeholder;
  input.autocomplete = 'off';
  input.spellcheck = false;
  if (inputWidth) input.style.width = inputWidth;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn small';
  btn.textContent = buttonLabel;
  btn.addEventListener('click', () => { onGo(input); });
  wrap.appendChild(input);
  wrap.appendChild(btn);
  return wrap;
}

async function copyRoomCode() {
  const p = activeProject();
  const code = (p && p.room) || '';
  try { await navigator.clipboard.writeText(code); return true; }
  catch (e) { prompt('Room code:', code); return false; }
}
async function copyInvite() {
  const p = activeProject();
  const code = (p && p.room) || '';
  const secret = (p && p.roomKey) || '';
  // Shareable relay rides along so the friend's Auto has nothing to guess:
  // "code.secret @ ws://host:port". Old invites without it keep working.
  let relayHint = '';
  try {
    const cur = normalizeRelayUrl(settings && (settings.relayUrl || settings.lastRelayOk));
    if (cur && !isLocalRelayUrl(cur)) relayHint = ' @ ' + cur;
  } catch (e) { /* invite without relay hint */ }
  const text = secret
    ? `Join my FernNote room: ${code}.${secret}${relayHint}`
    : `Join my FernNote room with code: ${code}${relayHint}`;
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) { prompt('Copy invite:', text); return false; }
}
// Taskbar-drop: note as plain text for Notepad (kladblok).
function notePlainText(n) {
  const title = (n && n.title) || 'Untitled';
  try {
    const d = document.createElement('div');
    d.innerHTML = (n && n.html) || '';
    const body = d.innerText || d.textContent || '';
    return title + '\n\n' + body.replace(/\n{3,}/g, '\n\n').trim() + '\n';
  } catch (e) {
    return title + '\n';
  }
}
// Returns true when Notepad actually opened. Checks the app exists first;
// `start ""` detaches so the app never waits on Notepad closing.
async function openNoteInNotepad(n) {
  if (!hasNeutralino()) {
    flashNote('Notepad needs the desktop app', true);
    return false;
  }
  const NL = window.Neutralino;
  try {
    await NL.os.execCommand('where notepad.exe');
  } catch (e) {
    flashNote('Windows Notepad (kladblok) not found', true);
    return false;
  }
  try {
    const tmp = await NL.os.getPath('temp');
    const sep = tmp.indexOf('\\') >= 0 ? '\\' : '/';
    const name = cleanFolder((n && n.title) || 'note').slice(0, 50) || 'note';
    const file = tmp + sep + 'FernNote-' + name + '.txt';
    await NL.filesystem.writeFile(file, notePlainText(n));
    await NL.os.execCommand('cmd /c start "" notepad "' + (file ? file.replace(/"/g, '') : '') + '"');
    flashNote('Opened in Notepad', true);
    return true;
  } catch (e) {
    flashNote('Could not open Notepad — popped up instead', true);
    return false;
  }
}
async function resetMyStats() {
  const p = activeProject();
  if (!p) return;
  p.lbSelf = {};
  lbSelf = p.lbSelf;
  await persist();
  flashNote('Your stats for this project start over', true);
}
async function checkRelayDetailed(url, timeoutMs) {
  const target = url || activeRelayUrl();
  const health = target === F2F_RELAY_URL ? F2F_RELAY_HEALTH : healthFor(target);
  const budget = Math.max(300, Math.min(8000, timeoutMs || 2500));
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  const done = (ok, reason) => {
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    return { url: target, ok, reason, ms: Math.max(0, Math.round(now - t0)) };
  };
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), budget);
    let r;
    try {
      r = await fetch(health, { cache: 'no-store', signal: ctl.signal });
    } catch (e) {
      clearTimeout(t);
      const m = String((e && e.name) || '') + ' ' + String((e && e.message) || '');
      if (/abort/i.test(m)) return done(false, 'timeout');
      return done(false, 'unreachable');
    }
    clearTimeout(t);
    if (!r.ok) return done(false, 'http ' + r.status);
    let j = null;
    try { j = await r.json(); } catch (e) { return done(false, 'bad reply'); }
    return done(!!(j && j.ok), (j && j.ok) ? 'online' : 'bad reply');
  } catch (e) {
    return done(false, 'error');
  }
}
async function checkRelay(url) {
  try {
    return (await checkRelayDetailed(url)).ok;
  } catch (e) {
    return false;
  }
}
async function probeRelayTimed(url, timeoutMs) {
  try {
    return await checkRelayDetailed(url, timeoutMs);
  } catch (e) {
    return { url, ok: false, reason: 'error', ms: 0 };
  }
}
// A relay address friends can actually use: anything normalized that is not
// this machine's loopback. Localhost always answers fastest, so ranking must
// prefer shareable first — otherwise Auto always "finds" this PC and the
// textbox stays empty, which is exactly why it looked broken.
function isLocalRelayUrl(url) {
  try {
    const u = new URL(normalizeRelayUrl(url) || url);
    const h = (u.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    return h === '127.0.0.1' || h === '::1' || h === 'localhost';
  } catch (e) { return true; }
}
function isShareableRelayUrl(url) {
  const n = normalizeRelayUrl(url);
  return !!n && !isLocalRelayUrl(n);
}
// Probe twice in parallel, keep the fastest success: one slow sample no
// longer decides the ranking, and the ms shown is the relay's real speed.
async function probePrecise(url, timeoutMs) {
  const budget = timeoutMs || 2500;
  const tries = await Promise.all([checkRelayDetailed(url, budget), checkRelayDetailed(url, budget)]);
  const ok = tries.filter((r) => r.ok).sort((a, b) => a.ms - b.ms)[0];
  if (ok) return ok;
  return tries.slice().sort((a, b) => a.ms - b.ms)[0] || { url, ok: false, reason: 'error', ms: 0 };
}
// Bounded parallel map for the subnet sweep: 32 at a time, never 254 at once.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = new Array(Math.max(1, Math.min(limit, items.length))).fill(0).map(async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); }
      catch (e) { out[i] = { url: items[i], ok: false, reason: 'error', ms: 0 }; }
    }
  });
  await Promise.all(workers);
  return out;
}
// Best-effort LAN/Tailscale addresses of THIS machine, so Auto can offer a
// relay address friends can actually reach. Returns [] in browser dev or on
// any failure — the caller always falls back to localhost.
async function localIpCandidates() {
  if (!hasNeutralino()) return [];
  const run = async (cmd, timeoutMs) => {
    try {
      const NL = window.Neutralino;
      const p = NL.os.execCommand(cmd);
      const res = await Promise.race([
        Promise.resolve(p).then((r) => r),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs || 3000))
      ]);
      const out = String((res && (res.stdout ?? res.output ?? res.stdOut ?? res.data)) || '');
      return out;
    } catch (e) {
      return '';
    }
  };
  const ips = [];
  const pushIp = (ip) => {
    if (!ip || ips.includes(ip)) return;
    // Skip loopback, link-local, and common virtual-adapter ranges
    // (VirtualBox host-only, Docker/Hyper-V NAT) — a relay bound to
    // 0.0.0.0 would answer there, but no friend can be reached on them.
    if (/^127\./.test(ip) || /^169\.254\./.test(ip)) return;
    if (/^192\.168\.56\./.test(ip)) return; // VirtualBox host-only
    ips.push(ip);
  };
  const plat = currentPlatform();
  if (plat === 'Windows') {
    const out = await run('ipconfig', 3000);
    // Section-aware: drop virtual-adapter blocks (any language — match the
    // 'IPv4' token, not the English word 'Address').
    const blocks = String(out).split(/\r?\n(?=\S)/);
    const badBlock = /virtual|vmware|virtualbox|hyper-v|hyperv|docker|wsl|vethernet|tap-|tun-/i;
    for (const b of blocks) {
      if (badBlock.test(b.split('\n')[0] || '')) continue;
      for (const m of b.matchAll(/IPv4[^\d]*(\d+\.\d+\.\d+\.\d+)/gi)) pushIp(m[1]);
    }
    if (ips.length === 0) {
      // Fallback for non-English output where section split failed.
      for (const m of String(out).matchAll(/(\d+\.\d+\.\d+\.\d+)/g)) pushIp(m[1]);
    }
  } else {
    let out = await run('hostname -I', 3000);
    if (!out.trim()) out = await run('ip -4 -o addr show scope global', 4000);
    const found = out.match(/\d+\.\d+\.\d+\.\d+/g) || [];
    // 'ip addr' output also contains /24 suffixes and broadcast addrs — keep
    // only the interface addresses, skip loopback/link-local.
    for (const ip of found) pushIp(ip);
  }
  return ips.slice(0, 8);
}
// Probe last-good + localhost + the saved address + this machine's
// LAN/Tailscale IPs precisely (best of two samples), then sweep the local
// /24 subnet(s) so a FRIEND's relay on the same network is found too.
// Ranking is shareable-first: the fastest reachable LAN address wins and
// fills the textbox; localhost only wins when nothing shareable answers.
// Never throws — returns best: null when nothing answers, plus
// localhostOnly: true when the relay is bound to 127.0.0.1 (friends can
// never reach it until it restarts on 0.0.0.0).
async function findBestRelay(onProgress) {
  const seen = new Set();
  const cands = [];
  const push = (u, kind) => {
    const n = normalizeRelayUrl(u);
    if (n && !seen.has(n)) { seen.add(n); cands.push({ url: n, kind: kind || 'other' }); }
  };
  try { if (settings && settings.lastRelayOk) push(settings.lastRelayOk, 'last'); } catch (e) { /* ignore */ }
  push(F2F_RELAY_URL, 'local');
  try { if (settings && settings.relayUrl) push(settings.relayUrl, 'saved'); } catch (e) { /* ignore */ }
  let lanPort = F2F_RELAY_URL.split(':').pop();
  try {
    const cur = normalizeRelayUrl(settings && settings.relayUrl);
    if (cur) {
      const m = cur.match(/:(\d+)$/);
      if (m) lanPort = m[1];
    }
  } catch (e) { /* default port */ }
  let ownIps = [];
  try {
    ownIps = await localIpCandidates();
    for (const ip of ownIps) push('ws://' + (/:/.test(ip) && !/^\[/.test(ip) ? '[' + ip + ']' : ip) + ':' + lanPort, 'own');
  } catch (e) { /* discovery is best-effort */ }
  try { if (onProgress) onProgress('probing ' + cands.length + ' addresses…'); } catch (e) {}
  // Phase 1: precise probe of the known addresses.
  const phase1 = await Promise.all(cands.map((c) => probePrecise(c.url).then((r) => ({ ...r, kind: c.kind }))));
  // Phase 2: sweep this machine's private /24 subnet(s) for a friend's
  // relay. Only private ranges (home/office LAN); public IPs are never
  // scanned. Max two subnets to bound the sweep to ~500 probes.
  const subnetBases = [];
  for (const ip of ownIps) {
    const m = String(ip).match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (!m) continue;
    const a = +m[1], b = +m[2], c = +m[3];
    const priv = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
    if (!priv) continue;
    const base = a + '.' + b + '.' + c + '.';
    if (!subnetBases.includes(base)) subnetBases.push(base);
    if (subnetBases.length >= 2) break;
  }
  let scanned = 0;
  let phase2 = [];
  if (subnetBases.length) {
    const targets = [];
    for (const base of subnetBases) {
      for (let i = 1; i <= 254; i++) {
        const url = 'ws://' + base + i + ':' + lanPort;
        if (!seen.has(url)) { seen.add(url); targets.push(url); }
      }
    }
    try { if (onProgress) onProgress('scanning LAN for a friend\u2019s relay (' + targets.length + ' addresses)…'); } catch (e) {}
    phase2 = (await mapLimit(targets, 32, (u) => checkRelayDetailed(u, 900))).map((r) => ({ ...r, kind: 'subnet' }));
    scanned = targets.length;
  }
  const results = phase1.concat(phase2);
  const online = results.filter((r) => r.ok);
  const shareable = online.filter((r) => isShareableRelayUrl(r.url)).sort((a, b) => a.ms - b.ms);
  // Re-probe the top shareable candidates precisely so the shown ms is the
  // relay's real speed, not one lucky fast sample from the sweep.
  let bestShareable = shareable[0] || null;
  if (shareable.length > 1) {
    const top = shareable.slice(0, 3);
    const refined = await Promise.all(top.map((r) => probePrecise(r.url).then((p) => ({ ...p, kind: r.kind }))));
    refined.sort((a, b) => a.ms - b.ms);
    if (refined[0] && refined[0].ok) bestShareable = refined[0];
    const byUrl = new Map(results.map((r) => [r.url, r]));
    for (const r of refined) byUrl.set(r.url, r);
    results.length = 0;
    for (const r of byUrl.values()) results.push(r);
  }
  const bestLocal = online.filter((r) => !isShareableRelayUrl(r.url)).sort((a, b) => a.ms - b.ms)[0] || null;
  const best = bestShareable || bestLocal || null;
  const localhostOnly = !!(bestLocal && bestLocal.ok && !bestShareable && ownIps.length > 0);
  const candidates = cands.map((c) => c.url).concat(phase2.map((r) => r.url));
  return { candidates, results, best, bestShareable, bestLocal, localhostOnly, scanned };
}
async function leaveRoom() {
  if (!session) return;
  if (session.online) session.goOffline();
  await rebindEditor();
  renderConn();
  updateConnRow();
  renderRoomModal();
  flashNote('Left the room — Connect to rejoin with the same code', true);
}
async function toggleConnection() {
  const p = activeProject();
  if (!session || !p) return;
  if (settings.mpDisabled) { flashNote('Multiplayer is disabled — turn it on in Settings → General', true); return; }
  if (live) { session.goOffline(); await rebindEditor(); }
  else {
    try { await session.ensureOnline(p.room, netOpts()); await rebindEditor(); }
    catch (e) { renderConn(); }
  }
  updateConnRow();
}
function updateConnRow() {
  const st = $('setConnStatus');
  const btn = $('setConnBtn');
  if (st) {
    st.textContent = live ? 'Connected' : 'Offline';
    st.classList.toggle('live', !!live);
  }
  if (btn) btn.textContent = live ? 'Disconnect' : 'Connect';
  updateRelayDot(false);
}
let relayDotAt = 0, relayDotBusy = false;
// One-glance sync health in the status bar: relay latency + who is here.
async function updateRelayDot(force) {
  const el = $('relayState');
  if (!el) return;
  if (!force && Date.now() - relayDotAt < 15000) return;
  if (relayDotBusy) return;
  if (settings.mpDisabled) { el.textContent = ''; el.className = ''; return; }
  relayDotBusy = true;
  try {
    const d = await checkRelayDetailed(activeRelayUrl());
    relayDotAt = Date.now();
    if (!el.isConnected) return;
    const n = livePeerCount();
    const peers = n === 0 ? 'just you' : n + (n === 1 ? ' peer' : ' peers');
    if (!d.ok) {
      el.textContent = 'relay offline · ' + peers;
      el.className = 'bad';
    } else {
      el.textContent = `relay ${d.ms}ms · ` + peers;
      el.className = d.ms > 1200 ? 'warn' : 'ok';
    }
    el.title = activeRelayUrl() + (d.ok ? '' : ' — ' + d.reason);
  } catch (e) { /* best-effort dot */ }
  finally { relayDotBusy = false; }
}
const MP_KEY = 'plainnotes.multiplayer.open';
function setRightbar(open) {
  if (settings.mpDisabled) open = false;
  $('rightbar').classList.toggle('hidden', !open);
  const t = $('mpToggle');
  if (t) t.classList.toggle('off', !open);
  try { localStorage.setItem(MP_KEY, open ? '1' : '0'); } catch (e) {}
}

async function pickFolder(start) {
  if (!hasNeutralino()) return null;
  try {
    const picked = start
      ? await window.Neutralino.os.showFolderDialog('Choose folder', { defaultPath: start })
      : await window.Neutralino.os.showFolderDialog('Choose folder');
    return picked || null;
  } catch (e) {
    return null; // cancelled
  }
}

function buildAccountBlock(host) {
  host.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'acct-block';
  wrap.innerHTML = `
    <div class="modal-avatar" id="profileAvatar"></div>
    <div class="modal-row">
      <button class="btn small" id="avatarUpload">Upload photo</button>
      <button class="btn small" id="avatarRemove">Remove</button>
      <input id="avatarFile" type="file" accept="image/*" class="hidden" />
    </div>
    <input id="profileName" type="text" maxlength="24" autocomplete="off" placeholder="Display name" />
    <div id="colorSwatches"></div>`;
  host.appendChild(wrap);
  // Scope every lookup to our own block: settings rows are built detached
  // from the document, so document.getElementById can't see them yet.
  const q = (sel) => wrap.querySelector(sel);
  q('#profileName').value = settings.name || '';
  renderSwatchesInto(q('#colorSwatches'));
  renderProfileAvatarInto(q('#profileAvatar'));
  q('#avatarUpload').addEventListener('click', () => q('#avatarFile').click());
  q('#avatarFile').addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) handleAvatarFile(e.target.files[0]);
    e.target.value = '';
  });
  q('#avatarRemove').addEventListener('click', () => {
    settings.avatar = null;
    persistSettings();
    pushIdentity();
    renderAccount();
    renderProfileAvatar();
    renderPeers(session.peers);
  });
  const nameInput = q('#profileName');
  nameInput.addEventListener('input', () => {
    settings.name = (nameInput.value || '').trim().slice(0, 24) || 'user';
    persistSettings();
    pushIdentity();
    renderAccount();
    renderProfileAvatar();
    renderPeers(session.peers);
  });
}

function appVersion() {
  try { if (window.NL_APPVERSION) return String(window.NL_APPVERSION); } catch (e) { /* no globals in dev */ }
  return '1.0.0';
}
function compareVersions(a, b) {
  const pa = String(a || '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  }
  return 0;
}
// Release hook: point this at a custom version.json ({ version, url }) to
// override the feed. Empty means "ask GitHub for our own latest release".
const UPDATE_FEED_URL = '';

// ---------- automatic updates (GitHub releases feed) ----------
const UPDATE_FEED_DEFAULT = 'https://api.github.com/repos/Gold0W/FernNote/releases/latest';
function updateFeedUrl() {
  const custom = (UPDATE_FEED_URL || '').trim();
  return custom || UPDATE_FEED_DEFAULT;
}
function cleanTag(tag) {
  const s = String(tag || '').trim();
  // Accept "v1.2.3", "fernnote-v1.2.3", "release-1.2" — compare the trailing
  // numeric version so odd tags can never read as newer than the app.
  const m = s.match(/(\d+(?:\.\d+){0,3})(?:[-+].*)?$/);
  return (m ? m[1] : s).replace(/^v/i, '');
}
// Specific failure codes so the UI never blames the network for a feed bug.
function classifyUpdateError(e) {
  const msg = String((e && e.message) || e || '');
  if (/OFFLINE|Failed to fetch|NetworkError|load failed|ENOTFOUND|EAI_AGAIN|abort/i.test(msg)) {
    return { short: 'Offline — check connection', long: 'Update check failed — you look offline. Check your connection and try again.' };
  }
  if (/FEED404|HTTP 404|Not Found/i.test(msg)) {
    return { short: 'Feed not found (404)', long: 'Update check failed (feed 404) — the releases URL is wrong or the repo moved. You are online; the app is not.' };
  }
  if (/RATELIMIT|rate limit|HTTP 403/i.test(msg)) {
    return { short: 'Rate-limited — try later', long: 'GitHub is rate-limiting update checks right now (HTTP 403). Wait a few minutes and try again — you are online.' };
  }
  const hm = msg.match(/HTTP\s+(\d{3})/);
  if (hm) return { short: 'Check failed (HTTP ' + hm[1] + ')', long: 'Update check failed (HTTP ' + hm[1] + ') — you are online, GitHub answered with an error. Try again in a bit.' };
  return { short: 'Check failed', long: 'Update check failed — ' + msg.slice(0, 120) };
}
async function fetchLatestRelease() {
  let r;
  try {
    r = await fetch(updateFeedUrl(), { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } });
  } catch (e) {
    throw new Error('OFFLINE: ' + (e && e.message ? e.message : e));
  }
  if (r.status === 404) throw new Error('FEED404: releases endpoint not found');
  if (r.status === 403) {
    let body = '';
    try { body = await r.text(); } catch (e) { /* ignore */ }
    if (/rate limit/i.test(body)) throw new Error('RATELIMIT: GitHub API rate limit exceeded');
    throw new Error('HTTP 403');
  }
  if (!r.ok) throw new Error('HTTP ' + r.status);
  let j = null;
  try {
    j = await r.json();
  } catch (e) {
    throw new Error('bad feed: not JSON');
  }
  if (j && typeof j.tag_name === 'string') {
    const assets = Array.isArray(j.assets) ? j.assets : [];
    const pick = (re) => {
      const a = assets.find((a) => a && typeof a.name === 'string' && re.test(a.name));
      return (a && a.browser_download_url) ? { name: a.name, url: a.browser_download_url, size: a.size || 0 } : null;
    };
    return {
      tag: j.tag_name, version: cleanTag(j.tag_name),
      notes: typeof j.body === 'string' ? j.body.slice(0, 600) : '',
      pageUrl: j.html_url || 'https://github.com/Gold0W/FernNote/releases',
      win: pick(/win.*\.zip$/i), lin: pick(/linux.*\.tar\.gz$/i), mac: pick(/mac.*\.(tar\.gz|zip)$/i)
    };
  }
  if (j && typeof j.version === 'string') {
    return { tag: 'v' + cleanTag(j.version), version: cleanTag(j.version), notes: '', pageUrl: j.url || '', win: null, lin: null, mac: null };
  }
  throw new Error('bad feed');
}

let updateInfoCache = null;
let updateCheckBusy = false; // manual Check never runs twice at once
// One short line for the popup: first real line, boilerplate stripped,
// capped so the modal never turns into a wall of text.
function shortUpdateLine(notes) {
  const skip = /download one file|ignore the source code|windows users take|linux users take|unzip anywhere/i;
  for (const raw of String(notes || '').split('\n')) {
    const s = raw.trim().replace(/^-+\s*/, '').replace(/^#+\s*/, '');
    if (!s || skip.test(s)) continue;
    return s.length > 140 ? s.slice(0, 137).trimEnd() + '…' : s;
  }
  return 'A newer build is published on GitHub.';
}
function showUpdatePopup(info) {
  updateInfoCache = info;
  const t = $('updateTitle'), b = $('updateBody');
  if (!t || !b) { flashNote('Update available: ' + info.tag + ' — reopen Settings to see it', true); return; }
  t.textContent = 'FernNote ' + info.tag + ' is available';
  b.textContent = 'v' + appVersion() + ' → ' + info.tag + ': ' + shortUpdateLine(info.notes);
  try {
    openModal('update');
  } catch (e) {
    flashNote('Update available: ' + info.tag, true);
  }
}

async function checkForUpdates(manual, statusEl) {
  const setStatus = (t) => { if (statusEl && statusEl.isConnected !== false) statusEl.textContent = t; };
  if (updateCheckBusy) return null;
  updateCheckBusy = true;
  if (manual) setStatus('Checking…');
  try {
    let info;
    try {
      info = await fetchLatestRelease();
    } catch (e) {
      if (manual) {
        const c = classifyUpdateError(e);
        setStatus(c.short);
        flashNote(c.long, true);
      }
      return null;
    }
  if (compareVersions(appVersion(), info.version) >= 0) {
    if (manual) setStatus('Up to date (v' + appVersion() + ')');
    return info;
  }
  if (manual || settings.skipUpdateTag !== info.tag) {
    if (manual) setStatus('Update available: ' + info.tag);
    showUpdatePopup(info);
  }
  return info;
  } finally {
    updateCheckBusy = false;
  }
}
async function autoUpdateCheck(attempt) {
  if (!hasNeutralino()) return; // browser dev: skip
  try {
    if (document.querySelector('#tutOverlay')) throw new Error('tour running');
    if (!$('modalBack').classList.contains('hidden')) throw new Error('modal open');
  } catch (e) {
    if (attempt < 5) setTimeout(() => autoUpdateCheck(attempt + 1), 60000);
    return;
  }
  try { await checkForUpdates(false, null); } catch (e) { /* silent on boot */ }
}

function currentPlatform() {
  try {
    if (typeof window !== 'undefined' && window.NL_OS) return String(window.NL_OS);
  } catch (e) {}
  try {
    const p = (navigator.platform || '').toLowerCase();
    if (p.indexOf('win') >= 0) return 'Windows';
    if (p.indexOf('mac') >= 0) return 'Darwin';
  } catch (e) {}
  return 'Linux';
}

async function runUpdate(info) {
  const fileFor = (plat) => plat === 'Windows' ? 'FernNote-win64.zip'
    : plat === 'Linux' ? 'FernNote-linux-x64.tar.gz'
    : plat === 'Darwin' ? 'FernNote-mac-universal.tar.gz' : null;
  // Version-exact GitHub file link — needs no API metadata, survives renames
  // of nothing (names are fixed by make-release.cjs).
  const directUrl = (tag, file) => 'https://github.com/Gold0W/FernNote/releases/download/' + tag + '/' + file;
  // Browser fallback, used ONLY where the app physically cannot self-install:
  // unknown platforms and the browser itself. Desktop failures retry in-app.
  const openUrl = (url, why) => {
    if (!url) { updateStatus('No download for this build', true); return; }
    updateStatus(why || 'Opening the download…', true);
    try {
      if (hasNeutralino() && window.Neutralino && window.Neutralino.os && window.Neutralino.os.open) window.Neutralino.os.open(url);
      else window.open(url, '_blank');
    } catch (e) {}
  };
  const setButtons = (disabled) => {
    try { document.querySelectorAll('#updateModal .btn').forEach((b) => { b.disabled = !!disabled; }); } catch (e) {}
  };
  const plat = currentPlatform();
  const file = fileFor(plat);
  if (!file) {
    openUrl(info && info.pageUrl, 'No automatic build for this system — opening downloads…');
    return;
  }
  const asset = plat === 'Windows' ? info.win : plat === 'Linux' ? info.lin : info.mac;
  if (!hasNeutralino()) { openUrl(directUrl(info.tag, file), 'Opening the file — replace the app folder with it'); return; }
  setButtons(true);
  // GitHub API asset links serve metadata as JSON unless asked for bytes.
  const urls = [];
  if (asset && asset.url) urls.push(asset.url);
  urls.push(directUrl(info.tag, file));
  updateStatus('Downloading FernNote ' + info.tag + '…', true);
  let buf = null, lastErr = '';
  for (const u of urls) {
    try {
      buf = await fetchUpdateFile(u, (asset && asset.size) || 0, (got, total) => {
        updateStatus(total > 0
          ? `Downloading FernNote ${info.tag}… ${Math.floor(got / total * 100)}%`
          : `Downloading FernNote ${info.tag}… ${Math.round(got / 1024)} KB`, false);
      });
      break;
    } catch (e) {
      lastErr = String((e && e.message) || e).slice(0, 80);
    }
  }
  if (!buf) {
    setButtons(false);
    updateStatus('Download failed' + (lastErr ? ' (' + lastErr + ')' : '') + ' — check your connection, then press Update again. Nothing was opened in your browser.', true);
    return;
  }
  updateStatus('Checking the download…', false);
  try {
    await verifyUpdateHash(info.tag, file, buf);
  } catch (e) {
    setButtons(false);
    updateStatus('Download failed verification (' + String((e && e.message) || e).slice(0, 80) + ') — deleted, nothing installed. Press Update to try again.', true);
    return;
  }
  updateStatus('Installing — FernNote will restart itself, nothing else to click.', true);
  try {
    await stageAndRelaunchUpdate(file, buf);
  } catch (e) {
    setButtons(false);
    updateStatus('Install failed (' + String((e && e.message) || e).slice(0, 80) + ') — press Update to try again. Nothing was opened in your browser.', true);
  }
}

// One status line for the whole update: modal body while it is open,
// toast always (the modal closes right before the app exits).
function updateStatus(text, toast) {
  try {
    const b = $('updateBody');
    if (b && !$('updateModal').classList.contains('hidden')) b.textContent = text;
  } catch (e) { /* modal shut — toast carries it */ }
  if (toast) { try { flashNote(text, true); } catch (e) {} }
}

async function fetchUpdateFile(url, wantSize, onProgress) {
  const r = await fetch(url, { headers: { 'Accept': 'application/octet-stream' }, cache: 'no-store', redirect: 'follow' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const total = Number(r.headers.get('content-length')) || wantSize || 0;
  const minOk = wantSize > 0 ? Math.max(100000, Math.floor(wantSize * 0.9)) : 100000;
  if (r.body && typeof r.body.getReader === 'function') {
    const reader = r.body.getReader();
    const parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) { parts.push(value); got += value.byteLength || value.length || 0; }
      try { onProgress(got, total); } catch (e) {}
    }
    try { if (reader.cancel) await reader.cancel(); } catch (e) {}
    let len = 0;
    for (const p of parts) len += p.byteLength || p.length || 0;
    if (len < minOk) throw new Error('too small (' + len + ' bytes)');
    const out = new Uint8Array(len);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.byteLength || p.length || 0; }
    return out.buffer;
  }
  const b = await r.arrayBuffer();
  if (!b || b.byteLength < minOk) throw new Error('too small (' + (b ? b.byteLength : 0) + ' bytes)');
  try { onProgress(b.byteLength, total || b.byteLength); } catch (e) {}
  return b;
}

// Best-effort integrity check against the release's SHA256SUMS.txt.
// A mismatch aborts the install; an unreachable sums file does not block
// (a flaky network shouldn't brick updates — the size check still applies).
async function verifyUpdateHash(tag, file, buf) {
  let sums = '';
  try {
    const r = await fetch('https://github.com/Gold0W/FernNote/releases/download/' + tag + '/SHA256SUMS.txt', { cache: 'no-store', redirect: 'follow' });
    if (!r.ok) return;
    sums = await r.text();
  } catch (e) { return; }
  let want = null;
  for (const line of String(sums).split('\n')) {
    const m = line.trim().match(/^([0-9a-fA-F]{64})\s+(.+)$/);
    if (m && m[2].trim() === file) { want = m[1].toLowerCase(); break; }
  }
  if (!want) return;
  let hex = '';
  try {
    const d = await crypto.subtle.digest('SHA-256', buf);
    hex = [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
  } catch (e) { return; }
  if (hex !== want) throw new Error('hash mismatch');
}

async function installDir() {
  // The exe lives next to resources.neu: probe the few places it can be.
  const NL = window.Neutralino;
  const cands = [];
  try { if (window.NL_CWD) cands.push(String(window.NL_CWD)); } catch (e) {}
  try { if (window.NL_PATH) cands.push(String(window.NL_PATH)); } catch (e) {}
  for (const base of cands) {
    for (const dir of [base, base.replace(/[\\/][^\\/]+$/, '')]) {
      if (!dir) continue;
      for (const probe of ['resources.neu', 'FernNote.exe', 'PlainNotes.exe', 'plainnotes-win_x64.exe', 'fernnote', 'plainnotes', 'plainnotes-linux_x64']) {
        try { await NL.filesystem.getStats(dir + '/' + probe); return dir; } catch (e) {}
      }
    }
  }
  return null;
}

async function stageAndRelaunchUpdate(fileName, buf) {
  const NL = window.Neutralino;
  const plat = currentPlatform();
  const tmp = await NL.os.getPath('temp');
  const sep = tmp.indexOf('\\') >= 0 ? '\\' : '/';
  const dir = tmp + sep + 'plainnotes-update';
  try { await NL.filesystem.createDirectory(dir); } catch (e) { /* exists */ }
  const pkgPath = dir + sep + fileName;
  await NL.filesystem.writeBinaryFile(pkgPath, buf);
  const appDir = await installDir();
  if (!appDir) {
    // Last resort: leave the installer where the user can find it.
    // No browser, no folder popup — just the exact path in a toast.
    let dl = tmp;
    try { dl = await NL.os.getPath('download'); } catch (e) {}
    try { await NL.filesystem.writeBinaryFile(dl + sep + fileName, buf); } catch (e) {}
    updateStatus('Update saved as ' + dl + sep + fileName + ' — unzip it over the app folder, then relaunch.', true);
    return;
  }
  const cands = plat === 'Windows' ? ['FernNote.exe', 'PlainNotes.exe', 'plainnotes-win_x64.exe'] : ['fernnote', 'plainnotes', 'plainnotes-linux_x64'];
  const exeName = cands[0]; // the build we just staged; the updater removes legacy exe names after relaunch
  if (plat === 'Windows') {
    const ps1 =
      '$a = Get-Content ($PSScriptRoot + \'\\args.json\') -Raw | ConvertFrom-Json\n' +
      '$t = 0\n' +
      'while ($true) {\n' +
      '  try { Expand-Archive -Path $a.zip -DestinationPath ($PSScriptRoot + \'\\new\') -Force; break }\n' +
      '  catch { $t++; if ($t -gt 40) { exit 1 }; Start-Sleep -Seconds 2 }\n' +
      '}\n' +
      '$inner = Get-ChildItem ($PSScriptRoot + \'\\new\') -Directory | Select-Object -First 1\n' +
      '$t = 0\n' +
      'while ($true) {\n' +
      '  try { Copy-Item ($inner.FullName + \'\\*\') $a.app -Recurse -Force -ErrorAction Stop; break }\n' +
      '  catch { $t++; if ($t -gt 40) { exit 1 }; Start-Sleep -Seconds 2 }\n' +
      '}\n' +
      'Start-Process (Join-Path $a.app $a.exe)\n' +
      'Remove-Item (Join-Path $a.app \'PlainNotes.exe\'),(Join-Path $a.app \'plainnotes-win_x64.exe\') -ErrorAction SilentlyContinue\n' +
      'Remove-Item $PSScriptRoot -Recurse -Force\n';
    await NL.filesystem.writeFile(dir + sep + 'plainnotes-updater.ps1', ps1);
    await NL.filesystem.writeFile(dir + sep + 'args.json', JSON.stringify({ app: appDir, zip: pkgPath, exe: exeName }));
    await NL.filesystem.writeFile(dir + sep + 'run.bat',
      '@echo off\r\nstart "" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0plainnotes-updater.ps1"\r\n');
    await NL.os.execCommand('cmd /c start "" "' + dir + sep + 'run.bat"');
  } else {
    const sh =
      '#!/bin/sh\n' +
      'D=$(dirname "$0")\n' +
      'sleep 5\n' +
      'mkdir -p "$D/new"\n' +
      'tar xzf "$1" -C "$D/new" --strip-components=1\n' +
      'cp -rf "$D/new/." "$2/"\n' +
      'chmod +x "$2/$3" 2>/dev/null\n' +
      'nohup "$2/$3" >/dev/null 2>&1 &\n' +
      'rm -f "$2/PlainNotes.exe" "$2/plainnotes-win_x64.exe" "$2/plainnotes" "$2/plainnotes-linux_x64" 2>/dev/null\n' +
      'rm -rf "$D"\n';
    const shPath = dir + sep + 'plainnotes-updater.sh';
    await NL.filesystem.writeFile(shPath, sh);
    await NL.os.execCommand('sh -c \'nohup sh "' + shPath + '" "' + appDir + '" "' + pkgPath + '" "' + exeName + '" >/dev/null 2>&1 &\'');
  }
  await new Promise((r) => setTimeout(r, 1500));
  try { await NL.app.exit(); } catch (e) {}
}

const SETTING_DEFS = [
  {
    id: 'projectInfo', section: 'project', title: 'This project', icon: ICON_FOLDER,
    desc: 'What is in this project right now, and a shortcut to its trash.',
    keywords: 'project this notes folders counts trash info switch rename',
    control(host) {
      const p = activeProject();
      const wrap = document.createElement('div');
      wrap.className = 'proj-wrap';
      const names = new Set([...notes.map((n) => folderOf(n)).filter(Boolean), ...((p && Array.isArray(p.folders)) ? p.folders : [])]);
      const pinned = notes.filter((n) => n.pinned).length;
      const tcount = trashOf().length;
      const info = document.createElement('div');
      info.className = 'set-status';
      info.textContent = p
        ? `${p.name || 'Project'} · ${notes.length} note${notes.length === 1 ? '' : 's'} · ${names.size} folder${names.size === 1 ? '' : 's'}${pinned ? ` · ${pinned} pinned` : ''} · ${tcount} in trash`
        : 'No project open';
      const row = document.createElement('div');
      row.className = 'proj-btns';
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'btn small';
      sw.textContent = 'Switch project…';
      sw.addEventListener('click', () => { openModal('projects'); });
      const tr = document.createElement('button');
      tr.type = 'button';
      tr.className = 'btn small';
      tr.textContent = 'Open Trash…';
      tr.addEventListener('click', () => { openTrashModal(); });
      row.appendChild(sw);
      row.appendChild(tr);
      wrap.appendChild(info);
      wrap.appendChild(row);
      host.appendChild(wrap);
    }
  },
  {
    id: 'history', section: 'project', title: 'Version history', icon: ICON_HISTORY,
    desc: 'Automatic snapshots of each note. Restore brings one back; the current text is kept as a new version first.',
    keywords: 'history versions snapshots restore previous backup time machine note versions',
    control(host) {
      const wrap = document.createElement('div');
      wrap.className = 'hist-wrap';
      const top = document.createElement('div');
      top.className = 'hist-top';
      const sel = document.createElement('select');
      sel.className = 'hist-sel';
      sel.setAttribute('aria-label', 'Note for version history');
      const all = notes.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      if (all.length === 0) {
        const em = document.createElement('span');
        em.className = 'set-status';
        em.textContent = 'No notes yet — versions appear after you write.';
        wrap.appendChild(em);
        host.appendChild(wrap);
        return;
      }
      for (const n of all) {
        const o = document.createElement('option');
        o.value = n.id;
        o.textContent = (n.pinned ? '📌 ' : '') + (folderOf(n) ? folderOf(n) + ' / ' : '') + (n.title || 'Untitled');
        if (n.id === activeId) o.selected = true;
        sel.appendChild(o);
      }
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn small';
      saveBtn.textContent = 'Save version now';
      const winBtn = document.createElement('button');
      winBtn.type = 'button';
      winBtn.className = 'btn small';
      winBtn.textContent = 'Open in window…';
      winBtn.title = 'Same history with red/green diffs, like the Trash window';
      winBtn.addEventListener('click', () => { openHistoryModal(); });
      top.appendChild(sel);
      top.appendChild(saveBtn);
      top.appendChild(winBtn);
      wrap.appendChild(top);
      const list = document.createElement('div');
      list.className = 'hist-list';
      wrap.appendChild(list);
      const paint = () => {
        list.innerHTML = '';
        const vers = versionsOf(sel.value);
        if (vers.length === 0) {
          const em = document.createElement('div');
          em.className = 'set-status';
          em.textContent = 'No versions yet for this note. Edit, switch notes, or press Save version now.';
          list.appendChild(em);
          return;
        }
        vers.forEach((v, i) => {
          const row = document.createElement('div');
          row.className = 'hist-row';
          const when = new Date(v.at || Date.now()).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
          const t = document.createElement('div');
          t.className = 'hist-title';
          t.textContent = (i === 0 ? '● ' : '○ ') + (v.title || 'Untitled');
          t.title = t.textContent;
          const meta = document.createElement('div');
          meta.className = 'hist-meta';
          meta.textContent = `${when}${v.words ? ` · ${v.words} words` : ''}${i === 0 ? ' · newest' : ''}`;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn small';
          btn.textContent = 'Restore';
          btn.addEventListener('click', async () => { await restoreVersion(sel.value, i); });
          row.appendChild(t);
          row.appendChild(meta);
          row.appendChild(btn);
          list.appendChild(row);
        });
      };
      sel.addEventListener('change', paint);
      saveBtn.addEventListener('click', async () => {
        if (snapshotNote(sel.value, true)) { flashNote('Version saved', true); paint(); }
        else flashNote('Nothing new to save — edit first', true);
      });
      paint();
      host.appendChild(wrap);
    }
  },
  {
    id: 'trashOpen', section: 'project', title: 'Trash', icon: ICON_TRASH,
    desc: 'Deleted notes and folders wait here 30 days. Opens in its own window with full details per line.',
    keywords: 'trash open deleted restore window bin recycle',
    control(host) {
      const wrap = document.createElement('span');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '8px';
      const info = document.createElement('span');
      info.className = 'set-status';
      const n = trashOf().length;
      info.textContent = n === 0 ? 'Trash is empty' : `${n} item${n === 1 ? '' : 's'} waiting`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small';
      btn.textContent = 'Open Trash…';
      btn.addEventListener('click', () => { openTrashModal(); });
      wrap.appendChild(info);
      wrap.appendChild(btn);
      host.appendChild(wrap);
    }
  },
  {
    id: 'tour', section: 'recommended', title: 'Replay tutorial', icon: ICON_PLAY,
    desc: 'Run the interactive first-run tour again: notes, folders, sync, guided by the ghost cursor.',
    keywords: 'tutorial tour guide help replay walkthrough onboarding ghost cursor recommended',
    control(host) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small';
      btn.textContent = 'Start tour';
      btn.addEventListener('click', () => {
        closeModals();
        try {
          startTutorial(TUTORIAL_STEPS, async () => {
            settings.tutorialDone = true;
            await persistSettings();
          });
        } catch (e) { /* tour is optional, never fatal */ }
      });
      host.appendChild(btn);
    }
  },
  {
    id: 'updates', section: 'recommended', title: 'Updates', icon: ICON_DOWNLOAD,
    desc: 'Check whether a newer FernNote build is published.',
    keywords: 'update upgrade version latest check release download new build',
    control(host) {
      const wrap = document.createElement('span');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '8px';
      const ver = document.createElement('span');
      ver.className = 'set-status';
      ver.textContent = 'v' + appVersion();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small';
      btn.textContent = 'Check';
      const st = document.createElement('span');
      st.className = 'set-status';
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          await checkForUpdates(true, st);
        } catch (e) {
          try { st.textContent = 'Check failed'; } catch (err) {}
        } finally {
          btn.disabled = false;
        }
      });
      wrap.appendChild(ver);
      wrap.appendChild(btn);
      wrap.appendChild(st);
      host.appendChild(wrap);
    }
  },
  {
    id: 'mpDisable', section: 'recommended', title: 'Disable multiplayer', icon: ICON_USERS,
    desc: 'Recommended if you only write alone. Turns off everything multiplayer: no connections, no relays, no presence — the Multiplayer panel and its buttons disappear. Off by default.',
    keywords: 'multiplayer disable off offline alone solo privacy connection p2p sync relays kill switch',
    control(host) {
      host.appendChild(switchControl(!!settings.mpDisabled, async (v) => {
        settings.mpDisabled = v;
        await persistSettings();
        if (v) {
          if (session && session.online) { session.goOffline(); await rebindEditor(); }
          closeModals();
          setRightbar(false);
        }
        renderConn();
        renderRoomSettings();
        renderSettingsSections();
        renderSettingsContent();
        updateConnRow();
        if (!v && settings.autoStart && session && !session.online) {
          const p = activeProject();
          if (p && p.room) {
            try { await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } catch (err) { /* offline */ }
          }
        }
      }));
    }
  },
  {
    id: 'autostart', section: 'general', title: 'Auto-start server', icon: ICON_POWER,
    desc: 'Join the room automatically on launch. Off (default) means you Start or Join by hand from the Multiplayer panel.',
    keywords: 'server connect p2p sync launch online auto',
    control(host) {
      host.appendChild(switchControl(settings.autoStart, async (v) => {
        settings.autoStart = v;
        await persistSettings();
        renderConn();
        updateConnRow();
        if (v && session && !session.online) {
          const p = activeProject();
          if (!p) return;
          try { await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } catch (err) { /* offline */ }
        }
      }));
    }
  },
  {
    id: 'defaultDir', section: 'general', title: 'Default project location',
    desc: 'Prefills the location picker when you create a new project. Desktop app only.',
    keywords: 'projects folder directory disk path location default new project',
    control(host) {
      const wrap = document.createElement('span');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '7px';
      const input = document.createElement('input');
      input.type = 'text';
      input.style.width = '210px';
      input.placeholder = hasNeutralino() ? 'No default' : 'Desktop app only';
      input.disabled = !hasNeutralino();
      input.value = settings.defaultDir || '';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.addEventListener('change', () => {
        settings.defaultDir = input.value.trim();
        persistSettings();
      });
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small';
      btn.textContent = 'Browse';
      btn.disabled = !hasNeutralino();
      btn.addEventListener('click', async () => {
        const picked = await pickFolder(input.value.trim() || settings.defaultDir || '');
        if (picked) {
          input.value = picked;
          settings.defaultDir = picked;
          persistSettings();
        }
      });
      wrap.appendChild(input);
      wrap.appendChild(btn);
      host.appendChild(wrap);
    }
  },
  {
    id: 'storage', section: 'general', title: 'On this computer',
    desc: 'Everything is stored locally: app storage, browser storage, and offline copies of the live doc. P2P sync is the only thing that ever leaves this machine.',
    keywords: 'local save storage offline data computer backup disk',
    control(host) {
      const s = document.createElement('span');
      s.className = 'set-status';
      s.textContent = hasNeutralino() ? 'Local app storage' : 'Local browser storage';
      host.appendChild(s);
    }
  },
  {
    id: 'taskbarEgg', section: 'general', title: 'Taskbar drop opens Notepad',
    desc: 'Off by default. When on, dragging a note out of the window and letting go opens it as a .txt in Windows Notepad (kladblok) — checked first, so nothing happens without it. Without Notepad, FernNote just pops back up.',
    keywords: 'taskbar drag drop notepad kladblok notes txt easter egg fun focus window popup',
    control(host) {
      host.appendChild(switchControl(!!(settings.fun && settings.fun.taskbarPop), (v) => {
        settings.fun = Object.assign({}, settings.fun, { taskbarPop: v });
        persistSettings();
      }));
    }
  },
  {
    id: 'room', section: 'connection', title: 'Room code', icon: ICON_HASH,
    desc: 'One code for the whole project. Everyone on it syncs live.',
    keywords: 'share room code copy new sync friends',
    control(host) {
      const wrap = document.createElement('span');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '7px';
      const code = document.createElement('code');
      code.className = 'set-code';
      code.textContent = (activeProject() && activeProject().room) || '—';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'btn small';
      copy.textContent = 'Copy';
      copy.addEventListener('click', async () => {
        const ok = await copyRoomCode();
        if (ok) {
          copy.textContent = 'Copied';
          setTimeout(() => { copy.textContent = 'Copy'; }, 1200);
          renderRoom();
        }
      });
      const fresh = document.createElement('button');
      fresh.type = 'button';
      fresh.className = 'btn small';
      fresh.textContent = 'New';
      fresh.addEventListener('click', async () => {
        if (await newRoomCode()) {
          code.textContent = (activeProject() && activeProject().room) || '—';
        }
      });
      wrap.appendChild(code);
      wrap.appendChild(copy);
      wrap.appendChild(fresh);
      host.appendChild(wrap);
    }
  },
  {
    id: 'join', section: 'connection', title: 'Join a room', icon: ICON_JOIN,
    desc: 'Paste a friend’s invite to sync with their project. Invites carry the room password and the relay address.',
    keywords: 'join paste friend code invite sync password',
    control(host) {
      host.appendChild(textButtonRow('170px', "friend's invite", 'Join', (input) => {
        joinRoom(input.value).then((ok) => { if (ok) input.value = ''; }).catch(() => { flashNote('Could not join — try again', true); });
      }));
    }
  },
  {
    id: 'conn', section: 'connection', title: 'Connection', icon: ICON_ACTIVITY,
    desc: 'Your live sync state. Toggle to connect or disconnect by hand.',
    keywords: 'connect disconnect online offline status live',
    control(host) {
      const wrap = document.createElement('span');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '8px';
      const st = document.createElement('span');
      st.className = 'set-status';
      st.id = 'setConnStatus';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small';
      btn.id = 'setConnBtn';
      btn.addEventListener('click', toggleConnection);
      wrap.appendChild(st);
      wrap.appendChild(btn);
      host.appendChild(wrap);
      updateConnRow();
    }
  },
  {
    id: 'relay', section: 'connection', title: 'Relay address', icon: ICON_ACTIVITY,
    desc: 'Both friends use the same address. Empty = this PC only. Auto scans your network for the fastest shareable relay and fills it; invites carry it too.',
    keywords: 'relay signaling f2f sync friend remote shared address ws wss server host port auto find best lan tailscale wifi relays',
    control(host) {
      let busy = false;
      const wrap = document.createElement('span');
      wrap.className = 'relay-wrap';
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'relay-input';
      input.placeholder = 'empty = this PC only';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.value = (settings.relayUrl || '');
      const row = document.createElement('span');
      row.className = 'relay-row';
      const st = document.createElement('span');
      st.className = 'set-status';
      const test = document.createElement('button');
      test.type = 'button';
      test.className = 'btn small';
      test.textContent = 'Test';
      test.title = 'Check whether the address in the box answers';
      const auto = document.createElement('button');
      auto.type = 'button';
      auto.className = 'btn small';
      auto.textContent = 'Auto';
      auto.title = 'Scan this PC plus your LAN for the fastest shareable relay and fill it in';
      const safeStatus = (t, title) => {
        if (!st.isConnected) return;
        st.textContent = t;
        if (title !== undefined) st.title = title;
      };
      const applyRelay = async (normOrEmpty, label) => {
        settings.relayUrl = (normOrEmpty && normOrEmpty !== F2F_RELAY_URL) ? normOrEmpty : '';
        input.value = settings.relayUrl;
        try { await persistSettings(); } catch (e) { safeStatus('save failed'); flashNote('Could not save the relay address — storage failed', true); return settings.relayUrl; }
        if (session && session.online) {
          try { const p = activeProject(); if (p && p.room) { session.goOffline(); await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } } catch (e) { /* offline */ }
        }
        renderRoomModal();
        return settings.relayUrl;
      };
      const save = async () => {
        if (busy) return;
        busy = true;
        test.disabled = true;
        auto.disabled = true;
        try {
          const raw = input.value.trim();
          if (!raw) {
            settings.relayUrl = '';
            try { await persistSettings(); } catch (e) { safeStatus('save failed'); flashNote('Could not save — storage failed', true); return; }
            safeStatus('this PC only');
            if (session && session.online) {
              try { const p = activeProject(); if (p && p.room) { session.goOffline(); await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } } catch (e) { /* offline */ }
            }
            renderRoomModal();
            return;
          }
          const norm = normalizeRelayUrl(raw);
          if (!norm) { safeStatus('bad address'); flashNote('Not an address — try ws://host:4444', true); return; }
          settings.relayUrl = norm === F2F_RELAY_URL ? '' : norm;
          input.value = settings.relayUrl;
          try { await persistSettings(); } catch (e) { safeStatus('save failed'); flashNote('Could not save — storage failed', true); return; }
          safeStatus('checking…');
          const d = await checkRelayDetailed(activeRelayUrl());
          if (d.ok) {
            settings.lastRelayOk = activeRelayUrl();
            try { await persistSettings(); } catch (e) { /* last-good is best-effort */ }
          }
          safeStatus(d.ok ? 'relay online' : 'relay offline (' + d.reason + ')');
          if (!d.ok) flashNote('Relay offline (' + d.reason + ') — start it, then reconnect', true);
          else if (session && session.online) {
            try { const p = activeProject(); if (p && p.room) { session.goOffline(); await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } } catch (e) { /* offline */ }
          }
          renderRoomModal();
        } finally {
          busy = false;
          test.disabled = false;
          auto.disabled = false;
        }
      };
      test.addEventListener('click', () => { save().catch(() => { safeStatus('relay offline'); }); });
      input.addEventListener('change', () => { save().catch(() => { safeStatus('relay offline'); }); });
      auto.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        test.disabled = true;
        auto.disabled = true;
        const prev = st.textContent;
        safeStatus('searching…');
        try {
          const found = await findBestRelay((p) => safeStatus(p));
          const online = found.results.filter((r) => r.ok).sort((a, b) => a.ms - b.ms);
          const shareable = found.results.filter((r) => r.ok && isShareableRelayUrl(r.url)).sort((a, b) => a.ms - b.ms);
          const detail = 'shareable: ' + (shareable.length ? shareable.map((r) => r.url + ' ' + r.ms + 'ms').join(', ') : 'none')
            + '\nlocal: ' + (found.bestLocal ? found.bestLocal.url + ' ' + (found.bestLocal.ok ? found.bestLocal.ms + 'ms' : found.bestLocal.reason) : 'no answer')
            + '\nscanned ' + found.candidates.length + ' addresses (' + found.scanned + ' LAN sweep)'
            + '\n' + found.results.filter((r) => r.ok).slice(0, 8).map((r) => r.url + ' → ' + r.ms + 'ms').join('\n');
          if (found.bestShareable) {
            settings.lastRelayOk = found.bestShareable.url;
            await applyRelay(found.bestShareable.url);
            safeStatus('best: ' + found.bestShareable.url + ' (' + found.bestShareable.ms + 'ms, ' + shareable.length + ' shareable)', detail);
            flashNote('Using ' + found.bestShareable.url + ' (' + found.bestShareable.ms + 'ms) — same address on both sides', true);
          } else if (found.bestLocal) {
            settings.lastRelayOk = found.bestLocal.url;
            await applyRelay(found.bestLocal.url);
            if (found.localhostOnly) {
              safeStatus('this PC only — relay ignores the LAN (' + found.bestLocal.ms + 'ms)', detail + '\nFix: restart it as node f2f/relay.cjs 4444 0.0.0.0, leave it running, press Auto again.');
              flashNote('Relay answers here but not on your network — restart it as node f2f/relay.cjs 4444 0.0.0.0, then Auto again', true);
            } else {
              safeStatus('best: this PC (' + found.bestLocal.ms + 'ms) — no shareable relay found', detail);
              flashNote('Only this PC answers (' + found.bestLocal.ms + 'ms) — friends need the same address', true);
            }
          } else {
            safeStatus('none found — start relay, then Auto', detail || 'Probed ' + found.candidates.length + ' addresses, none answered. Run: node f2f/relay.cjs 4444 0.0.0.0, leave it running, press Auto again.');
            flashNote('No relay answered — run: node f2f/relay.cjs 4444 0.0.0.0, then Auto again', true);
          }
        } catch (e) {
          safeStatus(prev || 'relay offline');
          flashNote('Auto search failed — try Test instead', true);
        } finally {
          busy = false;
          test.disabled = false;
          auto.disabled = false;
        }
      });
      wrap.appendChild(input);
      row.appendChild(test);
      row.appendChild(auto);
      row.appendChild(st);
      wrap.appendChild(row);
      host.appendChild(wrap);
      checkRelay(activeRelayUrl()).then((ok) => { if (st.isConnected) st.textContent = (settings.relayUrl || '') ? (ok ? 'relay online' : 'relay offline') : 'this PC only'; });
    }
  },
  {
    id: 'fontSize', section: 'editor', title: 'Font size',
    desc: 'Writing size in the page.',
    keywords: 'font text size editor',
    control(host) {
      host.appendChild(rangeControl(13, 18, settings.editor.fontSize, 'px', (v) => {
        settings.editor.fontSize = v;
        persistSettings();
        applyEditorSettings();
      }));
    }
  },
  {
    id: 'spellcheck', section: 'editor', title: 'Spellcheck',
    desc: 'Underline misspelled words while you write.',
    keywords: 'spell check spelling dictionary',
    control(host) {
      host.appendChild(switchControl(settings.editor.spellcheck, (v) => {
        settings.editor.spellcheck = v;
        persistSettings();
        applyEditorSettings();
      }));
    }
  },
  {
    id: 'showCursors', section: 'editor', icon: ICON_EYE, title: 'Show others\u2019 cursors',
    desc: 'See live cursors and selections of people editing the same note. Your own cursor is always visible to you.',
    keywords: 'cursor cursors live presence people collaborators see other remote typing',
    control(host) {
      host.appendChild(switchControl(settings.editor.showCursors !== false, (v) => {
        settings.editor.showCursors = v;
        persistSettings();
        applyCursorVisibility();
      }));
    }
  },
  {
    id: 'slashMenu', section: 'editor', title: 'Slash commands',
    desc: 'Type / in a note for headings, lists, quote and code. Off hides the menu.',
    keywords: 'slash commands menu type blocks insert heading list quote code',
    control(host) {
      host.appendChild(switchControl(slashEnabled(), (v) => {
        settings.editor.slashMenu = v;
        persistSettings();
      }));
    }
  },
  {
    id: 'tabWidth', section: 'code', title: 'Tab width',
    desc: 'Spaces inserted by Tab inside code blocks.',
    keywords: 'tab indent spaces code width',
    control(host) {
      host.appendChild(segControl(
        [{ value: 2, label: '2 spaces' }, { value: 4, label: '4 spaces' }],
        settings.code.tabWidth,
        (v) => { settings.code.tabWidth = v; persistSettings(); }
      ));
    }
  },
  {
    id: 'diagnostics', section: 'code', title: 'Code diagnostics',
    desc: 'Balance, whitespace, and undefined-name checks inside code blocks, with line numbers.',
    keywords: 'code diagnostics brackets errors warnings lint lsp check undefined json trailing whitespace',
    control(host) {
      host.appendChild(switchControl(settings.code.diagnostics, (v) => {
        settings.code.diagnostics = v;
        persistSettings();
      }));
    }
  },
  {
    id: 'advanced', section: 'code', title: 'Advanced diagnostics', icon: ICON_WARN,
    desc: 'Advanced stuff: deep static rules for every language — abstract-equality, legacy-var, bare-except, singleton-comparison, mutable-default-arg, unused-import, debug-call, unsafe-eval, invalid-operator, wildcard-projection, legacy-substitution, important-override, duplicate-property, tag-balance, plus line-length and blank-line hygiene.',
    keywords: 'advanced strict deep static analysis lint technical rules engine per language pro',
    control(host) {
      host.appendChild(switchControl(!!settings.code.advanced, async (v) => {
        if (v && !settings.code.advanced) {
          const ok = await confirmDialog({
            title: 'Turn on advanced diagnostics?',
            body: 'Advanced checks run deeper static analysis on every code block: style-level rules (line length, unused imports, debug calls, loose comparisons) on top of the basic balance checks. Expect more warnings — including on code that runs fine — and slightly higher CPU use in very large blocks. You can turn it off anytime in Settings → Code blocks.',
            ok: 'Turn on'
          });
          if (!ok) { renderSettingsContent(); return; }
        }
        settings.code.advanced = v;
        await persistSettings();
      }));
    }
  },
  {
    id: 'maxLine', section: 'code', title: 'Max line length',
    desc: 'Advanced rule: lines longer than this are flagged (line-length).',
    keywords: 'line length width max characters advanced',
    control(host) {
      host.appendChild(numberControl(Number(settings.code.maxLine) || 120, 40, 200, (v) => {
        settings.code.maxLine = v;
        persistSettings();
      }));
    }
  },
  {
    id: 'pageWidth', section: 'appearance', title: 'Page width',
    desc: 'How wide the writing page gets.',
    keywords: 'width page narrow wide full layout comfortable',
    control(host) {
      host.appendChild(segControl(
        [{ value: 'narrow', label: 'Narrow' }, { value: 'comfortable', label: 'Comfortable' }, { value: 'full', label: 'Full' }],
        settings.appearance.pageWidth,
        (v) => {
          settings.appearance.pageWidth = v;
          persistSettings();
          applyAppearance();
        }
      ));
    }
  },
  {
    id: 'accent', section: 'appearance', title: 'Accent color',
    desc: 'Used for the logo, primary buttons, and selections.',
    keywords: 'accent color theme appearance highlight',
    control(host) {
      const box = document.createElement('div');
      box.style.display = 'flex';
      box.style.gap = '8px';
      for (const c of ACCENTS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'swatch' + (settings.appearance.accent === c ? ' sel' : '');
        b.style.background = c;
        b.title = c;
        b.addEventListener('click', () => {
          settings.appearance.accent = c;
          persistSettings();
          applyAppearance();
          box.querySelectorAll('.swatch').forEach((x) => x.classList.remove('sel'));
          b.classList.add('sel');
        });
        box.appendChild(b);
      }
      host.appendChild(box);
    }
  },
  {
    id: 'theme', section: 'appearance', title: 'Theme',
    desc: 'Dark is the default. Light is a paper-white reading theme.',
    keywords: 'theme dark light appearance mode white paper',
    control(host) {
      host.appendChild(segControl(
        [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }],
        (settings.appearance && settings.appearance.theme) || 'dark',
        (v) => {
          settings.appearance.theme = v;
          persistSettings();
          applyAppearance();
        }
      ));
    }
  },
  {
    id: 'zoom', section: 'appearance', title: 'Zoom',
    desc: 'Bigger or smaller app chrome. Ctrl+= / Ctrl+- works too, Ctrl+0 resets.',
    keywords: 'zoom scale size bigger smaller app interface ui accessibility',
    control(host) {
      host.appendChild(rangeControl(80, 130, Number((settings.appearance && settings.appearance.zoom) || 100), '%', (v) => {
        settings.appearance.zoom = v;
        persistSettings();
        applyAppearance();
      }));
    }
  },
  {
    id: 'bookAnim', section: 'appearance', title: 'Book animation',
    desc: 'The logo opens a book. Follow Windows skips the swing when the system reduces motion; Always swing plays it anyway.',
    keywords: 'book logo animation swing cover motion windows reduce always',
    control(host) {
      host.appendChild(segControl(
        [{ value: 'system', label: 'Follow Windows' }, { value: 'always', label: 'Always swing' }],
        (settings.appearance && settings.appearance.bookAnim) || 'system',
        (v) => {
          settings.appearance.bookAnim = v;
          persistSettings();
        }
      ));
    }
  },
  {
    id: 'removeWarn', section: 'code', title: 'Warn before removing',
    desc: 'Right-click → Remove asks first when a code block is this long or longer. Shorter blocks delete immediately.',
    keywords: 'code block remove delete warn warning confirm lines',
    control(host) {
      host.appendChild(switchControl(settings.code.warn !== false, (v) => {
        settings.code.warn = v;
        persistSettings();
      }));
    }
  },
  {
    id: 'warnLines', section: 'code', title: 'Warn from N lines',
    desc: 'The line count that triggers the remove warning. Small snippets stay one-click.',
    keywords: 'code block lines threshold length warning limit number',
    control(host) {
      host.appendChild(numberControl(Number(settings.code.warnLines) || 10, 1, 200, (v) => {
        settings.code.warnLines = v;
        persistSettings();
      }));
    }
  },
  {
    id: 'defaultLang', section: 'code', title: 'Default language',
    desc: 'New code blocks start with this language selected.',
    keywords: 'code block default language new highlight',
    control(host) {
      const opts = [{ value: 'none', label: 'None (plain text)' }]
        .concat(CODE_LANGS.filter(([v]) => v !== 'none').map(([v, n]) => ({ value: v, label: n })));
      host.appendChild(selectControl(opts, settings.code.defaultLang || 'none', (v) => {
        settings.code.defaultLang = v === 'none' ? null : v;
        persistSettings();
      }));
    }
  },
  {
    id: 'wrapLines', section: 'code', title: 'Wrap long lines',
    desc: 'Soft-wrap code instead of scrolling sideways.',
    keywords: 'code block wrap lines scroll soft width',
    control(host) {
      host.appendChild(switchControl(!!settings.code.wrap, (v) => {
        settings.code.wrap = v;
        persistSettings();
        applyCodePrefs();
      }));
    }
  },
  {
    id: 'account', section: 'account', title: '',
    desc: '',
    keywords: 'profile name photo avatar color account user cursor display identity picture',
    control(host) {
      buildAccountBlock(host);
    }
  },
  {
    id: 'backupCtl', section: 'account', title: 'Backups', icon: ICON_BOX,
    desc: 'Automatic safety copies on this laptop every few minutes. Restore replaces everything with the newest copy.',
    keywords: 'backup restore save copy safety auto temp file recover lost data',
    control(host) {
      const wrap = document.createElement('span');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '7px';
      wrap.style.flexWrap = 'wrap';
      const st = document.createElement('span');
      st.className = 'set-status';
      const when = settings.lastBackupAt ? new Date(settings.lastBackupAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
      st.textContent = when ? 'saved ' + when : 'no backup yet';
      st.title = settings.lastBackupPath || (hasNeutralino() ? 'temp folder' : 'this browser');
      const now = document.createElement('button');
      now.type = 'button';
      now.className = 'btn small';
      now.textContent = 'Backup now';
      now.addEventListener('click', async () => {
        now.disabled = true;
        try {
          const p = await backupNow(false);
          st.textContent = p ? 'saved just now' : 'backup failed';
          st.title = settings.lastBackupPath || '';
        } finally { now.disabled = false; }
      });
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'btn small';
      back.textContent = 'Restore…';
      back.addEventListener('click', async () => { await restoreBackupFlow(); });
      wrap.appendChild(st);
      wrap.appendChild(now);
      wrap.appendChild(back);
      host.appendChild(wrap);
    }
  }
];
for (const tb of TOOLBAR_DEFS) {
  SETTING_DEFS.push({
    id: 'tb_' + tb.id,
    section: 'toolbar',
    title: tb.label,
    desc: tb.desc + ' — toolbar button.',
    keywords: 'toolbar button customize ' + tb.id + ' ' + tb.label.toLowerCase(),
    control(host) {
      const wrap = document.createElement('span');
      wrap.style.display = 'flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '10px';
      const ic = document.createElement('span');
      ic.className = 'tb-icon';
      const src = document.querySelector('#toolbar button[data-cmd="' + tb.id + '"] svg');
      if (src) ic.appendChild(src.cloneNode(true));
      const sw = switchControl((settings.toolbarVis || {})[tb.id] !== false, (v) => {
        settings.toolbarVis = settings.toolbarVis || {};
        settings.toolbarVis[tb.id] = v;
        persistSettings();
        applyToolbarVisibility();
      });
      wrap.appendChild(ic);
      wrap.appendChild(sw);
      host.appendChild(wrap);
    }
  });
}

function sectionTitle(id) {
  const s = SETTING_SECTIONS.find((x) => x.id === id);
  return s ? s.title : id;
}
function settingRow(def) {
  const row = document.createElement('div');
  row.className = 'set-row';
  row.dataset.setting = def.id;
  const text = document.createElement('div');
  text.className = 'set-text';
  const title = document.createElement('div');
  title.className = 'set-title';
  const titleText = document.createElement('span');
  titleText.textContent = def.title;
  title.appendChild(titleText);
  if (def.icon) {
    const ic = document.createElement('span');
    ic.className = 'set-ticon';
    ic.innerHTML = def.icon;
    title.appendChild(ic);
  }
  const desc = document.createElement('div');
  desc.className = 'set-desc';
  desc.textContent = def.desc;
  text.appendChild(title);
  text.appendChild(desc);
  const control = document.createElement('div');
  control.className = 'set-control';
  row.appendChild(text);
  row.appendChild(control);
  try {
    def.control(control);
  } catch (e) {
    // One broken setting must never kill the whole panel — mark the row instead.
    try { console.error('[settings-row diagnostic]', def.id, e); } catch (err) {}
    control.innerHTML = '';
    const bad = document.createElement('span');
    bad.className = 'set-status';
    bad.textContent = 'Could not load (' + String((e && e.message) || e).slice(0, 80) + ')';
    control.appendChild(bad);
  }
  return row;
}
function settingMatches(def, q) {
  const hay = (def.title + ' ' + def.desc + ' ' + (def.keywords || '') + ' ' + sectionTitle(def.section)).toLowerCase();
  return q.split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}
function renderSettingsSections() {
  const box = $('settingsSections');
  box.innerHTML = '';
  for (const s of SETTING_SECTIONS) {
    if (settings.mpDisabled && s.id === 'connection') continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'set-sec' + (settingsSection === s.id ? ' sel' : '');
    b.innerHTML = `${s.icon}<span>${esc(s.title)}</span>`;
    b.addEventListener('click', () => {
      settingsSection = s.id;
      $('settingsSearch').value = '';
      renderSettingsSections();
      renderSettingsContent();
    });
    box.appendChild(b);
  }
}
function renderSettingsContent(flashId) {
  const box = $('settingsContent');
  box.innerHTML = '';
  const q = ($('settingsSearch').value || '').trim().toLowerCase();
  if (q) {
    let any = false;
    for (const s of SETTING_SECTIONS) {
      if (settings.mpDisabled && s.id === 'connection') continue;
      const hits = SETTING_DEFS.filter((d) => d.section === s.id && settingMatches(d, q));
      if (hits.length === 0) continue;
      any = true;
      const h = document.createElement('div');
      h.className = 'set-res-sec';
      h.textContent = s.title;
      box.appendChild(h);
      for (const d of hits) {
        const r = document.createElement('button');
        r.type = 'button';
        r.className = 'set-res-item';
        r.title = d.desc;
        const label = document.createElement('span');
        label.textContent = d.title;
        r.appendChild(label);
        r.addEventListener('click', () => {
          settingsSection = d.section;
          $('settingsSearch').value = '';
          renderSettingsSections();
          renderSettingsContent(d.id);
        });
        box.appendChild(r);
      }
    }
    if (!any) {
      const d = document.createElement('div');
      d.className = 'set-empty';
      d.textContent = 'No settings match.';
      box.appendChild(d);
    }
    return;
  }
  const sec = SETTING_SECTIONS.find((s) => s.id === settingsSection) || SETTING_SECTIONS[0];
  const eff = (settings.mpDisabled && sec.id === 'connection') ? SETTING_SECTIONS[0] : sec;
  const h = document.createElement('div');
  h.className = 'set-sec-title';
  h.textContent = eff.title;
  box.appendChild(h);
  for (const d of SETTING_DEFS.filter((x) => x.section === eff.id)) {
    try {
      box.appendChild(settingRow(d));
    } catch (e) {
      try { console.error('[settings-row diagnostic]', d.id, e); } catch (err) {}
    }
  }
  updateConnRow();
  if (flashId) {
    const el = box.querySelector(`[data-setting="${flashId}"]`);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1500);
    }
  }
}
function applyCodePrefs() {
  const c = settings.code || {};
  document.documentElement.style.setProperty('--codewrap', c.wrap ? 'pre-wrap' : 'pre');
  document.documentElement.style.setProperty('--codebreak', c.wrap ? 'anywhere' : 'normal');
}
function openSettings(section) {
  if (section) settingsSection = section;
  openModal('settings');
}
function applyEditorSettings() {
  document.documentElement.style.setProperty('--edfont', (settings.editor.fontSize || 15) + 'px');
  if (editor) {
    try {
      editor.view.dom.setAttribute('spellcheck', settings.editor.spellcheck === false ? 'false' : 'true');
    } catch (e) { /* view not ready */ }
  }
}
function applyAppearance() {
  document.documentElement.style.setProperty('--accent', settings.appearance.accent || '#b8b0a1');
  const paper = $('paper');
  if (paper) {
    const pw = settings.appearance.pageWidth || 'comfortable';
    paper.style.maxWidth = pw === 'narrow' ? '720px' : pw === 'full' ? 'none' : '960px';
  }
  // Light theme flips the variable set via a data attribute; zoom scales the whole app.
  try {
    const th = (settings.appearance && settings.appearance.theme) || 'dark';
    document.documentElement.dataset.theme = th === 'light' ? 'light' : 'dark';
    const z = Number((settings.appearance && settings.appearance.zoom) || 100);
    document.body.style.zoom = (z >= 70 && z <= 150 ? z : 100) + '%';
  } catch (e) { /* appearance is decorative */ }
}

// ---------- modals / profile / settings ----------
function openModal(which) {
  try {
    const map = { settings: 'settingsModal', projects: 'projectModal', newProject: 'newProjectModal', leaderboard: 'lbModal', roomSettings: 'roomModal', update: 'updateModal', trash: 'trashModal', history: 'historyModal', book: 'bookModal' };
    const el = map[which] ? $(map[which]) : null;
    if (!el) return; // unknown modal: never leave a naked backdrop behind
    $('modalBack').classList.remove('hidden');
    document.querySelectorAll('#modalBack .modal').forEach((m) => m.classList.add('hidden'));
    el.classList.remove('hidden');
    if (which === 'roomSettings') renderRoomModal();
    if (which === 'settings') {
      $('settingsSearch').value = '';
      renderSettingsSections();
      renderSettingsContent();
    }
    if (which === 'projects') renderProjectList();
  } catch (e) {
    try { console.error('[panel diagnostic]', which, e); } catch (err) {}
    try { window.__lastPanelError = String((e && e.stack) || e); } catch (err) {}
    try { closeModals(); } catch (err) { /* ignore */ }
    try { flashNote('Could not open that panel — try again' + (e && e.message ? ` (${String(e.message).slice(0, 90)})` : '')); } catch (err) { /* ignore */ }
  }
}
function closeModals() {
  $('modalBack').classList.add('hidden');
  document.querySelectorAll('#modalBack .modal').forEach((m) => m.classList.add('hidden'));
  try {
    $('modalBack').classList.remove('book-blur');
    const b = $('book');
    if (b) b.classList.remove('open');
    bookClosing = false;
    stopFernApp();
    fernApp = null;
    bookSkip = null; fernTransSkip = null;
    try { const mb = $('bookModal'); if (mb) mb.classList.remove('book-leaving'); } catch (e) {}
    try {
      if ($('fernPrev')) $('fernPrev').style.display = '';
      if ($('fernNext')) $('fernNext').style.display = '';
      if ($('bookLeafR')) $('bookLeafR').style.display = '';
      if ($('bookFern')) $('bookFern').style.display = '';
    } catch (e) { /* grid chrome restores with the modal */ }
    if (bookRaf) { try { cancelAnimationFrame(bookRaf); } catch (e) {} bookRaf = 0; }
    const lf = $('bookLeaf');
    if (lf) lf.style.transform = '';
    try { if (lf) lf.style.zIndex = ''; } catch (e) { /* order resets with the modal */ }
    const bi = $('bookInner');
    if (bi) bi.style.transform = '';
    const bb = $('bookBack');
    if (bb) bb.style.opacity = '';
    const bf = $('bookFern');
    if (bf) bf.style.opacity = '';
  } catch (e) { /* book classes are decorative */ }
}
// The logo opens a book, not a window: blurred backdrop, a beat with the
// closed book (left page folded onto the right), then the left page unfolds
// from the middle spine to the full spread. Blur-click folds it shut again.
// Driven frame-by-frame in JS: declarative motion proved too easy for the
// browser to coalesce into a jump-cut on freshly shown modals, while an
// explicit rAF loop sets every intermediate pose itself. "Always swing" in
// Settings → Appearance deliberately bypasses the OS reduced-motion signal
// for this one decorative delight — explicit user choice, default stays
// respectful. A timeout snaps the end pose shut if frames ever starve.
// OpenFern: the book spread's own identity + version. Bump when the spread
// design changes; the marks on the paper and the folded cover follow it.
const OPENFERN_VER = 'v1.1.2';
// OpenFern home screen: phone-like pages of apps, 3 across x 5 down per
// book half (slot indices row-major 0..14). The two spine-top cells (left
// slot 2, right slot 0) stay empty — the fern lives there. To add a page,
// push another {left:[],right:[]} entry; the 1/2 indicator follows the
// array length on its own. To add an app, push {slot, name, glyph, bg}.
const FERN_ICON_SVG = {
  diary: '<svg viewBox="0 0 24 24" fill="none" stroke="#f3ecdd" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6z"/><path d="M6 3v18"/><path d="M10 8.5h5M10 12h5M10 15.5h3"/></svg>',
  pong: '<svg viewBox="0 0 24 24" fill="none" stroke="#f3ecdd" stroke-width="2" stroke-linecap="round"><path d="M6 4v16"/><path d="M18 7v10"/><path d="M12 3v4M12 9v2M12 13v2M12 17v4" stroke-dasharray="1.5 1.8"/><circle cx="10" cy="12" r="1.4" fill="#f3ecdd" stroke="none"/></svg>',
  paint: '<svg viewBox="0 0 24 24" fill="none" stroke="#f3ecdd" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18c1.6 0 2.1-1 1.4-2.2-.7-1.2-.1-2.8 1.4-2.8H17a4 4 0 0 0 4-4c0-4.9-4-9-9-9z"/><circle cx="8" cy="10" r="1.2" fill="#f3ecdd" stroke="none"/><circle cx="12" cy="7.8" r="1.2" fill="#f3ecdd" stroke="none"/><circle cx="15.8" cy="10" r="1.2" fill="#f3ecdd" stroke="none"/></svg>',
  snake: '<svg viewBox="0 0 24 24" fill="none" stroke="#f3ecdd" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 19H14a3 3 0 0 0 0-6h-4.5a3 3 0 0 1 0-6H17"/><circle cx="18.2" cy="7" r="1.1" fill="#f3ecdd" stroke="none"/></svg>'
};
// Greenhouse ghost: the spine-top sprig lives inside each paper half now, so
// it always paints above the paper and below the tiles and panel rows.
// Left halves hang it off the right edge, right halves off the left edge;
// the paper's own overflow clips it exactly at the spine.
const FERN_GHOST_SVG = '<svg viewBox="0 0 512 512"><line x1="256" y1="313" x2="256" y2="171" stroke="#1C4634" stroke-width="24" stroke-linecap="round"/><ellipse cx="196" cy="199" rx="46" ry="16" fill="#2E8258" transform="rotate(-38 196 199)"/><ellipse cx="316" cy="157" rx="46" ry="16" fill="#2E8258" transform="rotate(38 316 157)"/><ellipse cx="256" cy="115" rx="42" ry="15" fill="#3A9158" transform="rotate(90 256 115)"/></svg>';
function fernGhost(side) {
  const g = fernEl('div', 'fern-ghost ' + (side === 'right' ? 'gright' : 'gleft'));
  g.setAttribute('aria-hidden', 'true');
  try { g.innerHTML = FERN_GHOST_SVG; } catch (e) {}
  return g;
}
function fernSideOf(box) {
  try {
    const id = box && box.id;
    if (id === 'screenBase' || id === 'screenRFront') return 'right';
  } catch (e) {}
  return 'left';
}
const OPENFERN_SCREENS = [
  { left: [
    { slot: 0, id: 'diary', name: 'Diary', icon: FERN_ICON_SVG.diary, bg: 'linear-gradient(135deg,#8A6FB8,#4A3670)' },
    { slot: 1, id: 'pong', name: 'Pong', icon: FERN_ICON_SVG.pong, bg: 'linear-gradient(135deg,#3A3A3F,#101012)' },
    { slot: 3, id: 'paint', name: 'Paint', icon: FERN_ICON_SVG.paint, bg: 'linear-gradient(135deg,#3A9158,#1C4634)' },
    { slot: 4, id: 'snake', name: 'Snake', icon: FERN_ICON_SVG.snake, bg: 'linear-gradient(135deg,#7A9B2D,#3F5A12)' },
  ], right: [] },
  { left: [], right: [] },
];
const FERN_REST_LYING = 'rotateY(-180deg) translateZ(2px)';
let fernScreen = 0;
let fernTurning = false;
function fernScreenData(i) {
  return OPENFERN_SCREENS[i] || { left: [], right: [] };
}
function renderFernHalf(box, apps) {
  if (!box) return;
  box.innerHTML = '';
  try { box.appendChild(fernGhost(fernSideOf(box))); } catch (e) {}
  for (const a of (apps || [])) {
    if (!a || a.slot == null) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fapp';
    b.style.gridRow = (Math.floor(a.slot / 3) + 1) + '';
    b.style.gridColumn = ((a.slot % 3) + 1) + '';
    b.title = a.name || 'App';
    const ic = document.createElement('span');
    ic.className = 'fapp-icon';
    if (a.icon) { try { ic.innerHTML = a.icon; } catch (e) { ic.textContent = a.glyph || '?'; } }
    else ic.textContent = a.glyph || '?';
    if (a.bg) { try { ic.style.background = a.bg; } catch (e) {} }
    const lb = document.createElement('span');
    lb.className = 'fapp-label';
    lb.textContent = a.name || 'App';
    b.appendChild(ic);
    b.appendChild(lb);
    b.addEventListener('click', () => {
      try { if (a.id) openFernApp(a.id); } catch (e) {}
    });
    box.appendChild(b);
  }
}
function renderFernIndicator() {
  try { if ($('fernPage')) $('fernPage').textContent = (fernScreen + 1) + '/' + OPENFERN_SCREENS.length; } catch (e) {}
  try {
    if ($('fernPrev')) $('fernPrev').classList.toggle('dim', fernScreen <= 0);
    if ($('fernNext')) $('fernNext').classList.toggle('dim', fernScreen >= OPENFERN_SCREENS.length - 1);
  } catch (e) {}
}
// Static pose for the current screen: even screens rest leaf-flat, odd
// screens rest leaf-lying-left. Used for instant jumps and as the boot pose.
function poseFernRest() {
  const j = fernScreen, s = fernScreenData(j);
  const leafR = $('bookLeafR');
  renderFernHalf($('screenBase'), s.right);
  if (j % 2 === 0) {
    renderFernHalf($('screenL'), s.left);
    renderFernHalf($('screenRFront'), s.right);
    const nx = OPENFERN_SCREENS[j + 1];
    renderFernHalf($('screenRBack'), nx ? nx.left : []);
    if (leafR) leafR.style.transform = '';
  } else {
    const pv = fernScreenData(j - 1);
    renderFernHalf($('screenL'), pv.left);
    renderFernHalf($('screenRFront'), s.right);
    renderFernHalf($('screenRBack'), s.left);
    if (leafR) leafR.style.transform = FERN_REST_LYING;
  }
  try { if ($('bookFern')) $('bookFern').style.opacity = ''; } catch (e) {}
  renderFernIndicator();
}
// OpenFern apps: the spread turns foldable — the game lives on the left
// leaf, stats and settings on the right. fernApp is null on the home grid,
// else the open app id. Each app paints screenL (left) plus screenBase and
// screenRFront (the right panel twice, so the resting page leaf agrees)
// and returns a cleanup that stops its loops. Paging locks while an app
// is open; Esc backs out to the grid first.
// Turn one screen forward/back with a real page-turn: the right leaf swings
// around the spine, destination inked on faces the viewer can't see yet, so
// nothing ever pops. Both directions animate (0→-180 and back).
let fernApp = null;
let fernAppCleanup = null;
let fernTransSkip = null;
function stopFernApp() {
  try { if (fernAppCleanup) fernAppCleanup(); } catch (e) {}
  fernAppCleanup = null;
}
function fernEl(tag, cls, text) {
  const el = document.createElement(tag || 'div');
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
// Right-half panel shell: back button, title, then the app's rows. While
// an app is open the turning leaf hides and the base half shows the panel,
// so there is exactly one live copy of every control.
function fernPanel(title, appId) {
  const box = fernEl('div', 'fern-panel');
  const head = fernEl('div', 'fern-phead');
  const back = fernEl('button', 'fern-back', '‹ Apps');
  back.type = 'button';
  back.title = 'Back to apps';
  back.addEventListener('click', () => { try { closeFernApp(); } catch (e) {} });
  head.appendChild(back);
  head.appendChild(fernEl('div', 'fern-ptitle', title));
  box.appendChild(head);
  try { box.insertBefore(fernGhost('right'), head); } catch (e) {}
  box.dataset.app = appId;
  return box;
}
function paintFernPanel(panel) {
  try {
    const b = $('screenBase');
    if (b) { b.innerHTML = ''; b.appendChild(panel); }
  } catch (e) { /* panel paints on next open at the latest */ }
}
function openFernAppNow(id) {
  if (!id || !FERN_APPS[id]) return;
  stopFernApp();
  fernApp = id;
  try {
    if ($('fernPrev')) $('fernPrev').style.display = 'none';
    if ($('fernNext')) $('fernNext').style.display = 'none';
    if ($('bookLeafR')) $('bookLeafR').style.display = 'none';
    if ($('bookFern')) $('bookFern').style.display = 'none';
    if ($('fernPage')) $('fernPage').textContent = FERN_APPS[id].name;
  } catch (e) {}
  try { FERN_APPS[id].open(); }
  catch (e) { try { closeFernApp(); } catch (err) {} }
}
// Opening a game turns the page itself: the right leaf swings left from the
// spine, the spread swaps mid-turn, and the game is there when the leaf
// lands. Space skips straight to the game. Reduced motion goes instant.
function openFernApp(id) {
  if (!id || !FERN_APPS[id]) return;
  if (bookMotionCalm() && !bookAnimForced()) { openFernAppNow(id); return; }
  const leafR = $('bookLeafR');
  if (!leafR) { openFernAppNow(id); return; }
  stopFernApp();
  fernApp = id;
  try {
    if ($('fernPrev')) $('fernPrev').style.display = 'none';
    if ($('fernNext')) $('fernNext').style.display = 'none';
    if (leafR) { leafR.style.display = ''; leafR.style.transform = ''; }
    if ($('fernPage')) $('fernPage').textContent = FERN_APPS[id].name;
  } catch (e) {}
  const DUR = 340;
  const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(Math.max(t, 0), 1));
  let t0 = 0, raf = 0, done = false, phase = 0;
  function snapShut() {
    if (phase === 0) {
      try { FERN_APPS[id].open(); }
      catch (e) { try { closeFernApp(); } catch (err) {} return false; }
    }
    try { if (leafR) leafR.style.transform = ''; } catch (e) {}
    try { if (leafR) leafR.style.display = 'none'; } catch (e) {}
    return true;
  }
  fernTransSkip = () => {
    if (done) return;
    done = true;
    try { cancelAnimationFrame(raf); } catch (e) {}
    if (snapShut()) fernTransSkip = null;
  };
  fernAppCleanup = () => {
    if (!done) {
      done = true;
      try { cancelAnimationFrame(raf); } catch (e) {}
      try { if (leafR) leafR.style.transform = ''; } catch (e) {}
    }
  };
  function renderMid() {
    try { FERN_APPS[id].open(); return true; }
    catch (e) { try { closeFernApp(); } catch (err) {} return false; }
  }
  const step = (now) => {
    if (done || fernApp !== id) return;
    if (!t0) t0 = now;
    const p = Math.min((now - t0) / DUR, 1);
    const e = ease(p);
    try { leafR.style.transform = 'rotateY(' + (phase === 0 ? -180 * e : -180 * (1 - e)) + 'deg)'; } catch (err) {}
    if (p < 1) { raf = requestAnimationFrame(step); return; }
    if (phase === 0) {
      if (!renderMid()) return;
      phase = 1; t0 = 0;
      raf = requestAnimationFrame(step);
    } else {
      done = true;
      try { if (leafR) leafR.style.display = 'none'; } catch (e) {}
      try { if (leafR) leafR.style.transform = ''; } catch (e) {}
      fernTransSkip = null;
    }
  };
  raf = requestAnimationFrame(step);
  setTimeout(() => {
    if (done || fernApp !== id) return;
    try { cancelAnimationFrame(raf); } catch (e) {}
    done = true;
    if (snapShut()) fernTransSkip = null;
  }, DUR * 2 + 1500);
}
function closeFernApp() {
  stopFernApp();
  fernTransSkip = null;
  fernApp = null;
  try {
    if ($('fernPrev')) $('fernPrev').style.display = '';
    if ($('fernNext')) $('fernNext').style.display = '';
    if ($('bookLeafR')) $('bookLeafR').style.display = '';
    if ($('bookFern')) $('bookFern').style.display = '';
  } catch (e) {}
  try { poseFernRest(); } catch (e) {}
}
const FERN_APPS = {};
// ---- Diary: infinite lined pages — editor on the left, entries right ----
(function fernDiary() {
  const DKEY = 'plainnotes-diary-v1';
  function load() {
    try {
      const raw = localStorage.getItem(DKEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && Array.isArray(d.pages) && d.pages.length) {
          const pages = d.pages.filter((p) => p && typeof p === 'object').map((p) => ({ t: +p.t || Date.now(), text: String(p.text || '') }));
          if (pages.length) return { pages: pages.slice(-500), sel: Math.max(0, Math.min(d.sel | 0, pages.length - 1)) };
        }
      }
    } catch (e) {}
    return { pages: [{ t: Date.now(), text: '' }], sel: 0 };
  }
  function save(s) {
    try { localStorage.setItem(DKEY, JSON.stringify({ pages: s.pages.slice(-500), sel: s.sel })); } catch (e) {}
  }
  function fmtDate(t) {
    try {
      const d = new Date(t);
      return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return 'Page'; }
  }
  function snippet(t) {
    const line = String(t || '').split('\n').map((x) => x.trim()).filter(Boolean)[0] || 'Empty page';
    return line.length > 42 ? line.slice(0, 42) + '…' : line;
  }
  FERN_APPS.diary = { name: 'Diary', open() {
    const s = load();
    if (!s.pages.length) s.pages.push({ t: Date.now(), text: '' });
    s.sel = Math.max(0, Math.min(s.sel, s.pages.length - 1));
    const L = $('screenL');
    if (L) L.innerHTML = '';
    const wrap = fernEl('div', 'fern-leftwrap');
    try { wrap.appendChild(fernGhost('left')); } catch (e) {}
    const date = fernEl('div', 'fern-val', '');
    const area = document.createElement('textarea');
    area.className = 'fern-diary';
    area.placeholder = 'Dear diary…';
    area.value = s.pages[s.sel].text;
    area.setAttribute('aria-label', 'Diary page');
    const foot = fernEl('div', 'fern-row');
    const prev = fernEl('button', 'fern-btn ghost', '‹ Prev');
    prev.type = 'button';
    const count = fernEl('div', 'fern-val', '');
    const next = fernEl('button', 'fern-btn ghost', 'Next ›');
    next.type = 'button';
    foot.appendChild(prev); foot.appendChild(count); foot.appendChild(next);
    wrap.appendChild(date); wrap.appendChild(area); wrap.appendChild(foot);
    if (L) L.appendChild(wrap);
    const panel = fernPanel('Diary', 'diary');
    const nrow = fernEl('div', 'fern-row');
    const nbtn = fernEl('button', 'fern-btn', '+ New page');
    nbtn.type = 'button';
    nrow.appendChild(nbtn);
    nrow.appendChild(fernEl('div', 'fern-hint', 'infinite — Next on the last page adds one'));
    panel.appendChild(nrow);
    panel.appendChild(fernEl('div', 'fern-lab', 'Entries'));
    const list = fernEl('div', 'fern-entries');
    panel.appendChild(list);
    function render() {
      const p = s.pages[s.sel];
      date.textContent = fmtDate(p.t);
      if (document.activeElement !== area && area.value !== p.text) area.value = p.text;
      count.textContent = (s.sel + 1) + ' / ' + s.pages.length;
      prev.disabled = s.sel <= 0;
      renderList();
    }
    function renderList() {
      const st = list.scrollTop;
      list.innerHTML = '';
      for (let i = s.pages.length - 1; i >= 0; i--) {
        const p = s.pages[i];
        const it = fernEl('button', 'fern-entry' + (i === s.sel ? ' on' : ''), '');
        it.type = 'button';
        it.appendChild(fernEl('div', 'fern-edate', fmtDate(p.t)));
        it.appendChild(fernEl('div', 'fern-esnip', snippet(p.text)));
        const del = fernEl('span', 'fern-edel', '×');
        del.title = 'Delete page (tap twice)';
        it.appendChild(del);
        ((idx) => {
          it.addEventListener('click', (ev) => {
            try {
              const hitDel = ev.target === del || (ev.target.classList && ev.target.classList.contains('fern-edel'));
              if (hitDel) {
                if (del.dataset.armed) {
                  s.pages.splice(idx, 1);
                  if (!s.pages.length) s.pages.push({ t: Date.now(), text: '' });
                  s.sel = Math.max(0, Math.min(s.sel, s.pages.length - 1));
                  save(s); render();
                } else {
                  del.dataset.armed = '1'; del.textContent = 'sure?';
                  setTimeout(() => { try { delete del.dataset.armed; del.textContent = '×'; } catch (err) {} }, 2200);
                }
                return;
              }
              s.sel = idx; save(s); render(); area.focus();
            } catch (e) {}
          });
        })(i);
        list.appendChild(it);
      }
      list.scrollTop = st;
    }
    area.addEventListener('input', () => {
      s.pages[s.sel].text = area.value;
      save(s);
      try {
        const on = list.querySelector('.fern-entry.on .fern-esnip');
        if (on) on.textContent = snippet(area.value);
      } catch (e) {}
    });
    prev.addEventListener('click', () => { if (s.sel > 0) { s.sel--; save(s); render(); area.focus(); } });
    next.addEventListener('click', () => {
      if (s.sel < s.pages.length - 1) s.sel++;
      else s.pages.push({ t: Date.now(), text: '' }), s.sel = s.pages.length - 1;
      save(s); render(); area.focus();
    });
    nbtn.addEventListener('click', () => { s.pages.push({ t: Date.now(), text: '' }); s.sel = s.pages.length - 1; save(s); render(); area.focus(); });
    paintFernPanel(panel);
    render();
    fernAppCleanup = () => { try { save(s); } catch (e) {} };
  } };
})();
// ---- Snake: Nokia 1:1 — LCD on the left, score and speed on the right ----
(function fernSnake() {
  const SKEY = 'plainnotes-snake-v1';
  const SNAKE_BASE_MS = 105;
  const COLS = 17, ROWS = 21, CELL = 14;
  const INK = '#0f380f', LCD = '#9bbc0f', LCD2 = '#8bac0f';
  function loadMeta() {
    try {
      const d = JSON.parse(localStorage.getItem(SKEY) || '{}');
      let sp = +d.speed;
      if (!(sp >= 0.5 && sp <= 5)) sp = d.diff === 'slow' ? 0.75 : (d.diff === 'fast' ? 1.5 : 1);
      return { hi: d.hi | 0, speed: sp };
    } catch (e) { return { hi: 0, speed: 1 }; }
  }
  function saveMeta(m) { try { localStorage.setItem(SKEY, JSON.stringify(m)); } catch (e) {} }
  FERN_APPS.snake = { name: 'Snake', open() {
    const meta = loadMeta();
    let timer = 0, alive = false, paused = false, over = false;
    let snake = [], dir = { x: 1, y: 0 }, ndir = dir, apple = null, score = 0, apples = 0;
    const L = $('screenL');
    if (L) L.innerHTML = '';
    const wrap = fernEl('div', 'fern-leftwrap');
    try { wrap.appendChild(fernGhost('left')); } catch (e) {}
    const cv = document.createElement('canvas');
    cv.width = COLS * CELL; cv.height = ROWS * CELL;
    cv.className = 'fern-canvas fern-lcd';
    cv.setAttribute('aria-label', 'Snake screen');
    wrap.appendChild(cv);
    wrap.appendChild(fernEl('div', 'fern-hint', 'Arrows / WASD steer · Space pauses · walls kill'));
    if (L) L.appendChild(wrap);
    const ctx = cv.getContext('2d');
    const panel = fernPanel('Snake', 'snake');
    const srow = fernEl('div', 'fern-row');
    srow.appendChild(fernEl('div', 'fern-lab', 'Score'));
    const scoreEl = fernEl('div', 'fern-big', '0');
    srow.appendChild(scoreEl);
    const lvlEl = fernEl('div', 'fern-val', 'Lv 1');
    srow.appendChild(lvlEl);
    panel.appendChild(srow);
    const hrow = fernEl('div', 'fern-row');
    hrow.appendChild(fernEl('div', 'fern-lab', 'Best'));
    const hiEl = fernEl('div', 'fern-val', String(meta.hi));
    hrow.appendChild(hiEl);
    panel.appendChild(hrow);
    panel.appendChild(fernEl('div', 'fern-lab', 'Speed'));
    const seg = fernEl('div', 'fern-seg');
    function paintSeg() { try { seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', +x.dataset.sp === meta.speed)); } catch (e) {} }
    [1, 2, 3].forEach((v) => {
      const b = fernEl('button', v === meta.speed ? 'on' : '', v + 'x');
      b.type = 'button';
      b.dataset.sp = String(v);
      b.addEventListener('click', () => {
        meta.speed = v; saveMeta(meta); paintSeg();
        try { customSp.value = String(v); } catch (e) {}
        if (alive && !paused && !over) arm();
      });
      seg.appendChild(b);
    });
    panel.appendChild(seg);
    const cusRow = fernEl('div', 'fern-row');
    cusRow.appendChild(fernEl('div', 'fern-lab', 'Custom'));
    const customSp = document.createElement('input');
    customSp.type = 'number'; customSp.min = '0.5'; customSp.max = '5'; customSp.step = '0.5';
    customSp.value = String(meta.speed);
    customSp.className = 'fern-num';
    customSp.title = 'Custom speed multiplier';
    customSp.addEventListener('input', () => {
      let v = parseFloat(customSp.value);
      if (!(v >= 0.5 && v <= 5)) return;
      v = Math.round(v * 2) / 2;
      meta.speed = v; saveMeta(meta); paintSeg();
      if (alive && !paused && !over) arm();
    });
    cusRow.appendChild(customSp);
    cusRow.appendChild(fernEl('div', 'fern-hint', '0.5–5x'));
    panel.appendChild(cusRow);
    const goBtn = fernEl('button', 'fern-btn', 'Start');
    goBtn.type = 'button';
    panel.appendChild(fernEl('div', 'fern-row')).appendChild(goBtn);
    panel.appendChild(fernEl('div', 'fern-hint', 'Eat to grow. Every 5 apples the crawl gets quicker.'));
    function tickMs() { return Math.max(28, (SNAKE_BASE_MS - Math.floor(apples / 5) * 6) / (meta.speed || 1)); }
    function arm() { stop(); timer = setInterval(tick, tickMs()); }
    function stop() { if (timer) { try { clearInterval(timer); } catch (e) {} timer = 0; } }
    function reset() {
      const cx = COLS >> 1, cy = ROWS >> 1;
      snake = [{ x: cx, y: cy }, { x: cx - 1, y: cy }, { x: cx - 2, y: cy }];
      dir = { x: 1, y: 0 }; ndir = dir;
      score = 0; apples = 0; over = false; paused = false;
      placeApple();
      scoreEl.textContent = '0';
      lvlEl.textContent = 'Lv 1';
      goBtn.textContent = 'Start';
      draw('READY');
    }
    function placeApple() {
      const seen = {};
      snake.forEach((sg) => { seen[sg.x + ',' + sg.y] = 1; });
      const free = [];
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (!seen[x + ',' + y]) free.push({ x: x, y: y });
      apple = free.length ? free[(Math.random() * free.length) | 0] : { x: 0, y: 0 };
    }
    function tick() {
      if (paused || over || !alive) return;
      dir = ndir;
      const h = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
      if (h.x < 0 || h.y < 0 || h.x >= COLS || h.y >= ROWS || snake.some((sg) => sg.x === h.x && sg.y === h.y)) {
        over = true; alive = false; stop();
        if (score > meta.hi) { meta.hi = score; saveMeta(meta); hiEl.textContent = String(meta.hi); }
        goBtn.textContent = 'Again';
        draw('GAME OVER');
        return;
      }
      snake.unshift(h);
      if (h.x === apple.x && h.y === apple.y) {
        score += 10; apples++;
        scoreEl.textContent = String(score);
        lvlEl.textContent = 'Lv ' + (1 + Math.floor(apples / 5));
        placeApple();
        arm();
      } else snake.pop();
      draw();
    }
    function draw(msg) {
      ctx.fillStyle = LCD;
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.fillStyle = LCD2;
      for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
        if ((tx + ty) % 2) ctx.fillRect(tx * CELL, ty * CELL, CELL, CELL);
      }
      if (apple && !over) {
        ctx.fillStyle = INK;
        ctx.fillRect(apple.x * CELL + 2, apple.y * CELL + 2, CELL - 4, CELL - 4);
      }
      ctx.fillStyle = INK;
      snake.forEach((sg, i) => {
        const pad = i === 0 ? 1 : 2;
        ctx.fillRect(sg.x * CELL + pad, sg.y * CELL + pad, CELL - pad * 2, CELL - pad * 2);
      });
      // Eyes on the head, looking where it is going.
      try {
        const hd = snake[0];
        const px = dir.x, py = dir.y, qx = -py, qy = px;
        const ccx = hd.x * CELL + CELL / 2 + px * 3, ccy = hd.y * CELL + CELL / 2 + py * 3;
        ctx.fillStyle = LCD;
        [3.4, -3.4].forEach((o) => {
          ctx.fillRect(Math.round(ccx + qx * o - 2), Math.round(ccy + qy * o - 2), 4, 4);
        });
        ctx.fillStyle = INK;
        [3.4, -3.4].forEach((o) => {
          ctx.fillRect(Math.round(ccx + qx * o - 1 + px), Math.round(ccy + qy * o - 1 + py), 2, 2);
        });
      } catch (e) {}
      if (msg) {
        ctx.fillStyle = INK;
        ctx.textAlign = 'center';
        ctx.font = 'bold 16px monospace';
        ctx.fillText(msg, cv.width / 2, cv.height / 2 - 4);
        ctx.font = '10px monospace';
        ctx.fillText(over ? 'score ' + score : 'press Start', cv.width / 2, cv.height / 2 + 14);
      }
    }
    goBtn.addEventListener('click', () => {
      try { goBtn.blur(); } catch (e) {}
      if (!alive) {
        if (over) reset();
        alive = true; paused = false; over = false;
        goBtn.textContent = 'Pause';
        arm(); draw();
      } else {
        paused = !paused;
        goBtn.textContent = paused ? 'Resume' : 'Pause';
        draw(paused ? 'PAUSED' : undefined);
      }
    });
    function onKey(e) {
      try {
        const t = e.target;
        if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT')) return;
        const k = e.key;
        const map = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0], W: [0, -1], S: [0, 1], A: [-1, 0], D: [1, 0] };
        if (map[k]) {
          e.preventDefault();
          const v = map[k];
          if (v[0] !== -dir.x || v[1] !== -dir.y) ndir = { x: v[0], y: v[1] };
          if (!alive && !over) goBtn.click();
          return;
        }
        if (k === ' ') { e.preventDefault(); if (alive || over) goBtn.click(); }
      } catch (err) {}
    }
    document.addEventListener('keydown', onKey);
    paintFernPanel(panel);
    reset();
    fernAppCleanup = () => {
      stop();
      try { document.removeEventListener('keydown', onKey); } catch (e) {}
    };
  } };
})();
// ---- Pong, 1972 style: table left, score and machine level right ----
(function fernPong() {
  const PKEY = 'plainnotes-pong-v1';
  const W = 300, H = 380, PW = 6, PH = 48, BS = 6, WIN = 7;
  const AI = { easy: { sp: 1.7, err: 30 }, normal: { sp: 2.5, err: 15 }, hard: { sp: 3.4, err: 6 } };
  function loadMeta() {
    try {
      const d = JSON.parse(localStorage.getItem(PKEY) || '{}');
      return { w: d.w | 0, l: d.l | 0, diff: AI[d.diff] ? d.diff : 'normal', sound: d.sound !== false };
    } catch (e) { return { w: 0, l: 0, diff: 'normal', sound: true }; }
  }
  function saveMeta(m) { try { localStorage.setItem(PKEY, JSON.stringify(m)); } catch (e) {} }
  FERN_APPS.pong = { name: 'Pong', open() {
    const meta = loadMeta();
    let raf = 0, running = false, paused = false, serving = true, over = false;
    let me = 0, cpu = 0, aiErr = 0;
    let py = H / 2, cy = H / 2;
    const keys = {};
    const ball = { x: W / 2, y: H / 2, vx: 0, vy: 0 };
    let ac = null;
    const L = $('screenL');
    if (L) L.innerHTML = '';
    const wrap = fernEl('div', 'fern-leftwrap');
    try { wrap.appendChild(fernGhost('left')); } catch (e) {}
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    cv.className = 'fern-canvas fern-pong';
    cv.setAttribute('aria-label', 'Pong table');
    wrap.appendChild(cv);
    wrap.appendChild(fernEl('div', 'fern-hint', 'Up/Down or W/S steers your paddle'));
    if (L) L.appendChild(wrap);
    const ctx = cv.getContext('2d');
    const panel = fernPanel('Pong', 'pong');
    const srow = fernEl('div', 'fern-row');
    srow.appendChild(fernEl('div', 'fern-lab', 'You'));
    const meEl = fernEl('div', 'fern-big', '0');
    srow.appendChild(meEl);
    srow.appendChild(fernEl('div', 'fern-lab', 'CPU'));
    const cpuEl = fernEl('div', 'fern-big', '0');
    srow.appendChild(cpuEl);
    panel.appendChild(srow);
    const trow = fernEl('div', 'fern-row');
    trow.appendChild(fernEl('div', 'fern-lab', 'Matches'));
    const totEl = fernEl('div', 'fern-val', meta.w + 'W · ' + meta.l + 'L');
    trow.appendChild(totEl);
    panel.appendChild(trow);
    panel.appendChild(fernEl('div', 'fern-lab', 'Machine'));
    const seg = fernEl('div', 'fern-seg');
    ['easy', 'normal', 'hard'].forEach((v) => {
      const b = fernEl('button', v === meta.diff ? 'on' : '', v[0].toUpperCase() + v.slice(1));
      b.type = 'button';
      b.addEventListener('click', () => {
        meta.diff = v; saveMeta(meta);
        try { seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); } catch (e) {}
      });
      seg.appendChild(b);
    });
    panel.appendChild(seg);
    const brow = fernEl('div', 'fern-row');
    const goBtn = fernEl('button', 'fern-btn', 'Start');
    goBtn.type = 'button';
    const sndBtn = fernEl('button', 'fern-btn ghost', meta.sound ? 'Sound on' : 'Sound off');
    sndBtn.type = 'button';
    brow.appendChild(goBtn); brow.appendChild(sndBtn);
    panel.appendChild(brow);
    panel.appendChild(fernEl('div', 'fern-hint', 'First to ' + WIN + '. Click the table (or Space) to serve.'));
    function beep(f, dur) {
      if (!meta.sound) return;
      try {
        if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
        if (ac.state === 'suspended') ac.resume();
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'square'; o.frequency.value = f;
        g.gain.setValueAtTime(0.06, ac.currentTime);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
        o.connect(g); g.connect(ac.destination);
        o.start(); o.stop(ac.currentTime + dur);
      } catch (e) {}
    }
    function serve(dirX) {
      ball.x = W / 2; ball.y = H / 2;
      const a = (Math.random() * 0.6 - 0.3);
      ball.vx = 2.3 * dirX; ball.vy = 2.3 * a;
      serving = false;
    }
    function point(won) {
      if (won) { me++; meEl.textContent = String(me); }
      else { cpu++; cpuEl.textContent = String(cpu); }
      beep(220, 0.18);
      if (me >= WIN || cpu >= WIN) {
        over = true; running = false;
        if (me >= WIN) { meta.w++; } else { meta.l++; }
        saveMeta(meta);
        totEl.textContent = meta.w + 'W · ' + meta.l + 'L';
        goBtn.textContent = 'Again';
        return;
      }
      serving = true;
      setTimeout(() => { try { if (running && !over && serving) serve(Math.random() < 0.5 ? -1 : 1); } catch (e) {} }, 600);
    }
    function step() {
      if (!running || paused) return;
      // player: Up/Down or W/S only
      if (keys.up) py -= 4.2;
      if (keys.down) py += 4.2;
      py = Math.max(PH / 2, Math.min(H - PH / 2, py));
      // machine tracks with capped speed and a handicap
      if (!serving && ball.vx > 0) {
        const want = ball.y + aiErr;
        const d = want - cy, cap = AI[meta.diff].sp;
        cy += Math.max(-cap, Math.min(cap, d * 0.12));
      } else {
        cy += ((H / 2) - cy) * 0.05;
      }
      cy = Math.max(PH / 2, Math.min(H - PH / 2, cy));
      if (!serving) {
        ball.x += ball.vx; ball.y += ball.vy;
        if (ball.y <= BS / 2) { ball.y = BS / 2; ball.vy = Math.abs(ball.vy); beep(520, 0.04); }
        if (ball.y >= H - BS / 2) { ball.y = H - BS / 2; ball.vy = -Math.abs(ball.vy); beep(520, 0.04); }
        // player paddle
        if (ball.vx < 0 && ball.x - BS / 2 <= PW + 6 && ball.x > 4 && ball.y > py - PH / 2 - 2 && ball.y < py + PH / 2 + 2) {
          const off = (ball.y - py) / (PH / 2);
          const sp = Math.min(6, Math.hypot(ball.vx, ball.vy) * 1.03 + 0.06);
          const ang = off * 0.9;
          ball.vx = Math.cos(ang) * sp; ball.vy = Math.sin(ang) * sp;
          ball.x = PW + 6 + BS / 2;
          beep(660, 0.035);
        }
        // machine paddle
        if (ball.vx > 0 && ball.x + BS / 2 >= W - PW - 6 && ball.x < W - 4 && ball.y > cy - PH / 2 - 2 && ball.y < cy + PH / 2 + 2) {
          const off = (ball.y - cy) / (PH / 2);
          const sp = Math.min(6, Math.hypot(ball.vx, ball.vy) * 1.03 + 0.06);
          const ang = off * 0.9;
          ball.vx = -Math.cos(ang) * sp; ball.vy = Math.sin(ang) * sp;
          ball.x = W - PW - 6 - BS / 2;
          beep(660, 0.035);
        }
        if (ball.x < -8) point(false);
        else if (ball.x > W + 8) point(true);
        if (!running && over) { draw(); return; }
      }
      draw();
    }
    function draw(msg) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#f5f5f5';
      ctx.fillRect(6, py - PH / 2, PW, PH);
      ctx.fillRect(W - 6 - PW, cy - PH / 2, PW, PH);
      // dashed center
      for (let y = 8; y < H; y += 18) ctx.fillRect(W / 2 - 1, y, 2, 9);
      // big score
      ctx.textAlign = 'center';
      ctx.font = 'bold 40px monospace';
      ctx.fillText(String(me), W / 2 - 44, 52);
      ctx.fillText(String(cpu), W / 2 + 44, 52);
      if (!serving || over) {
        ctx.fillRect(ball.x - BS / 2, ball.y - BS / 2, BS, BS);
      } else if (!over) {
        ctx.fillRect(ball.x - BS / 2, ball.y - BS / 2, BS, BS);
      }
      const label = msg || (!running && over ? (me >= WIN ? 'YOU WIN' : 'MACHINE WINS') : (!running ? 'PONG' : (serving ? 'click to serve' : (paused ? 'PAUSED' : null))));
      if (label) {
        ctx.font = 'bold 15px monospace';
        ctx.fillText(label, W / 2, H / 2 + (label === 'click to serve' || label === 'PAUSED' ? 40 : 5));
        if (!running && !over) { ctx.font = '10px monospace'; ctx.fillText('first to ' + WIN, W / 2, H / 2 + 22); }
        if (over) { ctx.font = '10px monospace'; ctx.fillText('click for a rematch', W / 2, H / 2 + 24); }
      }
    }
    function loop() {
      if (!running && !serving) return;
      step();
      if (running || serving) raf = requestAnimationFrame(loop);
      else raf = 0;
    }
    function kick() {
      if (raf) return;
      raf = requestAnimationFrame(loop);
    }
    goBtn.addEventListener('click', () => {
      try { goBtn.blur(); } catch (e) {}
      if (over) {
        me = 0; cpu = 0; meEl.textContent = '0'; cpuEl.textContent = '0';
        over = false; serving = true; py = H / 2; cy = H / 2;
        aiErr = (Math.random() * 2 - 1) * AI[meta.diff].err;
      }
      if (!running) {
        running = true; paused = false;
        goBtn.textContent = 'Pause';
        aiErr = (Math.random() * 2 - 1) * AI[meta.diff].err;
        if (serving) serve(Math.random() < 0.5 ? -1 : 1);
        kick();
      } else {
        paused = !paused;
        goBtn.textContent = paused ? 'Resume' : 'Pause';
        draw();
      }
    });
    sndBtn.addEventListener('click', () => {
      meta.sound = !meta.sound; saveMeta(meta);
      sndBtn.textContent = meta.sound ? 'Sound on' : 'Sound off';
    });
    cv.addEventListener('click', () => {
      if (!running && !over) goBtn.click();
      else if (over) goBtn.click();
      else if (serving) serve(Math.random() < 0.5 ? -1 : 1);
    });
    function onKey(e) {
      try {
        const t = e.target;
        if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT')) return;
        const k = e.key;
        if (k === 'ArrowUp' || k === 'w' || k === 'W') { e.preventDefault(); keys.up = true; }
        else if (k === 'ArrowDown' || k === 's' || k === 'S') { e.preventDefault(); keys.down = true; }
        else if (k === ' ') { e.preventDefault(); if (!over) { if (!running) goBtn.click(); else if (serving) serve(Math.random() < 0.5 ? -1 : 1); } else goBtn.click(); }
      } catch (err) {}
    }
    function onKeyUp(e) {
      try {
        const k = e.key;
        if (k === 'ArrowUp' || k === 'w' || k === 'W') keys.up = false;
        else if (k === 'ArrowDown' || k === 's' || k === 'S') keys.down = false;
      } catch (err) {}
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', onKeyUp);
    paintFernPanel(panel);
    draw();
    fernAppCleanup = () => {
      running = false;
      try { if (raf) cancelAnimationFrame(raf); } catch (e) {}
      raf = 0;
      try { document.removeEventListener('keydown', onKey); } catch (e) {}
      try { document.removeEventListener('keyup', onKeyUp); } catch (e) {}
      try { if (ac) ac.close(); } catch (e) {}
      ac = null;
    };
  } };
})();
// ---- Paint: MS Paint essentials — canvas left, tools right ----
(function fernPaint() {
  const PW = 300, PH = 330;
  const COLORS = ['#000000', '#7f7f7f', '#880015', '#ed1c24', '#ff7f27', '#fff200', '#22b14c', '#00a2e8', '#3f48cc', '#a349a4', '#ffffff', '#c3c3c3', '#b97a57', '#ffaec9', '#ffc90e', '#efe4b0', '#b5e61d', '#99d9ea', '#7092be', '#c8bfe7'];
  const SIZES = [2, 5, 10];
  FERN_APPS.paint = { name: 'Paint', open() {
    let tool = 'brush', color = '#000000', sizeIdx = 1;
    let drawing = false, sx = 0, sy = 0, last = null;
    const undo = [];
    const L = $('screenL');
    if (L) L.innerHTML = '';
    const wrap = fernEl('div', 'fern-leftwrap');
    try { wrap.appendChild(fernGhost('left')); } catch (e) {}
    const stage = fernEl('div', 'fern-paintstage');
    const cv = document.createElement('canvas');
    cv.width = PW; cv.height = PH;
    cv.className = 'fern-paint';
    cv.setAttribute('aria-label', 'Paint canvas');
    const ov = document.createElement('canvas');
    ov.width = PW; ov.height = PH;
    ov.className = 'fern-paintov';
    stage.appendChild(cv); stage.appendChild(ov);
    wrap.appendChild(stage);
    wrap.appendChild(fernEl('div', 'fern-hint', 'Draw on the left — tools live on the right'));
    if (L) L.appendChild(wrap);
    const ctx = cv.getContext('2d');
    const octx = ov.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, PW, PH);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const panel = fernPanel('Paint', 'paint');
    panel.appendChild(fernEl('div', 'fern-lab', 'Tools'));
    const tools = fernEl('div', 'fern-tools');
    const toolBtns = {};
    [['brush', 'Brush'], ['eraser', 'Eraser'], ['fill', 'Fill'], ['line', 'Line'], ['rect', 'Rect'], ['oval', 'Oval'], ['spray', 'Spray']].forEach((pair) => {
      const b = fernEl('button', 'fern-tool' + (pair[0] === tool ? ' on' : ''), pair[1]);
      b.type = 'button';
      b.addEventListener('click', () => {
        tool = pair[0];
        try { Object.keys(toolBtns).forEach((k) => toolBtns[k].classList.toggle('on', k === tool)); } catch (e) {}
      });
      toolBtns[pair[0]] = b; tools.appendChild(b);
    });
    panel.appendChild(tools);
    panel.appendChild(fernEl('div', 'fern-lab', 'Colors'));
    const sw = fernEl('div', 'fern-swatches');
    const swBtns = [];
    COLORS.forEach((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fern-sw' + (c === color ? ' on' : '');
      b.style.background = c;
      b.title = c;
      b.addEventListener('click', () => {
        color = c;
        try {
          swBtns.forEach((x) => x.classList.toggle('on', x === b));
          custom.value = c;
        } catch (e) {}
      });
      swBtns.push(b); sw.appendChild(b);
    });
    const custom = document.createElement('input');
    custom.type = 'color'; custom.value = color;
    custom.className = 'fern-swcustom'; custom.title = 'Custom color';
    custom.addEventListener('input', () => {
      color = custom.value;
      try { swBtns.forEach((x) => x.classList.remove('on')); } catch (e) {}
    });
    sw.appendChild(custom);
    panel.appendChild(sw);
    panel.appendChild(fernEl('div', 'fern-lab', 'Size'));
    const seg = fernEl('div', 'fern-seg');
    ['Thin', 'Med', 'Thick'].forEach((label, i) => {
      const b = fernEl('button', i === sizeIdx ? 'on' : '', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        sizeIdx = i;
        try { seg.querySelectorAll('button').forEach((x, j) => x.classList.toggle('on', j === i)); } catch (e) {}
      });
      seg.appendChild(b);
    });
    panel.appendChild(seg);
    const arow = fernEl('div', 'fern-row');
    const undoBtn = fernEl('button', 'fern-btn ghost', 'Undo');
    undoBtn.type = 'button';
    const clearBtn = fernEl('button', 'fern-btn ghost', 'Clear');
    clearBtn.type = 'button';
    const saveBtn = fernEl('button', 'fern-btn', 'Save PNG');
    saveBtn.type = 'button';
    arow.appendChild(undoBtn); arow.appendChild(clearBtn); arow.appendChild(saveBtn);
    panel.appendChild(arow);
    panel.appendChild(fernEl('div', 'fern-hint', 'Save downloads a PNG of the canvas.'));
    function pos(e) {
      const r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width * PW, y: (e.clientY - r.top) / r.height * PH };
    }
    function pushUndo() {
      try {
        undo.push(ctx.getImageData(0, 0, PW, PH));
        if (undo.length > 20) undo.shift();
      } catch (e) {}
    }
    function hexRGB(h) {
      const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
      if (!m) return [0, 0, 0];
      const n = parseInt(m[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function flood(x0, y0, hex) {
      x0 |= 0; y0 |= 0;
      if (x0 < 0 || y0 < 0 || x0 >= PW || y0 >= PH) return;
      const frgb = hexRGB(hex), fr = frgb[0], fg = frgb[1], fb = frgb[2];
      let img;
      try { img = ctx.getImageData(0, 0, PW, PH); } catch (e) { return; }
      const d = img.data;
      const si = (y0 * PW + x0) * 4;
      const tr = d[si], tg = d[si + 1], tb = d[si + 2], ta = d[si + 3];
      if (tr === fr && tg === fg && tb === fb) return;
      const match = (i) => Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) < 96 && d[i + 3] === ta;
      const stack = [[x0, y0]];
      while (stack.length) {
        const top = stack.pop(), x = top[0], y = top[1];
        let nx = x;
        while (nx >= 0 && match((y * PW + nx) * 4)) nx--;
        nx++;
        let up = false, down = false;
        while (nx < PW && match((y * PW + nx) * 4)) {
          const i = (y * PW + nx) * 4;
          d[i] = fr; d[i + 1] = fg; d[i + 2] = fb; d[i + 3] = 255;
          if (y > 0) {
            const m2 = match(((y - 1) * PW + nx) * 4);
            if (m2 && !up) { stack.push([nx, y - 1]); up = true; } else if (!m2) up = false;
          }
          if (y < PH - 1) {
            const m2 = match(((y + 1) * PW + nx) * 4);
            if (m2 && !down) { stack.push([nx, y + 1]); down = true; } else if (!m2) down = false;
          }
          nx++;
        }
      }
      try { ctx.putImageData(img, 0, 0); } catch (e) {}
    }
    function traceShape(c, x, y, dash) {
      c.strokeStyle = color; c.lineWidth = SIZES[sizeIdx];
      if (dash) { try { c.setLineDash([5, 4]); } catch (e) {} }
      c.beginPath();
      if (tool === 'line') { c.moveTo(sx, sy); c.lineTo(x, y); }
      else if (tool === 'rect') { c.rect(Math.min(sx, x), Math.min(sy, y), Math.abs(x - sx), Math.abs(y - sy)); }
      else if (tool === 'oval') {
        try { c.ellipse((sx + x) / 2, (sy + y) / 2, Math.abs(x - sx) / 2, Math.abs(y - sy) / 2, 0, 0, Math.PI * 2); }
        catch (e) { c.rect(Math.min(sx, x), Math.min(sy, y), Math.abs(x - sx), Math.abs(y - sy)); }
      }
      c.stroke();
      if (dash) { try { c.setLineDash([]); } catch (e) {} }
    }
    function sprayAt(x, y) {
      const r = SIZES[sizeIdx] * 3 + 4;
      ctx.fillStyle = color;
      for (let i = 0; i < 14; i++) {
        const a = Math.random() * Math.PI * 2, rr = Math.random() * r;
        ctx.fillRect(x + Math.cos(a) * rr, y + Math.sin(a) * rr, 1.5, 1.5);
      }
    }
    function dotLine(x0, y0, x1, y1, erase) {
      ctx.strokeStyle = erase ? '#ffffff' : color;
      ctx.lineWidth = erase ? SIZES[sizeIdx] * 3 + 2 : SIZES[sizeIdx];
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    cv.addEventListener('pointerdown', (e) => {
      try {
        e.preventDefault();
        try { cv.setPointerCapture(e.pointerId); } catch (err) {}
        const p = pos(e);
        if (tool === 'fill') { pushUndo(); flood(p.x, p.y, color); return; }
        pushUndo();
        drawing = true; sx = p.x; sy = p.y; last = p;
        if (tool === 'brush') dotLine(p.x, p.y, p.x + 0.1, p.y + 0.1, false);
        else if (tool === 'eraser') dotLine(p.x, p.y, p.x + 0.1, p.y + 0.1, true);
        else if (tool === 'spray') sprayAt(p.x, p.y);
      } catch (err) {}
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      try {
        const p = pos(e);
        if (tool === 'brush') { dotLine(last.x, last.y, p.x, p.y, false); last = p; }
        else if (tool === 'eraser') { dotLine(last.x, last.y, p.x, p.y, true); last = p; }
        else if (tool === 'spray') { sprayAt(p.x, p.y); last = p; }
        else { octx.clearRect(0, 0, PW, PH); traceShape(octx, p.x, p.y, true); }
      } catch (err) {}
    });
    function endStroke(e) {
      if (!drawing) return;
      drawing = false;
      try {
        if (tool === 'line' || tool === 'rect' || tool === 'oval') {
          const p = pos(e);
          octx.clearRect(0, 0, PW, PH);
          traceShape(ctx, p.x, p.y, false);
        }
      } catch (err) {}
    }
    cv.addEventListener('pointerup', endStroke);
    cv.addEventListener('pointercancel', () => { drawing = false; try { octx.clearRect(0, 0, PW, PH); } catch (e) {} });
    undoBtn.addEventListener('click', () => {
      try {
        const prev = undo.pop();
        if (prev) ctx.putImageData(prev, 0, 0);
      } catch (e) {}
    });
    clearBtn.addEventListener('click', () => {
      pushUndo();
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, PW, PH);
    });
    saveBtn.addEventListener('click', () => {
      try {
        const a = document.createElement('a');
        a.download = 'openfern-paint.png';
        a.href = cv.toDataURL('image/png');
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { try { a.remove(); } catch (e) {} }, 500);
      } catch (e) {}
    });
    paintFernPanel(panel);
    fernAppCleanup = () => { drawing = false; };
  } };
})();
function fernGo(target) {
  target = Math.max(0, Math.min(OPENFERN_SCREENS.length - 1, target));
  const modal = $('bookModal');
  if (!modal || modal.classList.contains('hidden')) return;
  if (fernApp || target === fernScreen || fernTurning || bookRaf || bookClosing) return;
  const leafR = $('bookLeafR'), fern = $('bookFern');
  const S = (i) => fernScreenData(i);
  if (bookMotionCalm() && !bookAnimForced()) {
    fernScreen = target;
    poseFernRest();
    return;
  }
  if (!leafR) { fernScreen = target; poseFernRest(); return; }
  fernTurning = true;
  const fromFlat = (fernScreen % 2 === 0);
  if (fromFlat) {
    // leaf flat on the right covering the base: both faces hidden, safe to ink
    try { renderFernHalf($('screenRBack'), S(target).left); } catch (e) {}
    try { renderFernHalf($('screenBase'), S(target).right); } catch (e) {}
  } else {
    // leaf lying left: its front faces down and the left half is covered
    try { renderFernHalf($('screenRFront'), S(target).right); } catch (e) {}
    try { renderFernHalf($('screenL'), S(target).left); } catch (e) {}
  }
  const fromAngle = fromFlat ? 0 : -180;
  const toAngle = fromFlat ? -180 : 0;
  const DUR = 650;
  const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(Math.max(t, 0), 1));
  let t0 = 0, raf = 0;
  const setFern = (p) => {
    try { if (fern) fern.style.opacity = String(Math.min(1, Math.abs(2 * p - 1) * 1.4)); } catch (e) {}
  };
  const step = (now) => {
    if (!t0) t0 = now;
    const p = Math.min((now - t0) / DUR, 1);
    const e = ease(p);
    try { leafR.style.transform = 'rotateY(' + (fromAngle + (toAngle - fromAngle) * e) + 'deg)'; } catch (err) {}
    setFern(p);
    if (p < 1 && fernTurning) raf = requestAnimationFrame(step);
    else {
      raf = 0; fernTurning = false;
      try { if (fern) fern.style.opacity = ''; } catch (err) {}
      fernScreen = target;
      if (fromFlat) {
        // leaf now lies left covering the left half: file the old left under it,
        // and lift the leaf 2px so the coplanar paper layers paint in order
        try { renderFernHalf($('screenL'), S(Math.max(0, target - 1)).left); } catch (err) {}
        try { if (leafR) leafR.style.transform = FERN_REST_LYING; } catch (err) {}
      }
      renderFernIndicator();
    }
  };
  raf = requestAnimationFrame(step);
  // Frames can starve on throttled pages — never trap the pager mid-turn.
  setTimeout(() => {
    if (!fernTurning) return;
    try { cancelAnimationFrame(raf); } catch (e) {}
    raf = 0; fernTurning = false;
    fernScreen = target;
    poseFernRest();
  }, DUR + 1500);
}
let bookRaf = 0;
let bookClosing = false;
let bookSkip = null;
let bookAnimSeq = 0;
function bookMotionCalm() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
}
function bookAnimForced() {
  try { return (settings.appearance && settings.appearance.bookAnim) === 'always'; } catch (e) { return false; }
}
function openBook() {
  openModal('book');
  try { if ($('bookModal')) $('bookModal').classList.remove('book-leaving'); } catch (e) {}
  try { $('bookVer').textContent = OPENFERN_VER; } catch (e) { /* cover shows the OpenFern version */ }
  try { if ($('bookSpreadMark')) $('bookSpreadMark').textContent = 'OpenFern ' + OPENFERN_VER; } catch (e) { /* edition mark is decorative */ }
  try {
    $('modalBack').classList.add('book-blur');
    $('book').classList.add('open');
  } catch (e) { /* book opens unblurred rather than not at all */ }
  const leaf = $('bookLeaf'), inner = $('bookInner'), back = $('bookBack'), fern = $('bookFern');
  if (!leaf || !inner) return;
  try { if (bookRaf) cancelAnimationFrame(bookRaf); } catch (e) {}
  bookRaf = 0;
  bookClosing = false;
  try { closeFernApp(); } catch (e) { /* every open starts on the grid */ }
  const pose = (e) => {
    // e: 0 = folded shut (cover on the right), 1 = full spread.
    try { leaf.style.transform = 'rotateY(' + (180 * (1 - e)) + 'deg)'; } catch (err) {}
    // The paging leaf (z7) sits over the right half at rest: keep the folding
    // cover above it for the whole swing so it folds over the FRONT, not
    // behind the paper. Restores to natural order on the open spread.
    try { leaf.style.zIndex = e >= 1 ? '' : '9'; } catch (err) {}
    try { inner.style.transform = e >= 1 ? '' : 'translateX(' + (-25 * (1 - e)) + '%)'; } catch (err) {}
    try { if (back) back.style.opacity = e <= 0 ? '0' : String(Math.min(1, e * 1.5)); } catch (err) {}
    try { if (fern) fern.style.opacity = e <= 0.55 ? '0' : String(Math.min(1, (e - 0.55) / 0.45)); } catch (err) {}
  };
  if (bookMotionCalm() && !bookAnimForced()) {
    // Respect the OS: no motion, straight to the open spread.
    pose(1);
    return;
  }
  const DUR = 1500, HOLD = 450;
  const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(Math.max(t, 0), 1));
  let t0 = 0;
  pose(0);
  bookSkip = () => {
    try {
      const m = $('bookModal');
      if (!m || m.classList.contains('hidden') || !bookRaf || bookClosing) { if (!bookRaf) bookSkip = null; return; }
      try { cancelAnimationFrame(bookRaf); } catch (err) {}
      bookRaf = 0;
      pose(1);
    } catch (err) {}
    bookSkip = null;
  };
  const step = (now) => {
    if (!t0) t0 = now;
    const t = now - t0 - HOLD;
    if (t < 0) {
      bookRaf = requestAnimationFrame(step);
      return;
    }
    const p = Math.min(t / DUR, 1);
    pose(ease(p));
    if (p < 1) bookRaf = requestAnimationFrame(step);
    else { bookRaf = 0; bookSkip = null; }
  };
  bookRaf = requestAnimationFrame(step);
  // Frames can starve on throttled pages — never leave the book folded.
  // The generation tag keeps a late guard from firing into a newer
  // animation (e.g. a close fold that reused the raf slot).
  const mySeq = ++bookAnimSeq;
  setTimeout(() => {
    if (!bookRaf || bookAnimSeq !== mySeq || bookClosing) return;
    try { cancelAnimationFrame(bookRaf); } catch (e) {}
    bookRaf = 0;
    bookSkip = null;
    try { pose(1); } catch (e) {}
  }, HOLD + DUR + 1500);
}
// Blur-click (and Esc) closes the book the way it opened: the left page
// folds back onto the right from the middle spine, then the modal hides.
// Reduced-motion machines keep the instant close. A second click while
// folding skips straight to shut.
function closeBook() {
  const modal = $('bookModal');
  if (!modal || modal.classList.contains('hidden')) { closeModals(); return; }
  if (bookClosing) { closeModals(); return; }
  if (bookMotionCalm() && !bookAnimForced()) { closeModals(); return; }
  // Fold from the canonical open spread: paging may have left the right
  // leaf lying left, so snap back to screen 0 first (one frame, then fold).
  try {
    if (fernScreen !== 0) { fernScreen = 0; poseFernRest(); }
    else {
      const lr = $('bookLeafR');
      if (lr && /-180/.test(String(lr.style.transform || ''))) poseFernRest();
    }
  } catch (e) { /* fold proceeds regardless */ }
  const leaf = $('bookLeaf'), inner = $('bookInner'), back = $('bookBack'), fern = $('bookFern');
  if (!leaf || !inner) { closeModals(); return; }
  bookClosing = true;
  try { if ($('bookModal')) $('bookModal').classList.add('book-leaving'); } catch (e) {}
  try { if (bookRaf) cancelAnimationFrame(bookRaf); } catch (e) {}
  bookRaf = 0;
  bookAnimSeq++;
  // Start from wherever the spread is (usually fully open).
  let from = 1;
  try {
    const m = String(leaf.style.transform || '').match(/rotateY\((-?[\d.]+)deg\)/);
    if (m) from = 1 - parseFloat(m[1]) / 180;
  } catch (e) { /* assume fully open */ }
  from = Math.min(1, Math.max(0, from));
  const pose = (e) => {
    try { leaf.style.transform = 'rotateY(' + (180 * (1 - e)) + 'deg)'; } catch (err) {}
    // Mirror of openBook: stay above the paging leaf so the cover folds over
    // the FRONT of the pages. closeModals resets the order when hidden.
    try { leaf.style.zIndex = '9'; } catch (err) {}
    try { inner.style.transform = e >= 1 ? '' : 'translateX(' + (-25 * (1 - e)) + '%)'; } catch (err) {}
    try { if (back) back.style.opacity = e <= 0 ? '0' : String(Math.min(1, e * 1.5)); } catch (err) {}
    try { if (fern) fern.style.opacity = e <= 0.55 ? '0' : String(Math.min(1, (e - 0.55) / 0.45)); } catch (err) {}
  };
  const DUR = 700;
  const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(Math.max(t, 0), 1));
  let t0 = 0;
  const step = (now) => {
    if (!t0) t0 = now;
    const p = Math.min((now - t0) / DUR, 1);
    pose(from * (1 - ease(p)));
    if (p < 1 && bookClosing) bookRaf = requestAnimationFrame(step);
    else { bookRaf = 0; bookClosing = false; closeModals(); }
  };
  try { bookRaf = requestAnimationFrame(step); }
  catch (e) { bookClosing = false; closeModals(); return; }
  // Same generation rule as the open guard: a reopened unfold must not be
  // mistaken for this fold, and vice versa.
  const mySeq = bookAnimSeq;
  setTimeout(() => {
    if (!bookClosing || bookAnimSeq !== mySeq) return;
    try { if (bookRaf) cancelAnimationFrame(bookRaf); } catch (e) {}
    bookRaf = 0; bookClosing = false;
    try { closeModals(); } catch (e) {}
  }, DUR + 1500);
}
// Small blocking question: big title, plain-English consequences, red
// confirm button. Resolves true only on explicit confirmation.
let confirmResolve = null;
function confirmDialog({ title, body, ok }) {
  try { closeModals(); } catch (e) { /* start clean */ }
  $('confirmTitle').textContent = title || 'Are you sure?';
  $('confirmBody').textContent = body || '';
  const okBtn = $('confirmOk');
  okBtn.textContent = ok || 'Confirm';
  okBtn.classList.add('solid');
  $('modalBack').classList.remove('hidden');
  document.querySelectorAll('#modalBack .modal').forEach((m) => m.classList.add('hidden'));
  $('confirmModal').classList.remove('hidden');
  return new Promise((resolve) => { confirmResolve = resolve; });
}
function settleConfirm(v) {
  try { closeModals(); } catch (e) { /* ignore */ }
  const r = confirmResolve;
  confirmResolve = null;
  if (r) r(v);
}
function renderProfileAvatar() { renderProfileAvatarInto($('profileAvatar')); }
function renderProfileAvatarInto(el) {
  if (!el) return; // settings rows build detached from the document
  el.style.background = myColor();
  setAvatarContent(el, { name: settings.name, avatar: settings.avatar });
}
function renderSwatches() { renderSwatchesInto($('colorSwatches')); }
function renderSwatchesInto(box) {
  if (!box) return; // settings rows build detached from the document
  box.innerHTML = '';
  const auto = document.createElement('button');
  auto.className = 'swatch auto' + (settings.color === 'auto' ? ' sel' : '');
  auto.textContent = 'Auto';
  auto.title = 'Pick from your name';
  auto.addEventListener('click', () => setColor('auto'));
  box.appendChild(auto);
  for (const c of MUTED_COLORS) {
    const b = document.createElement('button');
    b.className = 'swatch' + (settings.color === c ? ' sel' : '');
    b.style.background = c;
    b.title = c;
    b.addEventListener('click', () => setColor(c));
    box.appendChild(b);
  }
}
function setColor(c) {
  settings.color = c;
  persistSettings();
  pushIdentity();
  renderSwatches();
  renderAccount();
  renderProfileAvatar();
  renderPeers(session.peers);
}
function syncProfileUI() {
  const t = $('profileName');
  if (t) t.value = settings.name || '';
  renderSwatches();
  renderProfileAvatar();
}
function handleAvatarFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    try {
      const s = 128;
      const c = document.createElement('canvas');
      c.width = s;
      c.height = s;
      const g = c.getContext('2d');
      const side = Math.min(img.width, img.height);
      g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, s, s);
      settings.avatar = c.toDataURL('image/jpeg', 0.82);
    } catch (e) { /* canvas blocked */ }
    URL.revokeObjectURL(url);
    persistSettings();
    pushIdentity();
    renderAccount();
    renderProfileAvatar();
    renderPeers(session.peers);
  };
  img.src = url;
}

const TUTORIAL_STEPS = [
  {
    title: 'Welcome to FernNote',
    text: 'Your notes live on this computer — nothing leaves it unless you sync with a friend. This quick tour shows the essentials. Follow the ghost cursor.',
    center: true
  },
  {
    title: 'Make your first note',
    text: 'Click the highlighted button to create a note. It opens right away so you can type.',
    anchor: '#toolNew',
    click: '#toolNew'
  },
  {
    title: 'Write something',
    text: 'Click the page and type a line. Everything saves automatically as you go.',
    anchor: '#paper',
    click: '#editor'
  },
  {
    title: 'Make a folder',
    text: 'Keep things tidy: click the highlighted button, name your folder, and drag notes into it.',
    anchor: '#toolFolder',
    click: '#toolFolder'
  },
  {
    title: 'Sync with friends',
    text: 'Open the Multiplayer panel any time to get your room code, copy an invite, or join a friend. Nothing syncs until you say so.',
    anchor: '#mpToggle'
  },
  {
    title: 'You’re set',
    text: 'That’s the whole app: notes, folders, and private sync. Replay this tour anytime from Settings → Recommended.',
    center: true
  }
];

// ---------- boot ----------
// ---------- single instance per install ----------
// A second launch while one is already running would fight over the same
// storage. The first window owns a heartbeat lock; latecomers get a card
// with a Quit button instead of a second live app. Lock lives next to the
// data so portable copies each get their own.
const INSTANCE_ID = 'i' + Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
const INSTANCE_KEY = 'plainnotes-instance-v1';
async function claimSingleInstance() {
  if (!hasNeutralino()) return true; // browser dev: allow side by side
  const NL = window.Neutralino;
  let lock = null;
  try {
    const raw = await NL.storage.getData(INSTANCE_KEY);
    if (raw) lock = JSON.parse(raw);
  } catch (e) { lock = null; }
  if (lock && lock.id && lock.id !== INSTANCE_ID && (Date.now() - (lock.beat || 0)) < 15000) {
    showAlreadyRunning();
    return false;
  }
  const beat = async () => {
    try { await NL.storage.setData(INSTANCE_KEY, JSON.stringify({ id: INSTANCE_ID, beat: Date.now() })); } catch (e) {}
  };
  await beat();
  setInterval(beat, 5000);
  window.addEventListener('beforeunload', () => {
    try {
      NL.storage.getData(INSTANCE_KEY).then((raw) => {
        let cur = null;
        try { cur = raw ? JSON.parse(raw) : null; } catch (e) {}
        if (cur && cur.id === INSTANCE_ID) NL.storage.setData(INSTANCE_KEY, JSON.stringify({ id: null, beat: 0 }));
      }).catch(() => {});
    } catch (e) {}
  });
  return true;
}
function showAlreadyRunning() {
  document.title = 'FernNote is already running';
  document.body.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:center;height:100vh;background:#141417;color:#eee;font-family:system-ui,sans-serif">' +
    '<div style="text-align:center;max-width:420px;padding:32px">' +
    '<div style="font-size:17px;font-weight:700;margin-bottom:10px">FernNote is already running</div>' +
    '<div style="font-size:13px;color:#999;margin-bottom:20px">This install is open in another window. Running it twice can corrupt notes — close this one and use that.</div>' +
    '<button id="quitDupe" style="background:#d8b46a;border:0;border-radius:8px;padding:9px 22px;font-size:14px;font-weight:700;cursor:pointer;color:#161616">Quit this window</button>' +
    '</div></div>';
  const q = document.getElementById('quitDupe');
  if (q) q.addEventListener('click', () => {
    try {
      if (hasNeutralino() && window.Neutralino && window.Neutralino.app && window.Neutralino.app.exit) window.Neutralino.app.exit();
      else window.close();
    } catch (e) { try { window.close(); } catch (err) {} }
  });
}

async function boot() {
  if (hasNeutralino()) {
    try { window.Neutralino.init(); } catch (e) {}
  }
  if (!(await claimSingleInstance())) return; // second window: card shown, nothing else boots

  const storedSettings = await loadSettings();
  const isFirstBoot = !storedSettings;
  settings = Object.assign(
    { name: 'user' + Math.floor(100 + Math.random() * 900), color: 'auto', avatar: null, autoStart: false },
    storedSettings || {}
  );
  if (!settings.name) {
    try { settings.name = (localStorage.getItem(OLD_NAME_KEY) || '').trim(); } catch (e) {}
    if (!settings.name) settings.name = 'user' + Math.floor(100 + Math.random() * 900);
  }
  if (!settings.deviceId) {
    settings.deviceId = uid() + Date.now().toString(36);
    await persistSettings();
  }
  const legacyRoom = typeof settings.room === 'string' && settings.room ? settings.room : null;
  if ('room' in settings) {
    delete settings.room;
    await persistSettings();
  }

  projects = (await loadProjects()) || null;
  if (!projects) {
    const legacy = loadLegacy();
    if (legacy) {
      const imported = legacy.notes;
      for (const n of imported) { if (!n.folder) n.folder = 'Notes'; }
      const idset = new Set(imported.map((n) => n.id));
      const ltabs = legacy.tabs.filter((id) => idset.has(id));
      projects = [{
        id: uid(), name: 'My Notes', dir: null,
        kind: 'friends', leaderboard: true, lbSelf: {},
        notes: imported,
        tabs: ltabs.length > 0 ? ltabs : [imported.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0].id],
        collapsed: legacy.collapsed,
        room: legacyRoom || genCode()
      }];
    } else {
      // First run starts empty on purpose: starter notes are never created,
      // so notes the user deleted can never resurrect on launch.
      projects = [{
        id: uid(), name: 'My Notes', dir: null,
        kind: 'friends', leaderboard: true, lbSelf: {},
        notes: [], tabs: [], collapsed: [],
        room: genCode()
      }];
    }
    await saveProjects(projects);
  }
  for (const p of projects) {
    if (!p.id) p.id = uid();
    if (!p.name) p.name = 'Untitled project';
    if (!Array.isArray(p.notes)) p.notes = [];
    if (!Array.isArray(p.tabs)) p.tabs = [];
    if (!Array.isArray(p.collapsed)) p.collapsed = [];
    else p.collapsed = p.collapsed.filter((f) => !!f);
    if (!Array.isArray(p.folders)) p.folders = [];
    if (!p.room) p.room = genCode();
    // Never invent a password for an existing room: a public room stays
    // public (null key) so old code-only invites keep working. Only brand
    // new rooms get a secret (see defaultProject/createProject).
    if (!p.hostId && settings.deviceId) p.hostId = settings.deviceId;
    if (p.kind !== 'team' && p.kind !== 'friends') p.kind = 'friends';
    if (p.leaderboard === undefined) p.leaderboard = true;
    if (!p.lbSelf || typeof p.lbSelf !== 'object') p.lbSelf = {};
    if (!Array.isArray(p.folderOrder)) p.folderOrder = [];
    if (!p.sorts || typeof p.sorts !== 'object') p.sorts = {};
    if (!p.folderColors || typeof p.folderColors !== 'object') p.folderColors = {};
    if (!p.versions || typeof p.versions !== 'object') p.versions = {};
    if (!Array.isArray(p.trash)) p.trash = [];
    else {
      // Auto-expire: anything older than 30 days is gone for good.
      const cut = Date.now() - TRASH_DAYS * 86400000;
      const kept = p.trash.filter((e) => (e && e.deletedAt ? e.deletedAt : Date.now()) >= cut);
      if (kept.length !== p.trash.length) p.trash = kept;
    }
    for (const n of p.notes) { if (n.folder === undefined) n.folder = null; }
    if (p.notes.some((n) => typeof n.order !== 'number')) {
      const byF = {};
      for (const n of p.notes) {
        const f = (typeof n.folder === 'string' && n.folder) ? n.folder : '';
        (byF[f] = byF[f] || []).push(n);
      }
      for (const k of Object.keys(byF)) {
        byF[k].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).forEach((n, i) => { n.order = (i + 1) * 10; });
      }
    }
  }
  // One-way purge: starter notes the user deleted must never come back.
  // Matches the exact seed content only (folder + title + seed text), so a
  // user-written note that happens to share a title is left alone.
  const SEED_NOTES = [
    { folder: 'Notes', title: 'Welcome' },
    { folder: 'Maps', title: 'Forest' },
    { folder: 'Heroes', title: 'Common' }
  ];
  const SEED_TEXT = [
    'A fresh page', 'Area notes for the forest region',
    'Shared hero notes go here', 'Dark, plain shared writing',
    'A fresh plainnotes project', 'Keep one page per area'
  ];
  const isSeedNote = (n) => {
    if (!n || !SEED_NOTES.some((s) => (n.folder || null) === s.folder && n.title === s.title)) return false;
    return SEED_TEXT.some((t) => String(n.html || '').includes(t));
  };
  for (const p of projects) {
    const before = (p.notes || []).length;
    p.notes = (p.notes || []).filter((n) => !isSeedNote(n));
    if (p.notes.length !== before) {
      const keep = new Set(p.notes.map((n) => n.id));
      p.tabs = (p.tabs || []).filter((id) => keep.has(id));
    }
  }
  activeProjectId = (await loadActiveProjectId()) || null;
  if (!projects.some((p) => p.id === activeProjectId)) activeProjectId = projects[0].id;
  notes = activeProject().notes;
  openTabs = activeProject().tabs.filter((id) => byId(id));
  collapsed = new Set(activeProject().collapsed);
  folderOrder = Array.isArray(activeProject().folderOrder) ? activeProject().folderOrder.slice() : [];
  lbSelf = (activeProject().lbSelf && typeof activeProject().lbSelf === 'object') ? activeProject().lbSelf : {};
  if (openTabs.length === 0 && notes.length > 0) {
    openTabs = [sortedNotes()[0].id];
  }
  await saveProjects(projects);
  await saveActiveProjectId(activeProjectId);

  settings.editor = Object.assign({ fontSize: 15, spellcheck: true, showCursors: true, slashMenu: true }, settings.editor);
  settings.appearance = Object.assign({ pageWidth: 'comfortable', accent: '#b8b0a1', theme: 'dark', zoom: 100 }, settings.appearance);
  if (!['dark', 'light'].includes(settings.appearance.theme)) settings.appearance.theme = 'dark';
  if (!Number.isFinite(Number(settings.appearance.zoom))) settings.appearance.zoom = 100;
  settings.appearance.zoom = Math.max(70, Math.min(150, Math.round(Number(settings.appearance.zoom) || 100)));
  settings.code = Object.assign({ warn: true, warnLines: 10, defaultLang: null, wrap: false, tabWidth: 2, diagnostics: true, advanced: false, maxLine: 120 }, settings.code);
  settings.fun = Object.assign({ taskbarPop: false }, settings.fun);
  settings.presence = Object.assign({ showNote: true, peerAlerts: true }, settings.presence);
  if (![10, 20, 30].includes(settings.maxPeers)) settings.maxPeers = 30;
  settings.mpDisabled = settings.mpDisabled === true;
  if (typeof settings.relayUrl !== 'string') settings.relayUrl = '';
  else {
    const n = normalizeRelayUrl(settings.relayUrl);
    settings.relayUrl = (n && n !== F2F_RELAY_URL) ? n : '';
  }
  if (typeof settings.lastRelayOk !== 'string') settings.lastRelayOk = '';
  else {
    const n = normalizeRelayUrl(settings.lastRelayOk);
    settings.lastRelayOk = n || '';
  }
  // Existing profiles predate the tour: never ambush them. Only a genuinely
  // fresh download (no stored settings at all) gets the first-run tour.
  if (settings.tutorialDone === undefined) {
    settings.tutorialDone = !isFirstBoot;
    if (!isFirstBoot) await persistSettings();
  }
  if (settings.editor && (typeof settings.editor.tabWidth !== 'undefined' || typeof settings.editor.diagnostics !== 'undefined')) {
    if (typeof settings.editor.tabWidth === 'number') settings.code.tabWidth = settings.editor.tabWidth;
    if (typeof settings.editor.diagnostics === 'boolean') settings.code.diagnostics = settings.editor.diagnostics;
    delete settings.editor.tabWidth;
    delete settings.editor.diagnostics;
    await persistSettings();
  }
  settings.defaultDir = settings.defaultDir || '';
  if (typeof settings.toolbarVis !== 'object' || !settings.toolbarVis) settings.toolbarVis = {};
  applyEditorSettings();
  applyCursorVisibility();
  applyToolbarVisibility();
  applyAppearance();
  applyCodePrefs();

  renderProjectBar();
  renderRoom();
  await attachSession();
  renderRoomSettings();
  setInterval(() => {
    // Time accrues to the note that was actually edited, not wherever the
    // cursor idles: switching notes without typing starts no clock.
    if (activeId && activeId === lastActivityNote && document.hasFocus() && Date.now() - lastActivity < 60000) {
      lbSelfFor(activeId).t += 5000;
      lbDirty = true;
    }
    if (lbDirty && session && session.online) broadcastLb();
  }, 5000);
  // Safety copies: first one shortly after boot, then every 5 minutes.
  // Restore looks in the same place; if nothing is there it says so.
  setTimeout(() => { backupNow(true).catch(() => {}); }, 20000);
  setInterval(() => { backupNow(true).catch(() => {}); }, 5 * 60 * 1000);
  setInterval(() => { updateRelayDot(true); }, 30000);

  $('search').addEventListener('input', renderTree);
  $('toolSearch').addEventListener('click', () => $('search').focus());
  $('toolNew').addEventListener('click', () => createNote(null, false));
  $('brandBook').addEventListener('click', openBook);
  $('fernPrev').addEventListener('click', () => fernGo(fernScreen - 1));
  $('fernNext').addEventListener('click', () => fernGo(fernScreen + 1));
  $('bookModal').addEventListener('wheel', (e) => {
    try {
      if (!e.target || !e.target.closest || !e.target.closest('#book')) return;
      if (!e.deltaY) return;
      if (fernApp) return; // panels scroll natively while an app is open
      e.preventDefault();
      fernGo(fernScreen + (e.deltaY > 0 ? 1 : -1));
    } catch (err) { /* wheel paging is best-effort */ }
  }, { passive: false });
  $('toolFolder').addEventListener('click', newFolder);
  $('splitToggle').addEventListener('click', () => {
    if (splitId) closeSplit();
    else {
      const cur = selection.kind === 'notes' && selection.ids.length === 1 && selection.ids[0] !== activeId
        ? selection.ids[0]
        : null;
      openSplit(cur || activeId);
    }
  });
  $('splitClose').addEventListener('click', closeSplit);
  $('historyNoteSel').addEventListener('change', () => {
    historyModalNote = $('historyNoteSel').value;
    historyModalIdx = 0;
    renderHistoryModal();
  });
  $('toolCollapse').addEventListener('click', () => {
    const p = activeProject();
    const all = [...new Set([...notes.map(folderOf).filter(Boolean), ...((p && p.folders) || [])])];
    const anyOpen = all.some((f) => !collapsed.has(f));
    collapsed = new Set(anyOpen ? all : []);
    persist();
    renderTree();
  });

  $('docTitle').addEventListener('input', () => {
    const n = activeNote();
    if (!n) return;
    n.title = $('docTitle').value || 'Untitled';
    n.updatedAt = Date.now();
    sizeDocTitle();
    schedulePersist();
    // The tree shows the live title, but rebuilding it per keystroke
    // stutters typing and yanks scroll — debounce to a beat after typing.
    if (titleTreeTimer) clearTimeout(titleTreeTimer);
    titleTreeTimer = setTimeout(() => { titleTreeTimer = null; renderTree(); }, 250);
  });

  // Title rename gestures: double-click selects the whole name, a slow
  // second click (pause, then click again) does the same explorer-style,
  // and right-click offers Rename. The slow-click only fires when the
  // first click arrived while the field was unfocused, so caret
  // placement by clicking stays intact once you are editing.
  const _dt = $('docTitle');
  _dt.addEventListener('dblclick', () => { _dt.focus(); _dt.select(); });
  let _titleClickAt = 0;
  let _titleWasFocused = false;
  _dt.addEventListener('mousedown', () => { _titleWasFocused = (document.activeElement === _dt); });
  _dt.addEventListener('click', () => {
    const now = Date.now();
    if (!_titleWasFocused && _titleClickAt && now - _titleClickAt > 350 && now - _titleClickAt < 1200) {
      _dt.focus();
      _dt.select();
      _titleClickAt = 0;
      return;
    }
    _titleClickAt = now;
  });
  _dt.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    showMenu(e.clientX, e.clientY, [
      { label: 'Rename', action: () => { _dt.focus(); _dt.select(); } },
    ]);
  });

  document.querySelectorAll('#toolbar button[data-cmd]').forEach((b) => {
    b.addEventListener('click', () => runCmd(b.getAttribute('data-cmd'), b));
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#ctx')) hideMenu();
    if (!e.target.closest('.lang-picker')) closeLangList();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideMenu();
      hidePasteBar();
      closeLangList();
      if (confirmResolve) settleConfirm(false);
      else if (fernApp) closeFernApp();
      else if ($('bookModal') && !$('bookModal').classList.contains('hidden')) closeBook();
      else closeModals();
      if (selection.kind && (selection.ids.length !== 1 || selection.ids[0] !== activeId)) {
        clearSelection();
        renderTree();
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); persist(); }
    // Zoom lives here so it works from anywhere: Ctrl+= / Ctrl+- step, Ctrl+0 resets.
    if ((e.ctrlKey || e.metaKey) && ['=', '+', '-', '_', '0'].includes(e.key)) {
      const t = e.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
      if (!typing) {
        const cur = Number((settings.appearance && settings.appearance.zoom) || 100);
        if (e.key === '0') { e.preventDefault(); settings.appearance.zoom = 100; persistSettings(); applyAppearance(); try { renderSettingsContent(); } catch (err) {} }
        else if (e.key === '=' || e.key === '+') { e.preventDefault(); settings.appearance.zoom = Math.min(150, cur + 5); persistSettings(); applyAppearance(); try { renderSettingsContent(); } catch (err) {} }
        else if (e.key === '-' || e.key === '_') { e.preventDefault(); settings.appearance.zoom = Math.max(70, cur - 5); persistSettings(); applyAppearance(); try { renderSettingsContent(); } catch (err) {} }
      }
    }
    // App-level undo/redo for files + folders. Skipped inside text fields
    // and the editor so native/TipTap undo keeps working there.
    // Same guard carries explorer Copy / Cut / Paste (never fights typing).
    if ((e.ctrlKey || e.metaKey)) {
      const t = e.target;
      const editable = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (!editable) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); appUndo(); }
        else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); appRedo(); }
        else if (k === 'c') { if (selection.kind) { e.preventDefault(); copyExplorerSelection(false); } }
        else if (k === 'x') { if (selection.kind) { e.preventDefault(); copyExplorerSelection(true); } }
        else if (k === 'v') { if (clipBoard && clipBoard.ids.length) { e.preventDefault(); pasteExplorerInto(defaultPasteFolder()); } }
      }
    }
  });

  // Space skips the book unfold and the game page-turn — never inside text,
  // and never while a game owns Space itself (pong serves, snake pauses).
  document.addEventListener('keydown', (e) => {
    try {
      if (!e || e.key !== ' ') return;
      const t = e.target;
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT')) return;
      if (t && t.isContentEditable) return;
      if (fernApp) return;
      let skipped = false;
      if (fernTransSkip) { try { fernTransSkip(); skipped = true; } catch (err) {} }
      if (bookRaf && bookSkip) { try { bookSkip(); skipped = true; } catch (err) {} }
      if (skipped && e.cancelable) e.preventDefault();
    } catch (err) {}
  });

  $('rbCopy').addEventListener('click', async () => {
    if (await copyRoomCode()) {
      $('rbCopy').textContent = 'Copied';
      setTimeout(() => { $('rbCopy').textContent = 'Copy'; }, 1200);
    }
  });
  $('rbNew').addEventListener('click', newRoomCode);
  $('rbStart').addEventListener('click', startRoom);
  $('rbJoinToggle').addEventListener('click', () => {
    const row = $('rbJoinRow');
    if (!row) return;
    row.classList.toggle('hidden');
    if (!row.classList.contains('hidden')) $('rbJoinCode').focus();
  });
  $('rbJoinCode').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('rbJoin').click(); }
  });
  $('rbJoin').addEventListener('click', async () => {
    try {
      if (await joinRoom($('rbJoinCode').value)) {
        $('rbJoinCode').value = '';
        $('rbJoinRow').classList.add('hidden');
      }
    } catch (e) {
      flashNote('Could not join — try again', true);
    }
  });

  $('mpToggle').addEventListener('click', () => setRightbar($('rightbar').classList.contains('hidden')));
  $('connDot').addEventListener('click', toggleConnection);
  $('rbClose').addEventListener('click', () => setRightbar(false));
  $('rbConn').addEventListener('click', toggleConnection);
  $('rbSettings').addEventListener('click', () => openSettings('connection'));
  $('rbRoomSettings').addEventListener('click', () => openModal('roomSettings'));
  $('roomLbToggle').addEventListener('change', async (e) => {
    const p = activeProject();
    if (!p || !canConfigureRoom()) return;
    p.leaderboard = !!e.target.checked;
    await persist();
    renderRoomModal();
  });
  $('roomLbOpen').addEventListener('click', () => { closeModals(); openLeaderboard(); });
  $('roomConnBtn').addEventListener('click', async () => { await toggleConnection(); renderRoomModal(); renderRoomSettings(); });
  $('roomCopyBtn').addEventListener('click', async (e) => {
    if (await copyRoomCode()) {
      const b = e.currentTarget;
      b.textContent = 'Copied';
      setTimeout(() => { b.textContent = 'Copy'; }, 1200);
    }
  });
  $('roomInviteBtn').addEventListener('click', async (e) => {
    if (await copyInvite()) {
      const b = e.currentTarget;
      b.textContent = 'Invite copied';
      setTimeout(() => { b.textContent = 'Copy invite'; }, 1400);
    }
  });
  $('roomNewBtn').addEventListener('click', async () => { if (await newRoomCode()) renderRoomModal(); });
  $('roomPwCopy').addEventListener('click', async (e) => {
    const p = activeProject();
    const secret = (p && p.roomKey) || '';
    if (!secret) return;
    try { await navigator.clipboard.writeText(secret); } catch (err) { prompt('Room password:', secret); return; }
    const b = e.currentTarget;
    b.textContent = 'Copied';
    setTimeout(() => { b.textContent = 'Copy'; }, 1200);
  });
  $('roomPwNew').addEventListener('click', async () => {
    const p = activeProject();
    if (!p || !canConfigureRoom()) { flashNote('Only the host can change room settings', true); return; }
    p.roomKey = genSecret();
    await persist();
    renderRoomModal();
    if (session && session.online) {
      try { await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } catch (e) { /* offline */ }
    }
    flashNote('New password — friends rejoin with the new invite', true);
  });
  $('roomClaimBtn').addEventListener('click', async () => { await claimHost(); renderRoomModal(); renderRoomSettings(); });
  $('roomPresenceNote').addEventListener('change', async (e) => {
    settings.presence = Object.assign({}, settings.presence, { showNote: !!e.target.checked });
    await persistSettings();
    if (session) session.setOpenNote(e.target.checked ? activeId : null);
  });
  $('roomPeerAlerts').addEventListener('change', async (e) => {
    settings.presence = Object.assign({}, settings.presence, { peerAlerts: !!e.target.checked });
    await persistSettings();
  });
  $('roomMaxPeers').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    if (!canConfigureRoom()) { flashNote('Only the host can change room settings', true); return; }
    const v = Number(b.dataset.val);
    if (settings.maxPeers === v) return;
    settings.maxPeers = v;
    await persistSettings();
    renderRoomModal();
    const p = activeProject();
    if (p && p.room && session && session.online) {
      try { await session.ensureOnline(p.room, netOpts()); await rebindEditor(); } catch (err) { /* offline */ }
    }
  }));
  $('roomResetStats').addEventListener('click', resetMyStats);
  $('roomLeaveBtn').addEventListener('click', leaveRoom);
  $('lbRulesBtn').addEventListener('click', () => $('lbRulesBox').classList.toggle('hidden'));
  $('lbPrev').addEventListener('click', () => { if (lbPage > 1) { lbPage--; renderLb(); } });
  $('lbNext').addEventListener('click', () => { lbPage++; renderLb(); });
  document.querySelectorAll('#lbHeadRow .lb-col').forEach((b) => b.addEventListener('click', () => {
    if (lbSort.key === b.dataset.sort) lbSort.dir = lbSort.dir === -1 ? 1 : -1;
    else lbSort = { key: b.dataset.sort, dir: -1 };
    lbPage = 1;
    renderLb();
  }));

  $('accountBtn').addEventListener('click', () => openSettings('account'));
  $('settingsBtn').addEventListener('click', () => openSettings());
  $('customizeToolbar').addEventListener('click', () => openSettings('toolbar'));
  $('settingsSearch').addEventListener('input', () => renderSettingsContent());
  // Static shell hardening in one loop (no markup churn): dialog semantics
  // for screen readers, labels for placeholder-only inputs, and button
  // types so a future <form> wrapper can never turn clicks into submits.
  try {
    document.querySelectorAll('#modalBack .modal').forEach((m) => {
      if (!m.hasAttribute('role')) m.setAttribute('role', 'dialog');
      if (!m.hasAttribute('aria-modal')) m.setAttribute('aria-modal', 'true');
    });
    const labelled = [['#search', 'Search notes'], ['#docTitle', 'Note title'], ['#rbJoinCode', "Friend's invite"], ['#settingsSearch', 'Search settings']];
    for (const [sel, name] of labelled) {
      const el = document.querySelector(sel);
      if (el && !el.getAttribute('aria-label')) el.setAttribute('aria-label', name);
    }
    document.querySelectorAll('button:not([type])').forEach((b) => { b.type = 'button'; });
  } catch (e) { /* cosmetic only, never blocks boot */ }
  $('projectBar').addEventListener('click', () => openModal('projects'));
  $('newProjectBtn').addEventListener('click', () => openNewProjectModal());
  $('projectCancel').addEventListener('click', () => openModal('projects'));
  $('projectCreate').addEventListener('click', createProject);
  $('projectBrowse').addEventListener('click', browseProjectDir);
  $('projectNameInput').addEventListener('input', updateProjectPreview);
  $('projectDirInput').addEventListener('input', updateProjectPreview);
  $('modalBack').addEventListener('click', (e) => {
    if (e.target === $('modalBack')) {
      if (confirmResolve) settleConfirm(false);
      else if ($('bookModal') && !$('bookModal').classList.contains('hidden')) closeBook();
      else closeModals();
    }
  });
  $('confirmOk').addEventListener('click', () => settleConfirm(true));
  $('confirmCancel').addEventListener('click', () => settleConfirm(false));
  $('updateLater').addEventListener('click', () => closeModals());
  $('updateSkip').addEventListener('click', async () => {
    try {
      if (updateInfoCache) { settings.skipUpdateTag = updateInfoCache.tag; await persistSettings(); }
    } catch (e) { /* skip is remembered best-effort */ }
    finally { closeModals(); }
  });
  $('updateNow').addEventListener('click', () => {
    const info = updateInfoCache;
    if (!info) { closeModals(); return; }
    // Modal stays open with live progress; the app exits on success.
    runUpdate(info);
  });
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModals));

  $('pasteAsCode').addEventListener('click', insertPendingAsCode);
  $('pasteAsText').addEventListener('click', hidePasteBar);
  $('pasteDismiss').addEventListener('click', hidePasteBar);
  $('editor').addEventListener('contextmenu', (e) => {
    if (!editor) return;
    let coords = null;
    try { coords = editor.view.posAtCoords({ left: e.clientX, top: e.clientY }); } catch (err) { return; }
    if (!coords) return;
    let $pos = null;
    try { $pos = editor.view.state.doc.resolve(coords.pos); } catch (err) { return; }
    if (!$pos || $pos.parent.type.name !== 'codeBlock') return;
    e.preventDefault();
    e.stopPropagation();
    closeLangList();
    const blockStart = $pos.pos - $pos.parentOffset - 1;
    const text = $pos.parent.textContent || '';
    showMenu(e.clientX, e.clientY, codeBlockMenu(editor.view, blockStart, text, e.clientX, e.clientY));
  });
  $('editor').addEventListener('mousemove', (e) => {
    clearTimeout(hoverTimer);
    const x = e.clientX, y = e.clientY;
    hoverTimer = setTimeout(() => showHoverAt(x, y), 220);
  });
  $('editor').addEventListener('mouseleave', hideHover);

  $('emptyNew').addEventListener('click', () => createNote(null, false));
  $('sidebar').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.note-item, .folder-head, input, button')) return;
    e.preventDefault();
    showMenu(e.clientX, e.clientY, [
      { label: 'New note', action: () => createNote(null, false) },
      { label: 'New folder', action: newFolder },
      ...(clipBoard && clipBoard.ids.length ? [{ label: 'Paste', action: () => pasteExplorerInto('') }] : [])
    ]);
  });
  $('tabbar').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.tab')) return;
    e.preventDefault();
    showMenu(e.clientX, e.clientY, [
      { label: 'New note', action: () => createNote(null, false) }
    ]);
  });
  [$('paperWrap'), $('tree')].forEach((el) => el.addEventListener('scroll', () => { hideMenu(); closeLangList(); }));
  // Taskbar-drop easter egg (opt-in): dragging a note out of the window and
  // letting go pops FernNote back up. Approximation — the OS never tells
  // us the drop actually landed on the taskbar.
  let dragExitedWindow = false;
  document.addEventListener('dragleave', () => { dragExitedWindow = true; });
  document.addEventListener('drop', () => { dragExitedWindow = false; });
  document.addEventListener('dragend', async () => {
    const dropped = dragPayload;
    clearDropMarks();
    dragPayload = null;
    clearDragGhost();
    document.querySelectorAll('.dragging').forEach((x) => x.classList.remove('dragging'));
    if (!dragExitedWindow) return;
    dragExitedWindow = false;
    if (!(settings.fun && settings.fun.taskbarPop)) return;
    // Taskbar-drop: open the dropped NOTE in Windows Notepad (kladblok) —
    // plain .txt so Notepad can read it. Falls back to popping FernNote up.
    if (dropped && dropped.kind === 'note') {
      try {
        const n = byId(dropped.id);
        if (n && await openNoteInNotepad(n)) return;
      } catch (e) { /* fall through to focus */ }
    }
    try {
      if (hasNeutralino() && window.Neutralino && window.Neutralino.window) {
        try { await window.Neutralino.window.show(); } catch (e) { /* already visible */ }
        try { await window.Neutralino.window.focus(); } catch (e) { /* ignore */ }
      } else if (typeof window.focus === 'function') {
        window.focus();
      }
    } catch (e) { /* ignore */ }
  });

  window.addEventListener('beforeunload', () => {
    persistSync();
  });

  renderAccount();
  renderConn();
  renderRoomSettings();
  // The Multiplayer panel never pops up on its own: boot with it closed,
  // open it from the status bar whenever you want it.
  try { localStorage.setItem(MP_KEY, '0'); } catch (e) { /* fresh boot, panel shut */ }
  setRightbar(false);
  try {
    const s0 = fernScreenData(0), s1 = fernScreenData(1);
    renderFernHalf($('screenL'), s0.left);
    renderFernHalf($('screenBase'), s0.right);
    renderFernHalf($('screenRFront'), s0.right);
    renderFernHalf($('screenRBack'), s1.left);
    renderFernIndicator();
  } catch (e) { /* home screen renders on first open at the latest */ }
  // Safety net: a backdrop with no visible modal is always a bug — hide it.
  setInterval(() => {
    try {
      const back = $('modalBack');
      if (!back || back.classList.contains('hidden')) return;
      const anyOpen = Array.from(back.querySelectorAll('.modal')).some((m) => !m.classList.contains('hidden'));
      if (!anyOpen) back.classList.add('hidden');
    } catch (e) { /* ignore */ }
  }, 2000);
  // Nudge the compositor after resizes so no region stays unpainted.
  let rzT = null;
  window.addEventListener('resize', () => {
    hideMenu();
    closeLangList();
    if (rzT) clearTimeout(rzT);
    rzT = setTimeout(() => { try { void document.body.offsetHeight; } catch (e) { /* ignore */ } }, 200);
  });
  let lastErrToast = 0;
  window.addEventListener('error', (e) => {
    const now = Date.now();
    if (now - lastErrToast < 15000) return;
    lastErrToast = now;
    try {
      const msg = String((e && e.message) || 'unknown error');
      let stack = '';
      try { stack = e && e.error && e.error.stack ? String(e.error.stack).slice(0, 500) : ''; } catch (err) { /* no stack */ }
      try { console.error('[unhandled diagnostic]', msg, stack); } catch (err) { /* logging only */ }
      try {
        settings.lastError = { msg: msg.slice(0, 200), stack, at: Date.now() };
        persistSettings();
      } catch (err) { /* diagnostic only */ }
      flashNote('Glitch: ' + msg.slice(0, 120) + ' — press Esc if anything looks stuck', true, 6000);
    } catch (err) { /* ignore */ }
  });
  const first = byId(openTabs[openTabs.length - 1]) || sortedNotes()[0];
  if (first) await openNote(first.id);
  else await showEmpty();
  // First download ever: greet with the interactive tour.
  if (!settings.tutorialDone) {
    try {
      startTutorial(TUTORIAL_STEPS, async () => {
        settings.tutorialDone = true;
        await persistSettings();
      });
    } catch (e) { /* tour is optional, never fatal */ }
  }
  // Update check, once the UI has settled. Silent unless something is new.
  setTimeout(() => autoUpdateCheck(0), 8000);
}

boot();
