// Stremio addon protocol client: manifest / catalog / meta / stream / subtitles over HTTP.
import { isLimitReply, nextUtcMidnight, isLocalUrl, inRounds } from '../../../server/subtitle-quota.js';
export { isLimitReply, nextUtcMidnight };

export const baseOf = (transportUrl) => transportUrl.replace(/\/manifest\.json$/, '');

export const normalizeUrl = (url) => url.trim().replace(/^stremio:\/\//i, 'https://');

const resourceEntry = (manifest, name) =>
  (manifest.resources || []).map((r) => (typeof r === 'string' ? { name: r } : r)).find((r) => r.name === name);

export function supports(addon, resource, type, id) {
  const m = addon.manifest;
  const r = resourceEntry(m, resource);
  if (!r) return false;
  const types = r.types || m.types || [];
  const prefixes = r.idPrefixes || m.idPrefixes;
  return types.includes(type) && (!id || !prefixes || prefixes.some((p) => id.startsWith(p)));
}

export const extrasOf = (catalog) => {
  const list = (catalog.extra || []).map((e) => ({ ...e }));
  for (const name of catalog.extraSupported || []) if (!list.some((e) => e.name === name)) list.push({ name });
  for (const name of catalog.extraRequired || []) {
    const e = list.find((x) => x.name === name);
    e ? (e.isRequired = true) : list.push({ name, isRequired: true });
  }
  return list;
};

export const requiredExtras = (catalog) => extrasOf(catalog).filter((e) => e.isRequired).map((e) => e.name);

export const catalogsOf = (addons) =>
  addons.flatMap((addon) => (addon.manifest.catalogs || []).map((catalog) => ({ addon, catalog })));

const extraString = (extra) => Object.entries(extra || {})
  .filter(([, v]) => v != null && v !== '')
  .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

const TTL = 10 * 60 * 1000;
const cache = new Map();

// Subtitle addons often sit on small free API quotas (Wyzie: 1,000 a day). One answer per addon and title, kept for hours:
// the next source, a retry, a seek or the card growing into the player never asks again. An addon that says its limit
// is reached is left alone until the next 00:00 UTC (when such quotas reset), also across restarts.
const SUB_TTL = 6 * 3600e3;
// Subtitle answers also on disk (localStorage): the last 50, for 24 h, so an app restart never asks again.
// Set by store.js from the engine (started with KOLNOA_NO_REAL_SUBS=1 for automated tests).
export const subsGuard = { off: false };
// A failed answer (host down, HTTP error) is kept too, for 2 h: a restart doesn't ask a dead addon again at once.
const LISTS = 'kolnoa:sub-lists', LISTS_KEEP = 50, LISTS_TTL = 864e5, FAILED_TTL = 2 * 3600e3;
const readLists = () => { try { return JSON.parse(localStorage.getItem(LISTS)) || {}; } catch { return {}; } };
function keepList(key, data, failed) {
  const all = readLists();
  all[key] = failed ? { at: Date.now(), failed: true } : { at: Date.now(), data };
  for (const k of Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(LISTS_KEEP)) delete all[k];
  try { localStorage.setItem(LISTS, JSON.stringify(all)); } catch {}
}
const LIMITED = 'kolnoa:subs-limited';
// Configuration paths can contain credentials. Persist only a short identifier and the reset time.
const quotaId = (base) => {
  let id = 0;
  for (let i = 0; i < base.length; i++) id = (31 * id + base.charCodeAt(i)) | 0;
  return String(id);
};
const limited = {};
try { Object.assign(limited, JSON.parse(localStorage.getItem(LIMITED))); } catch {}

export async function fetchResource(addon, resource, type, id, extra) {
  const ex = extraString(extra);
  const base = baseOf(addon.transportUrl);
  const path = `${base}/${resource}/${encodeURIComponent(type)}/${encodeURIComponent(id).replace(/%3A/gi, ':')}`;
  const url = `${path}${ex ? '/' + ex : ''}.json`;
  const subs = resource === 'subtitles';
  const key = subs ? path : url; // subtitles: per title, whatever file (hash / filename) asked first
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.p;
  const quota = subs && quotaId(base);
  const limitError = () => new Error(`${addon.manifest.name}: daily limit reached, paused until 00:00 UTC`);
  if (subs && limited[quota] > Date.now()) throw limitError();
  if (subs) {
    const kept = readLists()[key];
    if (kept?.failed && Date.now() - kept.at < FAILED_TTL) throw new Error(`${addon.manifest.name}: failed recently, asked again later`);
    if (kept && !kept.failed && Date.now() - kept.at < LISTS_TTL) { cache.set(key, { p: Promise.resolve(kept.data), until: Date.now() + SUB_TTL }); return kept.data; }
    if (!isLocalUrl(url)) {
      // Automated tests (engine started with KOLNOA_NO_REAL_SUBS=1) never touch the real quotas.
      if (subsGuard.off) throw new Error(`${addon.manifest.name}: real subtitle addons are off (tests)`);
      console.info('subtitle request list', addon.manifest.name); // one line per real request, for auditing quotas
    }
  }
  const p = fetch(url).then(async (r) => {
    if (subs) {
      const text = await r.text().catch(() => '');
      let data;
      try { data = JSON.parse(text); } catch {}
      const error = data ? JSON.stringify([data.error, data.message, data.status]) : text;
      if (isLimitReply(r.status, error)) {
        limited[quota] = nextUtcMidnight();
        try { localStorage.setItem(LIMITED, JSON.stringify(limited)); } catch {}
        throw limitError();
      }
      if (r.ok && data) { keepList(key, data); return data; }
      if (r.ok) throw new Error('Invalid subtitle response');
    }
    if (!r.ok) throw new Error(`${addon.manifest.name}: HTTP ${r.status}`);
    return r.json();
  });
  const entry = { p, until: Date.now() + (subs ? SUB_TTL : TTL) };
  cache.set(key, entry);
  p.catch(() => {
    if (cache.get(key) !== entry) return;
    if (subs && !(limited[quota] > Date.now())) { entry.until = Date.now() + TTL; keepList(key, null, true); }
    else cache.delete(key); // use the addon reset time, even just before midnight
  });
  return p;
}

export async function fetchManifest(url) {
  const r = await fetch(normalizeUrl(url));
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const manifest = await r.json();
  if (!manifest.id || !manifest.resources) throw new Error('Not a valid addon manifest');
  return manifest;
}

// First addon that can describe this item wins (installation order = priority, like Stremio).
const META_KEY = (type, id) => `meta:${type}:${id}`;
export async function getMeta(addons, type, id, { cacheHours = 0 } = {}) {
  if (cacheHours) {
    try {
      const c = JSON.parse(localStorage.getItem(META_KEY(type, id)));
      if (c && Date.now() - c.at < cacheHours * 3600e3) return c.meta;
    } catch {}
  }
  let lastErr = new Error('No addon provides details for this item');
  for (const addon of addons.filter((a) => supports(a, 'meta', type, id))) {
    try {
      const { meta } = await fetchResource(addon, 'meta', type, id);
      if (meta) {
        if (cacheHours) try { localStorage.setItem(META_KEY(type, id), JSON.stringify({ at: Date.now(), meta })); } catch {}
        return meta;
      }
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

// Calls every addon for `resource`, reporting each result as it arrives.
export function fetchAll(addons, resource, type, id, extra, onResult) {
  const list = addons.filter((a) => supports(a, resource, type, id));
  if (resource === 'subtitles') return inRounds(list, (addon) => fetchResource(addon, resource, type, id, extra)
    .then((res) => { onResult({ addon, res }); return res; }, (error) => { onResult({ addon, error }); return null; }));
  return Promise.all(list.map((addon) =>
    fetchResource(addon, resource, type, id, extra)
      .then((res) => onResult({ addon, res }))
      .catch((error) => onResult({ addon, error }))));
}

export const COLLECTIONS = {
  official: 'https://api.strem.io/addonsofficialcollection.json',
  community: 'https://api.strem.io/addonscollection.json',
};
