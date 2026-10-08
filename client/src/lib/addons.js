// Stremio addon protocol client: manifest / catalog / meta / stream / subtitles over HTTP.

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

export async function fetchResource(addon, resource, type, id, extra) {
  const ex = extraString(extra);
  const url = `${baseOf(addon.transportUrl)}/${resource}/${encodeURIComponent(type)}/${encodeURIComponent(id).replace(/%3A/gi, ':')}${ex ? '/' + ex : ''}.json`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL) return hit.p;
  const p = fetch(url).then((r) => {
    if (!r.ok) throw new Error(`${addon.manifest.name}: HTTP ${r.status}`);
    return r.json();
  });
  cache.set(url, { p, at: Date.now() });
  p.catch(() => cache.delete(url));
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
  return Promise.all(list.map((addon) =>
    fetchResource(addon, resource, type, id, extra)
      .then((res) => onResult({ addon, res }))
      .catch((error) => onResult({ addon, error }))));
}

export const COLLECTIONS = {
  official: 'https://api.strem.io/addonsofficialcollection.json',
  community: 'https://api.strem.io/addonscollection.json',
};
