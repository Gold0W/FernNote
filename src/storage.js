// Local persistence: Neutralino storage when inside the desktop app (v6 positional API),
// localStorage everywhere (also the fallback, and the only store in browser mode).
const LEGACY_NOTES_KEY = 'plainnotes.v1.notes';
const LEGACY_TABS_KEY = 'plainnotes.tabs';
const LEGACY_COLLAPSED_KEY = 'plainnotes.collapsed';
// Neutralino native storage rejects dots in keys
// (NE_ST_INVSTKY, must match ^[a-zA-Z-_0-9]{1,50}$), so the live keys use
// dashes. The old dotted names survive only as localStorage fallbacks so
// browser users keep their data after upgrading.
const PROJECTS_KEY = 'plainnotes-projects-v1';
const ACTIVE_KEY = 'plainnotes-activeProject-v1';
const SETTINGS_KEY = 'plainnotes-settings-v1';
const LEGACY_PROJECTS_KEY = 'plainnotes.projects.v1';
const LEGACY_ACTIVE_KEY = 'plainnotes.activeProject.v1';
const LEGACY_SETTINGS_KEY = 'plainnotes.settings.v1';

function hasNeutralino() {
  return typeof window !== 'undefined' && typeof window.Neutralino !== 'undefined';
}
function lsGet(k) {
  try { return localStorage.getItem(k); } catch (e) { return null; }
}
function lsSet(k, v) {
  try { localStorage.setItem(k, v); return true; } catch (e) { return false; }
}
async function nlGet(key) {
  if (!hasNeutralino()) return null;
  try {
    const v = await window.Neutralino.storage.getData(key);
    return typeof v === 'string' && v.length > 0 ? v : null;
  } catch (e) {
    return null; // key missing on first run
  }
}
async function nlSet(key, data) {
  if (!hasNeutralino()) return true;
  try {
    await window.Neutralino.storage.setData(key, data);
    return true;
  } catch (e) {
    return false;
  }
}
// Write-once timestamps so boot can tell which store is newer. Without
// them, a close-window save that reached localStorage but not the native
// store would be silently discarded on relaunch (native preferred blindly).
const PROJECTS_TS_KEY = 'plainnotes-projects-ts-v1';
const ACTIVE_TS_KEY = 'plainnotes-activeProject-ts-v1';
const SETTINGS_TS_KEY = 'plainnotes-settings-ts-v1';
function stampTs(key) {
  const v = String(Date.now());
  lsSet(key, v);
  nlSet(key, v); // fire-and-forget: localStorage is the synchronous truth
}
function pickNewer(nlData, lsData, nlTs, lsTs) {
  const a = parseInt(nlTs || '', 10), b = parseInt(lsTs || '', 10);
  const aOk = Number.isFinite(a), bOk = Number.isFinite(b);
  if (aOk && bOk) return a >= b ? (nlData || lsData) : (lsData || nlData);
  return nlData || lsData; // pre-timestamp installs: legacy precedence
}
function parseJson(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

export async function loadProjects() {
  const nl = await nlGet(PROJECTS_KEY), ls = lsGet(PROJECTS_KEY);
  const raw = pickNewer(nl, ls, await nlGet(PROJECTS_TS_KEY), lsGet(PROJECTS_TS_KEY)) || lsGet(LEGACY_PROJECTS_KEY);
  const p = parseJson(raw);
  return Array.isArray(p) ? p : null;
}
export async function saveProjects(projects) {
  const data = JSON.stringify(projects || []);
  const a = lsSet(PROJECTS_KEY, data);
  const b = await nlSet(PROJECTS_KEY, data);
  if (a) stampTs(PROJECTS_TS_KEY);
  return a && b;
}
export function saveProjectsSync(projects) {
  const data = JSON.stringify(projects || []);
  const a = lsSet(PROJECTS_KEY, data);
  nlSet(PROJECTS_KEY, data);
  if (a) stampTs(PROJECTS_TS_KEY);
  return a;
}
export async function loadActiveProjectId() {
  const nl = await nlGet(ACTIVE_KEY), ls = lsGet(ACTIVE_KEY);
  return pickNewer(nl, ls, await nlGet(ACTIVE_TS_KEY), lsGet(ACTIVE_TS_KEY)) || lsGet(LEGACY_ACTIVE_KEY) || null;
}
export async function saveActiveProjectId(id) {
  const v = id || '';
  const a = lsSet(ACTIVE_KEY, v);
  const b = await nlSet(ACTIVE_KEY, v);
  if (a) stampTs(ACTIVE_TS_KEY);
  return a && b;
}
export function saveActiveProjectIdSync(id) {
  const v = id || '';
  const a = lsSet(ACTIVE_KEY, v);
  nlSet(ACTIVE_KEY, v);
  if (a) stampTs(ACTIVE_TS_KEY);
  return a;
}

export async function loadSettings() {
  const nl = await nlGet(SETTINGS_KEY), ls = lsGet(SETTINGS_KEY);
  const raw = pickNewer(nl, ls, await nlGet(SETTINGS_TS_KEY), lsGet(SETTINGS_TS_KEY)) || lsGet(LEGACY_SETTINGS_KEY);
  const s = parseJson(raw);
  return s && typeof s === 'object' ? s : null;
}
export async function saveSettings(s) {
  const data = JSON.stringify(s || {});
  const a = lsSet(SETTINGS_KEY, data);
  const b = await nlSet(SETTINGS_KEY, data);
  if (a) stampTs(SETTINGS_TS_KEY);
  return a && b;
}

// One-time import of the pre-project notes format (localStorage only).
export function loadLegacy() {
  const notes = parseJson(lsGet(LEGACY_NOTES_KEY));
  if (!Array.isArray(notes) || notes.length === 0) return null;
  const tabs = parseJson(lsGet(LEGACY_TABS_KEY));
  const collapsed = parseJson(lsGet(LEGACY_COLLAPSED_KEY));
  return {
    notes,
    tabs: Array.isArray(tabs) ? tabs : [],
    collapsed: Array.isArray(collapsed) ? collapsed : []
  };
}
