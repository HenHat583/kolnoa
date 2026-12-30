// Stremio account: login, and addon collection sync (account is the source of truth; local changes are written through).
import * as store from './store.js';

const API = 'https://api.strem.io/api/';

async function call(method, body) {
  const r = await fetch(API + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .catch((e) => { throw new Error(`Can't reach Stremio (${e.cause?.code || e.cause?.message || e.message})`); });
  const d = await r.json();
  if (d.error) throw Object.assign(new Error(d.error.message || String(d.error)), { status: 400 });
  return d.result;
}

const isLocal = (a) => a.flags?.builtin;

// Sign-in through stremio.com (no password here): create a link code, the user approves it in a browser
// (or by scanning the QR on a TV), and polling the code yields the session key.
const LINK = 'https://link.stremio.com/api/v2/';

export async function linkCreate() {
  const { result } = await (await fetch(LINK + 'create?type=Create')).json();
  if (!result?.code) throw Object.assign(new Error('Stremio sign-in is unavailable right now'), { status: 502 });
  return { code: result.code, link: result.link, qrcode: result.qrcode };
}

// null until the code is approved (Stremio answers "invalid or expired" while it waits).
export async function linkRead(code) {
  const { result } = await (await fetch(LINK + 'read?type=Read&code=' + encodeURIComponent(code))).json();
  if (!result?.authKey) return null;
  store.get().account = { email: null, authKey: result.authKey, syncedAt: null };
  await pull();
  return store.get().account;
}

export async function logout() {
  const s = store.get();
  if (s.account) await call('logout', { type: 'Logout', authKey: s.account.authKey }).catch(() => {});
  s.account = null;
  store.save();
}

export async function pull() {
  const s = store.get();
  if (!s.account) return;
  try {
    s.account.email ||= (await call('getUser', { type: 'GetUser', authKey: s.account.authKey }).catch(() => null))?.email || null;
    const { addons } = await call('addonCollectionGet', { type: 'AddonCollectionGet', authKey: s.account.authKey, update: true });
    s.addons = addons.map(({ transportUrl, manifest, flags }) => ({ transportUrl, manifest, flags: flags || {} }));
    s.account.syncedAt = new Date().toISOString();
    s.account.error = null;
  } catch (e) {
    s.account.error = e.message;
  }
  store.save();
}

export async function push() {
  const s = store.get();
  if (!s.account) return;
  try {
    await call('addonCollectionSet', { type: 'AddonCollectionSet', authKey: s.account.authKey, addons: s.addons.filter((a) => !isLocal(a)) });
    s.account.syncedAt = new Date().toISOString();
    s.account.error = null;
  } catch (e) {
    s.account.error = e.message;
  }
  store.save();
}

export const libraryGet = (authKey) => call('datastoreGet', { authKey, collection: 'libraryItem', ids: [], all: true });

setInterval(() => pull().catch(() => {}), 15 * 60 * 1000).unref();

// ---- library sync (Continue watching across devices): the account's library is shared with the Stremio apps and the
// other Kolnoa devices. Adult profiles (not kids) follow it while an account is signed in; signed out, all stays local.
export const syncs = (pid) => !!store.get().account && store.profile(pid) && !store.profile(pid).kids;

// Stremio item → Kolnoa item (times in seconds there, milliseconds in Stremio).
export const fromStremio = (i, local) => ({
  ...local, _id: i._id, type: i.type, name: i.name, poster: i.poster, posterShape: i.posterShape || 'poster', background: i.background,
  removed: !!i.removed, temp: !!i.temp, _ctime: i._ctime, _mtime: i._mtime,
  state: {
    ...local?.state,
    lastWatched: i.state?.lastWatched || null, timeOffset: (i.state?.timeOffset || 0) / 1000, duration: (i.state?.duration || 0) / 1000,
    video_id: i.state?.video_id || null, timesWatched: i.state?.timesWatched || 0,
    watched: [...new Set([...(local?.state?.watched || []), ...(i.state?.flaggedWatched && i.type === 'movie' ? [i._id] : [])])],
    upNext: local?.state?.upNext && local.state.video_id === i.state?.video_id && !i.state?.timeOffset || false,
    lastStream: local?.state?.lastStream || null,
  },
});

// Kolnoa item → Stremio item, on top of what the account has (its own fields, e.g. the watched-episodes bitfield, stay).
export const toStremio = (k, r = {}) => ({
  ...r, _id: k._id, type: k.type, name: k.name, poster: k.poster, posterShape: k.posterShape || 'poster', background: k.background,
  removed: !!k.removed, temp: !!k.temp, _ctime: r._ctime || k._ctime, _mtime: k._mtime,
  behaviorHints: r.behaviorHints || { defaultVideoId: null, featuredVideoId: null, hasScheduledVideos: false },
  state: {
    timeWatched: 0, overallTimeWatched: 0, noNotif: false, watched: '', season: 0, episode: 0, ...r.state,
    lastWatched: k.state?.lastWatched || r.state?.lastWatched || null, timeOffset: Math.round((k.state?.timeOffset || 0) * 1000),
    duration: Math.round((k.state?.duration || 0) * 1000), video_id: k.state?.video_id || null, timesWatched: k.state?.timesWatched || 0,
    flaggedWatched: k.type === 'movie' && k.state?.watched?.includes(k._id) ? 1 : r.state?.flaggedWatched || 0,
  },
});

const syncable = (id) => /^(tt|kitsu:|tmdb:)/.test(id);
const pending = new Map(); // id → item, sent a few seconds after the last change (progress is saved every 10 s)
let flushTimer = null;
export function libraryPush(item) {
  if (!store.get().account || !syncable(item._id)) return;
  pending.set(item._id, item);
  flushTimer ??= setTimeout(flush, 4000);
}
async function flush() {
  flushTimer = null;
  const items = [...pending.values()];
  pending.clear();
  const authKey = store.get().account?.authKey;
  if (!authKey || !items.length) return;
  try {
    const remote = await call('datastoreGet', { authKey, collection: 'libraryItem', ids: items.map((i) => i._id), all: false });
    const byId = new Map((remote || []).map((r) => [r._id, r]));
    await call('datastorePut', { authKey, collection: 'libraryItem', changes: items.map((k) => toStremio(k, byId.get(k._id))) });
  } catch (e) { console.warn('library push:', e.message); }
}

const pulls = new WeakMap(); // library → {at, p}
/** The account's newer items into the profile's library. At most every 20 s (on every opening of the app's state). */
export function libraryPull(lib) {
  if (!store.get().account) return Promise.resolve(0);
  const last = pulls.get(lib);
  if (last && Date.now() - last.at < 20000) return last.p;
  const cur = { at: Date.now(), p: null };
  pulls.set(lib, cur);
  return (cur.p = (async () => {
    const remote = await call('datastoreGet', { authKey: store.get().account.authKey, collection: 'libraryItem', ids: [], all: true });
    let n = 0;
    for (const r of remote || []) {
      const l = lib[r._id];
      if (!syncable(r._id) || (l && new Date(l._mtime) >= new Date(r._mtime)) || (!l && r.removed && !r.state?.timeOffset)) continue;
      lib[r._id] = fromStremio(r, l);
      n++;
    }
    if (n) store.save();
    return n;
  })().catch((e) => { console.warn('library pull:', e.message); return 0; }));
}
