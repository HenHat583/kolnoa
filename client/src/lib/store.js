// App state mirrored from the server (account, addons, profiles, the active profile's data) + mutations.
import { useSyncExternalStore } from 'react';
import { fetchManifest, normalizeUrl, subsGuard } from './addons.js';
import { ENGINE } from './engine.js';

const PROFILE_KEY = 'kolnoa:profile';
const UNLOCK_KEY = 'kolnoa:unlocked';

let state = {
  loaded: false, profileId: null, profiles: [], account: null, serverAddons: [], builtin: [], addons: [], allAddons: [],
  library: {}, settings: {}, tv: {}, iptvSources: [], server: {},
};
const listeners = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  // Addons visible to the active profile: account/server addons + built-in IPTV addon, minus the profile's disabled ones.
  if (['serverAddons', 'builtin', 'settings', 'profiles', 'profileId'].some((k) => k in patch)) {
    const all = [...state.serverAddons, ...state.builtin];
    const off = new Set(state.settings.disabledAddons || []);
    const kids = state.profiles.find((p) => p.id === state.profileId)?.kids;
    state.allAddons = all;
    state.addons = all.filter((a) => !off.has(a.transportUrl) && !(kids && a.manifest.behaviorHints?.adult));
  }
  listeners.forEach((l) => l());
};

export const getState = () => state;
export const useStore = (select) => useSyncExternalStore(
  (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
  () => select(state),
);

export const req = async (method, url, body, headers) => {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
};
const P = (path) => `/api/p/${state.profileId}/${path}`;

const applyPublic = (pub) => set({ account: pub.account, serverAddons: pub.addons, profiles: pub.profiles, iptvSources: pub.iptvSources, ...(pub.server ? { server: { ...state.server, ...pub.server } } : {}) });

async function loadBuiltin() {
  try {
    const manifest = await (await fetch('/iptv/manifest.json')).json();
    set({ builtin: manifest.catalogs.length ? [{ transportUrl: `${ENGINE}/iptv/manifest.json`, manifest, flags: { builtin: true, protected: true } }] : [] });
  } catch { set({ builtin: [] }); }
}

export async function load() {
  let pid = localStorage.getItem(PROFILE_KEY);
  const s = await req('GET', `/api/state${pid ? `?profile=${pid}` : ''}`);
  if (!s.profiles.some((p) => p.id === pid)) pid = null;
  const locked = pid && s.profiles.find((p) => p.id === pid).hasPin && sessionStorage.getItem(UNLOCK_KEY) !== pid;
  if (locked) pid = null;
  applyPublic(s);
  subsGuard.off = !!s.server?.noRealSubs;
  set({ server: s.server, profileId: pid, ...(pid && s.profileData ? s.profileData : { library: {}, settings: {}, tv: {} }), loaded: true });
  loadBuiltin();
}
// Pick up changes made from other devices.
addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.profileId) load().catch(() => {}); });

// ---- profiles
export async function selectProfile(id, pin) {
  const p = state.profiles.find((x) => x.id === id);
  if (p?.hasPin) {
    const { ok } = await req('POST', `/api/profiles/${id}/unlock`, { pin });
    if (!ok) throw new Error('Wrong PIN');
    sessionStorage.setItem(UNLOCK_KEY, id);
  }
  localStorage.setItem(PROFILE_KEY, id);
  await load();
}
export const signOutProfile = () => { localStorage.removeItem(PROFILE_KEY); sessionStorage.removeItem(UNLOCK_KEY); set({ profileId: null }); };
export const createProfile = async (p) => applyPublic(await req('POST', '/api/profiles', p));
export const updateProfile = async (id, p) => applyPublic(await req('PUT', `/api/profiles/${id}`, p));
export const deleteProfile = async (id) => {
  applyPublic(await req('DELETE', `/api/profiles/${id}`));
  if (id === state.profileId) signOutProfile();
};
export const currentProfile = () => state.profiles.find((p) => p.id === state.profileId);

// ---- account
export const accountLinkCreate = () => req('POST', '/api/account/link');
// true once the code was approved on stremio.com (state now has the account)
export const accountLinkPoll = async (code) => { const r = await req('GET', `/api/account/link/${code}`); if (r.pending) return false; applyPublic(r); return true; };
export const accountLogout = async () => applyPublic(await req('POST', '/api/account/logout'));
export const accountSync = async () => applyPublic(await req('POST', '/api/account/sync'));
export const importStremioLibrary = async () => {
  const r = await req('POST', P('import-stremio-library'));
  set({ library: r.library });
  return r.imported;
};

// ---- addons
const saveAddons = async (addons) => { set({ serverAddons: addons }); applyPublic(await req('PUT', '/api/addons', addons)); };

export async function installAddon(url, manifest) {
  const transportUrl = normalizeUrl(url);
  manifest ||= await fetchManifest(transportUrl);
  const rest = state.serverAddons.filter((a) => a.transportUrl !== transportUrl);
  return saveAddons([...rest, { transportUrl, manifest, flags: {} }]);
}
export const uninstallAddon = (transportUrl) => saveAddons(state.serverAddons.filter((a) => a.transportUrl !== transportUrl));
export const moveAddon = (transportUrl, dir) => {
  const list = [...state.serverAddons];
  const i = list.findIndex((a) => a.transportUrl === transportUrl);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  return saveAddons(list);
};
export const setAddonEnabled = (transportUrl, on) => {
  const off = new Set(state.settings.disabledAddons || []);
  on ? off.delete(transportUrl) : off.add(transportUrl);
  return saveSettings({ disabledAddons: [...off] });
};

