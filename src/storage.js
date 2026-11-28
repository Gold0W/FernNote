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
  try { localStorage.setItem(k, v); } catch (e) { /* full/blocked */ }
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
  if (!hasNeutralino()) return;
  try {
    await window.Neutralino.storage.setData(key, data);
  } catch (e) { /* non-fatal */ }
}
function parseJson(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

export async function loadProjects() {
  const p = parseJson((await nlGet(PROJECTS_KEY)) || lsGet(PROJECTS_KEY) || lsGet(LEGACY_PROJECTS_KEY));
  return Array.isArray(p) ? p : null;
}
export async function saveProjects(projects) {
  const data = JSON.stringify(projects || []);
  lsSet(PROJECTS_KEY, data);
  await nlSet(PROJECTS_KEY, data);
}
export function saveProjectsSync(projects) {
  const data = JSON.stringify(projects || []);
  lsSet(PROJECTS_KEY, data);
  nlSet(PROJECTS_KEY, data);
}
export async function loadActiveProjectId() {
  return (await nlGet(ACTIVE_KEY)) || lsGet(ACTIVE_KEY) || lsGet(LEGACY_ACTIVE_KEY) || null;
}
export async function saveActiveProjectId(id) {
  const v = id || '';
  lsSet(ACTIVE_KEY, v);
  await nlSet(ACTIVE_KEY, v);
}
export function saveActiveProjectIdSync(id) {
  const v = id || '';
  lsSet(ACTIVE_KEY, v);
  nlSet(ACTIVE_KEY, v);
}

export async function loadSettings() {
  const s = parseJson((await nlGet(SETTINGS_KEY)) || lsGet(SETTINGS_KEY) || lsGet(LEGACY_SETTINGS_KEY));
  return s && typeof s === 'object' ? s : null;
}
export async function saveSettings(s) {
  const data = JSON.stringify(s || {});
  lsSet(SETTINGS_KEY, data);
  await nlSet(SETTINGS_KEY, data);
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
