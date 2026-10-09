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
