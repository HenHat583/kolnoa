// App state mirrored from the server (addons, library, settings) + library mutations.
import { useSyncExternalStore } from 'react';
import { fetchManifest, normalizeUrl } from './addons.js';

let state = { loaded: false, addons: [], library: {}, settings: {}, server: {} };
const listeners = new Set();
const set = (patch) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };

export const getState = () => state;
export const useStore = (select) => useSyncExternalStore(
  (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
  () => select(state),
);

const req = async (method, url, body) => {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
};

export async function load() {
  set({ ...(await req('GET', '/api/state')), loaded: true });
}
// Pick up changes made from other devices.
addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.loaded) load().catch(() => {}); });

// ---- addons
const saveAddons = (addons) => { set({ addons }); return req('PUT', '/api/addons', addons); };

export async function installAddon(url, manifest) {
  const transportUrl = normalizeUrl(url);
  manifest ||= await fetchManifest(transportUrl);
  const rest = state.addons.filter((a) => a.transportUrl !== transportUrl && a.manifest.id !== manifest.id);
  return saveAddons([...rest, { transportUrl, manifest, flags: {} }]);
}
export const uninstallAddon = (transportUrl) => saveAddons(state.addons.filter((a) => a.transportUrl !== transportUrl));
export const moveAddon = (transportUrl, dir) => {
  const list = [...state.addons];
  const i = list.findIndex((a) => a.transportUrl === transportUrl);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  return saveAddons(list);
};
export const isInstalled = (transportUrl) => state.addons.some((a) => a.transportUrl === transportUrl);

// ---- settings
export const saveSettings = (patch) => { set({ settings: { ...state.settings, ...patch } }); return req('PUT', '/api/settings', patch); };

// ---- library
const now = () => new Date().toISOString();
const newItem = (meta) => ({
  _id: meta.id, type: meta.type, name: meta.name, poster: meta.poster, posterShape: meta.posterShape || 'poster',
  background: meta.background, logo: meta.logo, removed: true, temp: true, _ctime: now(), _mtime: now(),
  state: { lastWatched: null, timeOffset: 0, duration: 0, video_id: null, watched: [], timesWatched: 0, upNext: false, lastStream: null },
});

const put = (item) => {
  item = { ...item, _mtime: now() };
  set({ library: { ...state.library, [item._id]: item } });
  return req('PUT', `/api/library/${encodeURIComponent(item._id)}`, item).catch((e) => console.warn('library save', e));
};
const itemFor = (meta) => {
  const cur = state.library[meta.id];
  const base = cur || newItem(meta);
  // refresh display fields from the latest meta
  return { ...base, name: meta.name || base.name, poster: meta.poster || base.poster, background: meta.background || base.background, logo: meta.logo || base.logo, posterShape: meta.posterShape || base.posterShape, state: { ...base.state } };
};

export const inLibrary = (id) => !!state.library[id] && !state.library[id].removed;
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
  const set_ = new Set(item.state.watched);
  videoIds.forEach((v) => (watched ? set_.add(v) : set_.delete(v)));
  item.state = { ...item.state, watched: [...set_] };
  return put(item);
}

export const dismissContinue = (id) => state.library[id] && put({ ...state.library[id], state: { ...state.library[id].state, timeOffset: 0, upNext: false } });

export const continueWatching = (library) => Object.values(library)
  .filter((i) => i.state && (i.state.timeOffset > 0 || i.state.upNext))
  .sort((a, b) => new Date(b.state.lastWatched || 0) - new Date(a.state.lastWatched || 0));

export const importLibrary = async (items) => set({ library: await req('POST', '/api/library', items) });
