// Stremio account: login, and addon collection sync (account is the source of truth; local changes are written through).
import * as store from './store.js';

const API = 'https://api.strem.io/api/';

async function call(method, body) {
  const r = await fetch(API + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json();
  if (d.error) throw Object.assign(new Error(d.error.message || String(d.error)), { status: 400 });
  return d.result;
}

const isLocal = (a) => a.flags?.builtin;

export async function login(email, password) {
  const { authKey, user } = await call('login', { type: 'Login', email, password, facebook: false });
  store.get().account = { email: user?.email || email, authKey, syncedAt: null };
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