// ---- settings (per profile) + server settings
export const saveSettings = (patch) => { set({ settings: { ...state.settings, ...patch } }); return req('PUT', P('settings'), patch); };
// Translation API keys (server/providers.js): every call answers the keys' new public view, kept in server.translate.
export async function translateApi(method, path, body) {
  const r = await req(method, '/api/translate' + path, body);
  const t = r.translate || (r.keys ? r : null);
  if (t) set({ server: { ...state.server, translate: t, hasGeminiKey: !t.free && t.keys.some((k) => !['invalid', 'model'].includes(k.status)) } });
  return r;
}
export const saveServer = async (patch) => set({ server: { ...state.server, ...(await req('PUT', '/api/server', patch)) } });

// ---- app updates (desktop engine; the Android app updates itself natively)
const setUpdate = (update) => { set({ server: { ...state.server, update } }); return update; };
export const checkUpdate = async () => setUpdate(await req('POST', '/api/update/check'));
export const downloadUpdate = async () => setUpdate(await req('POST', '/api/update/download'));
export const pollUpdate = async () => setUpdate(await req('GET', '/api/update'));
// How many recordings an update (which closes the app) would cancel.
export const recordingsBusy = () => fetch('/api/recordings').then((r) => r.json()).then((l) => l.filter((x) => ['scheduled', 'recording'].includes(x.status)).length).catch(() => 0);
export const installUpdate = () => req('POST', '/api/update/install', undefined, { 'X-Kolnoa': '1' }); // the header keeps other web pages from triggering it
// The engine looks for updates by itself; pick up what it found.
setInterval(() => state.loaded && pollUpdate().catch(() => {}), 10 * 60e3);
// The engine's first look, a few seconds after start: fetch its result once it is in (the pop-up offers it).
const firstLook = async (n = 0) => {
  const u = state.loaded ? await pollUpdate().catch(() => null) : null;
  if ((!u || u.status === 'checking') && n < 20) setTimeout(() => firstLook(n + 1), 2000);
};
setTimeout(firstLook, 5000);

// ---- live TV customisation (per profile)
export const saveTv = (patch) => { set({ tv: { ...state.tv, ...patch } }); return req('PUT', P('tv'), patch).catch((e) => console.warn('tv save', e)); };

// ---- IPTV sources (shared)
export const addSource = async (src) => { applyPublic(await req('POST', '/api/iptv/sources', src)); await loadBuiltin(); };
export const updateSource = async (id, patch) => { applyPublic(await req('PUT', `/api/iptv/sources/${id}`, patch)); await loadBuiltin(); };
// Reloads everything, also after an error: the profile's favourites and numbers for its channels are gone too.
export const removeSource = async (id) => { try { await req('DELETE', `/api/iptv/sources/${id}`); } finally { await load(); } };
export const refreshSource = async (id) => { applyPublic(await req('POST', `/api/iptv/sources/${id}/refresh`)); await loadBuiltin(); };

// ---- library (per profile)
const now = () => new Date().toISOString();
const newItem = (meta) => ({
  _id: meta.id, type: meta.type, name: meta.name, poster: meta.poster, posterShape: meta.posterShape || 'poster',
  background: meta.background, logo: meta.logo, removed: true, temp: true, _ctime: now(), _mtime: now(),
  state: { lastWatched: null, timeOffset: 0, duration: 0, video_id: null, watched: [], timesWatched: 0, upNext: false, lastStream: null },
});

const put = (item) => {
  item = { ...item, _mtime: now() };
  set({ library: { ...state.library, [item._id]: item } });
  return req('PUT', P(`library/${encodeURIComponent(item._id)}`), item).catch((e) => console.warn('library save', e));
};
const itemFor = (meta) => {
  const cur = state.library[meta.id];
  const base = cur || newItem(meta);
  return { ...base, name: meta.name || base.name, poster: meta.poster || base.poster, background: meta.background || base.background, logo: meta.logo || base.logo, posterShape: meta.posterShape || base.posterShape, state: { ...base.state } };
};

export const addToLibrary = (meta) => put({ ...itemFor(meta), removed: false, temp: false });
export const removeFromLibrary = (id) => state.library[id] && put({ ...state.library[id], removed: true });

export function saveProgress(meta, videoId, time, duration, stream) {
  const item = itemFor(meta);
  item.state = { ...item.state, lastWatched: now(), timeOffset: time, duration, video_id: videoId, upNext: false, lastStream: stream ? { videoId, stream } : item.state.lastStream };
  return put(item);
}

export function finishVideo(meta, videoId, nextVideoId) {
  const item = itemFor(meta);
  const watched = new Set(item.state.watched);
  watched.add(videoId);
  item.state = {
    ...item.state, lastWatched: now(), watched: [...watched], timesWatched: item.state.timesWatched + 1,
    timeOffset: 0, video_id: nextVideoId || videoId, upNext: !!nextVideoId,
  };
  return put(item);
}

export function setWatched(meta, videoIds, watched) {
  const item = itemFor(meta);
  const s = new Set(item.state.watched);
  videoIds.forEach((v) => (watched ? s.add(v) : s.delete(v)));
  item.state = { ...item.state, watched: [...s] };
  return put(item);
}

export const dismissContinue = (id) => state.library[id] && put({ ...state.library[id], state: { ...state.library[id].state, timeOffset: 0, upNext: false } });

export const continueWatching = (library) => Object.values(library)
  .filter((i) => i.state && (i.state.timeOffset > 0 || i.state.upNext))
  .sort((a, b) => new Date(b.state.lastWatched || 0) - new Date(a.state.lastWatched || 0));
