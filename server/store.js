// Persistent state in one JSON file, shared by every device on the LAN.
// {
//   version, account: {email, authKey, syncedAt} | null, addons: [...],
//   profiles: [{id, name, avatar, color, kids, pinHash}],
//   data: { [profileId]: { library, settings, tv } },
//   iptv: { sources: [...] }, server: { encoder }
// }
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA } from './paths.js';
import { PROVIDERS, mask, modelOf } from './providers.js';

const FILE = path.join(DATA, 'state.json');
const DEFAULT_ADDONS = ['https://v3-cinemeta.strem.io/manifest.json', 'https://opensubtitles-v3.strem.io/manifest.json'];

export const DEFAULT_SETTINGS = {
  subtitlesLanguage: 'heb',
  subtitlesSecondary: 'eng',
  subtitlesSize: 100,
  subtitlesColor: '#ffffff',
  subtitlesBackground: 0,
  subtitlesOutline: true,
  audioLanguage: '',
  autoplayNext: true,
  startOnLive: false, // true = open on the last channel watched, like a TV box (Settings)
  seekStep: 10,
  upscale: '1080', // sharpen video below this many lines: 'off' | '1080' | '4k'
  autoSkipIntro: false, // skip intro and recap marks by themselves (server/skips.js), with Back for 5 s
  autoSkipCredits: false, // at the credits (or the last 20 s): "Next episode in 5 s", cancelled by a tap; preloaded 10 s ahead
  disabledAddons: [],
};
export const DEFAULT_TV = { groupOrder: [], channelOrder: {}, hiddenGroups: [], hidden: [], favorites: [], numbers: {}, recent: [] };

let state;

export const newId = () => crypto.randomBytes(6).toString('hex');
export const hashPin = (pin) => crypto.createHash('sha256').update('kolnoa:' + pin).digest('hex');

const profileData = (d = {}) => ({
  library: d.library || {},
  settings: { ...DEFAULT_SETTINGS, ...d.settings },
  tv: { ...DEFAULT_TV, ...d.tv },
});

export async function load() {
  try {
    state = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    state = { addons: [] };
    for (const transportUrl of DEFAULT_ADDONS) {
      try {
        const manifest = await (await fetch(transportUrl)).json();
        state.addons.push({ transportUrl, manifest, flags: { official: true, protected: transportUrl.includes('cinemeta') } });
      } catch (e) { console.warn('default addon failed', transportUrl, e.message); }
    }
  }
  if (!state.version) { // v1 → v2: single library/settings become the first profile
    const id = newId();
    const { encoder, ...settings } = state.settings || {};
    state = {
      version: 2, account: null, addons: state.addons || [],
      profiles: [{ id, name: 'Main', avatar: '🍿', color: '#8b5cf6', kids: false, pinHash: null }],
      data: { [id]: { library: state.library || {}, settings } },
      iptv: { sources: [] }, server: { encoder: encoder || 'auto' },
    };
  }
  if (state.version < 3) { // v2 → v3: startOnLive was on by default (and saved), so every install opened on Live TV; open on Home once, the toggle stays
    for (const d of Object.values(state.data)) if (d?.settings) d.settings.startOnLive = false;
    state.version = 3;
  }
  for (const p of state.profiles) state.data[p.id] = profileData(state.data[p.id]);
  // Translation API keys (shared by every profile): 1.4.1's single Gemini key becomes the first of the list.
  state.server.translate ||= { keys: [], free: false };
  if (state.server.geminiKey) {
    state.server.translate.keys.push({ id: newId(), key: state.server.geminiKey, provider: 'gemini', status: 'unchecked' });
    delete state.server.geminiKey;
  }
  save();
  return state;
}

export const get = () => state;
export const profile = (id) => state.profiles.find((p) => p.id === id);
export const data = (id) => {
  if (!profile(id)) throw Object.assign(new Error('unknown profile'), { status: 404 });
  return state.data[id];
};

export function createProfile({ name, avatar, color, kids, pin }) {
  const p = { id: newId(), name: String(name || 'Profile').slice(0, 30), avatar: avatar || '🙂', color: color || '#8f7cf0', kids: !!kids, pinHash: pin ? hashPin(pin) : null };
  state.profiles.push(p);
  state.data[p.id] = profileData();
  save();
  return p;
}

export function updateProfile(id, { name, avatar, color, kids, pin }) {
  const p = profile(id);
  if (!p) throw Object.assign(new Error('unknown profile'), { status: 404 });
  if (name != null) p.name = String(name).slice(0, 30);
  if (avatar != null) p.avatar = avatar;
  if (color != null) p.color = color;
  if (kids != null) p.kids = !!kids;
  if (pin !== undefined) p.pinHash = pin ? hashPin(pin) : null; // '' or null removes the PIN
  save();
  return p;
}

export function deleteProfile(id) {
  if (state.profiles.length <= 1) throw Object.assign(new Error('the last profile cannot be deleted'), { status: 400 });
  state.profiles = state.profiles.filter((p) => p.id !== id);
  delete state.data[id];
  save();
}

// What the client may see: no auth key, no PIN hashes, no IPTV passwords.
export const publicState = () => ({
  account: state.account && { email: state.account.email, syncedAt: state.account.syncedAt, error: state.account.error },
  addons: state.addons,
  profiles: state.profiles.map(({ pinHash, ...p }) => ({ ...p, hasPin: !!pinHash })),
  iptvSources: state.iptv.sources.map(({ password, ...s }) => ({ ...s, hasPassword: !!password })),
  server: serverPublic(),
});
// Translation API keys never leave the engine: clients see the provider, the model and the last 4 characters.
export const translatePublic = () => {
  const t = state.server.translate;
  return {
    free: !!t.free,
    quality: t.quality === 'best' ? 'best' : 'fast',
    keys: t.keys.map(({ key, ...k }) => ({ ...k, masked: mask(key), name: PROVIDERS[k.provider]?.name || k.provider, model: k.model || modelOf(k), models: PROVIDERS[k.provider]?.models || [] })),
  };
};
export const serverPublic = () => {
  const { translate, geminiKey, ...rest } = state.server;
  return { ...rest, translate: translatePublic(), hasGeminiKey: translateKeys().length > 0, noRealSubs: process.env.KOLNOA_NO_REAL_SUBS === '1' };
};
/** The keys translation tries, in order: confirmed ones first, then unconfirmed (network, quota); never an invalid one. */
export const translateKeys = () => {
  const t = state.server.translate;
  if (!t || t.free) return [];
  const ok = t.keys.filter((k) => !['invalid', 'model'].includes(k.status));
  const list = [...ok.filter((k) => k.status === 'valid'), ...ok.filter((k) => k.status !== 'valid')];
  // Quality Best: the provider's strongest model, the key's own (Fast) one when it is busy.
  return t.quality === 'best' ? list.map((k) => ({ ...k, model: PROVIDERS[k.provider]?.best || modelOf(k), fast: modelOf(k), best: true })) : list;
};

export function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(state));
  fs.renameSync(FILE + '.tmp', FILE);
}
