// IPTV sources (M3U URL / uploaded M3U / Xtream Codes) → channels, movies, series, EPG;
// plus a built-in Stremio-protocol addon so IPTV movies/series show up in Board, Discover and Search.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as store from './store.js';
import * as epg from './epg.js';
import * as pics from './guidepics.js';
import { DATA, rmQuiet } from './paths.js';

const DIR = path.join(DATA, 'iptv');
export const DEFAULT_UA = 'VLC/3.0.20 LibVLC/3.0.20';
const STALE_MS = 24 * 3600e3;
const content = new Map(); // sourceId -> { channels, movies, series, epgUrl, updatedAt }
const removed = new Set(); // ids deleted this run: a refresh still downloading one must not bring its files back

const h10 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);
const uaOf = (src) => src.userAgent || DEFAULT_UA;

// ---------- M3U
const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1].toLowerCase(), m[2]]));

export function parseM3U(text) {
  let header = {}, cur = null;
  const entries = [];
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) header = attrs(line);
    else if (line.startsWith('#EXTINF')) {
      const q = line.lastIndexOf('"');
      const comma = line.indexOf(',', q < 0 ? 0 : q);
      cur = { ...attrs(line.slice(0, comma < 0 ? undefined : comma)), name: comma < 0 ? '' : line.slice(comma + 1).trim() };
    } else if (line.startsWith('#EXTVLCOPT:')) {
      const [k, ...v] = line.slice(11).split('=');
      if (cur && k === 'http-user-agent') cur.ua = v.join('=');
      if (cur && k === 'http-referrer') cur.referer = v.join('=');
    } else if (line.startsWith('#EXTGRP:')) {
      if (cur && !cur['group-title']) cur['group-title'] = line.slice(8).trim();
    } else if (!line.startsWith('#')) {
      entries.push({ ...(cur || { name: line }), url: line });
      cur = null;
    }
  }
  return { header, entries };
}

const EP = /^(.*?)[\s._-]*S(\d{1,2})[\s._-]*E(\d{1,3})/i;
const kindOf = (e) => (/\/series\//.test(e.url) || (EP.test(e.name) && /\.(mp4|mkv|avi)(\?|$)/i.test(e.url)) ? 'series'
  : /\/movie\//.test(e.url) || /\.(mp4|mkv|avi|mov|m4v|wmv)(\?|$)/i.test(e.url) ? 'movie' : 'live');

function fromM3U(src, text) {
  const { header, entries } = parseM3U(text);
  const out = { channels: [], movies: [], series: [], epgUrl: (header['url-tvg'] || header['x-tvg-url'] || '').split(',')[0].trim(), maxConn: +header['max-conn'] || null };
  const seen = new Set(), shows = new Map();
  for (const e of entries) {
    const group = e['group-title'] || 'Uncategorized';
    const kind = kindOf(e);
    let key = h10(`${e['tvg-id'] || ''}|${e.name}|${group}|${kind}`);
    while (seen.has(key)) key = h10(key + e.url);
    seen.add(key);
    if (kind === 'live') {
      // Catch-up (M3U conventions): catchup[-type] = shift | append | default | flussonic | xc, catchup-source = template, catchup-days / tvg-rec = days.
      const type = (e.catchup || e['catchup-type'] || header.catchup || header['catchup-type'] || '').toLowerCase();
      const source = e['catchup-source'] || header['catchup-source'] || '';
      const days = +(e['catchup-days'] || e['tvg-rec'] || header['catchup-days'] || 0);
      out.channels.push({ id: `${src.id}:${key}`, name: e['tvg-name'] && !e.name ? e['tvg-name'] : e.name, logo: e['tvg-logo'] || '', group,
        num: +e['tvg-chno'] || 0, epgId: e['tvg-id'] || '', url: e.url, ua: e.ua || e['http-user-agent'], referer: e.referer || e['http-referrer'],
        archive: type || source ? days || 1 : 0, catchup: type || source ? { type: type || 'default', source } : null });
    } else if (kind === 'movie') {
      out.movies.push({ key, name: e.name, poster: e['tvg-logo'] || '', group, url: e.url });
    } else {
      const m = e.name.match(EP);
      const show = (m ? m[1] : e.name).trim();
      if (!shows.has(show)) shows.set(show, { key: h10(show + group), name: show, poster: e['tvg-logo'] || '', group, episodes: [] });
      shows.get(show).episodes.push({ key, season: m ? +m[2] : 1, episode: m ? +m[3] : shows.get(show).episodes.length + 1, title: e.name, url: e.url });
    }
  }
  out.series = [...shows.values()];
  out.channels = pics.bobChannels(out.channels);
  return out;
}

// ---------- Xtream Codes
const xtBase = (src) => (/^https?:\/\//i.test(src.server) ? src.server : 'http://' + src.server).replace(/\/+$/, '');
const enc = encodeURIComponent;
async function xt(src, action, extra = '') {
  const r = await fetch(`${xtBase(src)}/player_api.php?username=${enc(src.username)}&password=${enc(src.password)}${action ? '&action=' + action : ''}${extra}`, { headers: { 'User-Agent': uaOf(src) } });
  if (!r.ok) throw new Error(`Xtream HTTP ${r.status}`);
  return r.json();
}
const xtUrl = (src, kind, id, ext) => `${xtBase(src)}/${kind}/${enc(src.username)}/${enc(src.password)}/${id}.${ext}`;

async function fromXtream(src) {
  const auth = await xt(src, '');
  if (!auth?.user_info || auth.user_info.auth === 0) throw new Error('Xtream login failed (check server, username and password)');
  const cats = async (a) => Object.fromEntries((await xt(src, a).catch(() => [])).map((c) => [c.category_id, c.category_name]));
  const [lc, vc, sc] = await Promise.all([cats('get_live_categories'), cats('get_vod_categories'), cats('get_series_categories')]);
  const [live, vod, series] = await Promise.all(['get_live_streams', 'get_vod_streams', 'get_series'].map((a) => xt(src, a).catch(() => [])));
  return {
    epgUrl: `${xtBase(src)}/xmltv.php?username=${enc(src.username)}&password=${enc(src.password)}`,
    expires: auth.user_info.exp_date ? +auth.user_info.exp_date * 1000 : null,
    channels: (live || []).map((c) => ({
      id: `${src.id}:${c.stream_id}`, sid: c.stream_id, name: c.name, logo: c.stream_icon || '', group: lc[c.category_id] || 'Uncategorized',
      num: +c.num || 0, epgId: c.epg_channel_id || '', url: xtUrl(src, 'live', c.stream_id, 'ts'), archive: c.tv_archive ? +c.tv_archive_duration || 1 : 0,
    })),
    movies: (vod || []).map((v) => ({
      key: `${v.stream_id}`, sid: v.stream_id, name: v.name, poster: v.stream_icon || '', group: vc[v.category_id] || 'Uncategorized',
      rating: v.rating, added: +v.added || 0, url: xtUrl(src, 'movie', v.stream_id, v.container_extension || 'mp4'),
    })),
    series: (series || []).map((s) => ({
      key: `${s.series_id}`, sid: s.series_id, name: s.name, poster: s.cover || '', group: sc[s.category_id] || 'Uncategorized',
      description: s.plot, genre: s.genre, rating: s.rating, released: s.releaseDate, added: +s.last_modified || 0,
    })),
  };
}

// ---------- sources
const cacheFile = (id) => path.join(DIR, `${id}.json`);
const sources = () => store.get().iptv.sources;
const sourceById = (id) => sources().find((s) => s.id === id);

export async function refresh(src) {
  let c;
  if (src.type === 'xtream') c = await fromXtream(src);
  else {
    const text = src.type === 'file' ? fs.readFileSync(path.join(DIR, `${src.id}.m3u`), 'utf8')
      : await (await fetch(src.url, { headers: { 'User-Agent': uaOf(src) } }).then((r) => (r.ok ? r : Promise.reject(new Error(`Playlist HTTP ${r.status}`))))).text();
    c = fromM3U(src, text);
  }
  if (removed.has(src.id)) throw Object.assign(new Error('this playlist was removed'), { status: 404 });
  c.updatedAt = Date.now();
  content.set(src.id, c);
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(cacheFile(src.id), JSON.stringify(c));
  Object.assign(src, { updatedAt: c.updatedAt, counts: { channels: c.channels.length, movies: c.movies.length, series: c.series.length }, error: null, expires: c.expires || null, maxConn: c.maxConn || null });
  store.save();
  return c;
}

export async function addSource(input, fileText) {
  const src = {
    id: store.newId(), type: input.type, name: String(input.name || (input.type === 'xtream' ? input.server : 'Playlist')).slice(0, 40),
    url: input.url || '', server: input.server || '', username: input.username || '', password: input.password || '',
    epgUrl: input.epgUrl || '', userAgent: input.userAgent || '', enabled: true,
  };
  if (src.type === 'file') { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(path.join(DIR, `${src.id}.m3u`), fileText || ''); }
  await refresh(src).catch((e) => { throw Object.assign(e, { status: e.status || 400 }); }); // validates before saving
  sources().push(src);
  store.save();
  reloadEpg();
  return src;
}

export function updateSource(id, patch) {
  const src = sourceById(id);
  if (!src) throw Object.assign(new Error('unknown source'), { status: 404 });
  for (const k of ['name', 'epgUrl', 'userAgent', 'enabled', 'url', 'server', 'username']) if (patch[k] !== undefined) src[k] = patch[k];
  if (patch.password) src.password = patch.password;
  store.save();
  reloadEpg();
  return src;
}

export function removeSource(id) {
  removed.add(id);
  store.get().iptv.sources = sources().filter((s) => s.id !== id);
  content.delete(id);
  pruneChannelData();
  // A file that can't be deleted (locked by an antivirus, …) must not stop the removal from being saved: the playlist would return on restart.
  for (const f of [cacheFile(id), path.join(DIR, `${id}.m3u`)]) rmQuiet(f);
  store.save();
  reloadEpg();
}

// Channel ids are "<sourceId>:<key>". Drops what profiles saved (favourites, numbers, order, …) for channels of playlists that are gone.
function pruneChannelData() {
  const ids = new Set(sources().map((s) => s.id));
  const has = (ch) => ids.has(String(ch).split(':')[0]);
  const keys = (o = {}) => Object.fromEntries(Object.entries(o).filter(([ch]) => has(ch)));
  for (const { tv } of Object.values(store.get().data)) {
    for (const k of ['favorites', 'recent', 'hidden']) tv[k] = (tv[k] || []).filter(has);
    tv.numbers = keys(tv.numbers);
    tv.channelOrder = Object.fromEntries(Object.entries(tv.channelOrder || {}).map(([g, l]) => [g, l.filter(has)]).filter(([, l]) => l.length));
  }
  store.get().iptv.epgMap = keys(store.get().iptv.epgMap);
}

// tvg-id "Kan11.il@SD" (iptv-org) → "il": the most common country of a playlist's channels, as an epgshare01 guide.
// ponytail: one guide per playlist, its main country; channels from other countries stay without one.
export const FALLBACK_GUIDE = (cc) => `https://epgshare01.online/epgshare01/epg_ripper_${cc.toUpperCase()}1.xml.gz`;
export function fallbackGuides(srcs) {
  const out = new Set();
  for (const s of srcs) {
    const n = {};
    for (const c of content.get(s.id)?.channels || []) { const cc = /\.([a-z]{2})(?:@|$)/i.exec(c.epgId || '')?.[1]?.toLowerCase(); if (cc) n[cc] = (n[cc] || 0) + 1; }
    const top = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
    if (top) out.add(FALLBACK_GUIDE(top[0]));
  }
  return [...out];
}

let epgBusy = false, epgRun = 0, refreshingAtStartup = false;
export async function reloadEpg() {
  const run = ++epgRun;
  epgBusy = true;
  try {
    const list = sources().filter((s) => s.enabled && (s.epgUrl || content.get(s.id)?.epgUrl))
      .map((s) => [s.epgUrl || content.get(s.id).epgUrl, { 'User-Agent': uaOf(s) }]);
    const chans = enabled().flatMap((s) => content.get(s.id).channels);
    // A playlist without a guide of its own (iptv-org's lists have none) gets the public guide of its channels' country.
    for (const u of fallbackGuides(enabled().filter((s) => !s.epgUrl && !content.get(s.id)?.epgUrl))) if (!list.some(([x]) => x === u)) list.push([u, { 'User-Agent': DEFAULT_UA }]);
    const keep = { ids: new Set([...chans.map((c) => c.epgId).filter(Boolean), ...Object.values(store.get().iptv.epgMap || {})]), names: new Set(chans.flatMap((c) => epg.keysOf(c.name))) };
    await epg.loadAll(list, (url, e) => console.warn('EPG', e.message), keep, () => run === epgRun); // a slower, older reload must not bring a removed guide back
  } finally { if (run === epgRun) epgBusy = false; }
}
export const epgLoading = () => refreshingAtStartup || epgBusy;
export const epgStatus = () => ({ loading: epgLoading(), ...epg.stats() });

export async function init() {
  pruneChannelData(); // left over by versions that didn't clean up
  for (const src of sources()) {
    try { content.set(src.id, JSON.parse(fs.readFileSync(cacheFile(src.id), 'utf8'))); } catch {}
  }
  // Refresh stale sources in the background, then (re)load guides.
  (async () => {
    refreshingAtStartup = true;
    for (const src of sources().filter((s) => s.enabled && (!content.has(s.id) || Date.now() - (s.updatedAt || 0) > STALE_MS))) {
      try { await refresh(src); } catch (e) { src.error = e.message; store.save(); }
    }
    refreshingAtStartup = false;
    await reloadEpg();
  })();
  setInterval(() => { for (const s of sources()) if (Date.now() - (s.updatedAt || 0) > STALE_MS) refresh(s).catch(() => {}); reloadEpg(); }, 12 * 3600e3).unref();
}

const enabled = () => sources().filter((s) => s.enabled && content.has(s.id));
const all = (kind) => enabled().flatMap((s) => content.get(s.id)[kind].map((x) => ({ ...x, source: s.id })));

export const channels = () => {
  const map = store.get().iptv.epgMap || {};
  return all('channels').map(({ url, ua, referer, catchup, ...c }) => ({ ...c, epgId: map[c.id] || c.epgId, epgMapped: !!map[c.id] })); // stream URLs stay server-side
};
export const epgChannels = () => epg.channelList();
export function setEpgMap(patch) {
  const s = store.get();
  s.iptv.epgMap = { ...s.iptv.epgMap };
  for (const [ch, id] of Object.entries(patch)) id ? (s.iptv.epgMap[ch] = id) : delete s.iptv.epgMap[ch];
  store.save();
  reloadEpg(); // a manually matched guide channel may not have been kept
}
export function channelById(id) {
  const src = sourceById(id.split(':')[0]);
  const ch = src && content.get(src.id)?.channels.find((c) => c.id === id);
  const mapped = store.get().iptv.epgMap?.[id];
  return ch && { ...ch, epgId: mapped || ch.epgId, ua: ch.ua || uaOf(src), headers: ch.referer ? { Referer: ch.referer } : null, src };
}

// Programmes by channel id; `p` = a programme's picture (FreeTV, Israeli channels), `_lines` = what a channel without a guide shows.
export function guide(ids, from, to) {
  const out = {}, lines = {}, free = [];
  for (const id of ids) {
    const ch = channelById(id);
    if (!ch) continue;
    const row = pics.rowOf(ch, epg.resolveId(ch.epgId, ch.name));
    if (row?.[2]) free.push(row[2]);
    let list = epg.forChannel(ch.epgId, ch.name, from, to);
    // (a few channels are only in FreeTV's own guide)
    if (!list.length && row?.[2]) list = pics.held(row[2]).filter((p) => p.e > from && p.s < to);
    out[id] = row?.[2] ? pics.withPictures(list, row[2]) : list;
    if (!list.length && pics.lineOf(row)) lines[id] = pics.lineOf(row);
  }
  pics.fetchPictures(free);
  if (Object.keys(lines).length) out._lines = lines;
  return out;
}

const pad = (n) => String(n).padStart(2, '0');
// Fill catch-up template placeholders: {utc} {start} {utcend} {end} {lutc} {now} {timestamp} {duration} {offset} {Y} {m} {d} {H} {M} {S} (also ${...}).
export function fillCatchup(tpl, startMs, endMs, now = Date.now()) {
  const d = new Date(startMs), sec = (ms) => Math.floor(ms / 1000);
  const v = {
    utc: sec(startMs), start: sec(startMs), utcend: sec(endMs), end: sec(endMs), lutc: sec(now), now: sec(now), timestamp: sec(now),
    duration: sec(endMs - startMs), offset: sec(now - startMs),
    Y: d.getUTCFullYear(), m: pad(d.getUTCMonth() + 1), d: pad(d.getUTCDate()), H: pad(d.getUTCHours()), M: pad(d.getUTCMinutes()), S: pad(d.getUTCSeconds()),
  };
  return tpl.replace(/\$?\{(\w+)(?::[^}]*)?\}/g, (m, k) => (k in v ? String(v[k]) : m));
}

// Catch-up URL for a past programme. Xtream: /timeshift/{user}/{pass}/{minutes}/{YYYY-MM-DD:HH-MM}/{stream}.ts; M3U: per catchup type.
export function catchupUrl(id, { start, end, wall }) {
  const ch = channelById(id);
  const fail = (msg) => { throw Object.assign(new Error(msg), { status: 400 }); };
  if (!ch?.archive) fail('catch-up not available for this channel');
  if (!(start > 0 && end > start)) fail('bad programme time');
  const minutes = Math.max(1, Math.round((end - start) / 60000));
  if (ch.src.type === 'xtream') {
    if (!/^\d{4}-\d\d-\d\d:\d\d-\d\d$/.test(wall || '')) fail('bad start');
    return { url: `${xtBase(ch.src)}/timeshift/${enc(ch.src.username)}/${enc(ch.src.password)}/${minutes}/${wall}/${ch.sid}.ts`, ua: ch.ua };
  }
  const { type, source } = ch.catchup;
  const join = (u, q) => u + (u.includes('?') ? '&' : '?') + q;
  let url;
  if (type === 'shift' || (type === 'append' && !source)) url = join(ch.url, fillCatchup('utc={utc}&lutc={lutc}', start, end));
  else if (type === 'append') url = ch.url + fillCatchup(source, start, end);
  else if (type === 'flussonic' || type === 'flussonic-hls' || type === 'fs') {
    const dur = Math.round((end - start) / 1000), st = Math.floor(start / 1000);
    url = /\.m3u8(\?|$)/.test(ch.url) ? ch.url.replace(/\/[^/]*\.m3u8/, `/index-${st}-${dur}.m3u8`) : ch.url.replace(/\/[^/]*$/, `/timeshift_abs-${st}.ts`);
  } else if (type === 'xc') {
    const m = ch.url.match(/^(https?:\/\/[^/]+)\/(?:live\/)?([^/]+)\/([^/]+)\/(\d+)/);
    if (!m || !/^\d{4}-\d\d-\d\d:\d\d-\d\d$/.test(wall || '')) fail('unrecognised Xtream-style stream URL');
    url = `${m[1]}/timeshift/${m[2]}/${m[3]}/${minutes}/${wall}/${m[4]}.ts`;
  } else if (source) url = fillCatchup(source, start, end);
  else fail(`unsupported catch-up type "${type}"`);
  return { url, ua: ch.ua, headers: ch.headers };
}

// ---------- built-in Stremio addon
const genres = (list) => [...new Set(list.map((x) => x.group))].sort();
export function manifest() {
  const movies = all('movies'), series = all('series');
  const extra = (list) => [{ name: 'genre', options: genres(list) }, { name: 'search' }, { name: 'skip' }];
  return {
    id: 'kolnoa.iptv', version: '1.0.0', name: 'IPTV', description: 'Movies, series and channels from your IPTV playlists',
    resources: ['catalog', 'meta', 'stream'], types: ['movie', 'series', 'tv'], idPrefixes: ['iptv:'],
    catalogs: [
      ...(movies.length ? [{ type: 'movie', id: 'iptv-movies', name: 'IPTV Movies', extra: extra(movies) }] : []),
      ...(series.length ? [{ type: 'series', id: 'iptv-series', name: 'IPTV Series', extra: extra(series) }] : []),
      ...(enabled().some((s) => content.get(s.id).channels.length) ? [{ type: 'tv', id: 'iptv-channels', name: 'IPTV Channels', extra: [{ name: 'search', isRequired: true }] }] : []),
    ],
    behaviorHints: {},
  };
}

const toMeta = (type, x) => ({ id: `iptv:${type === 'movie' ? 'm' : 's'}:${x.source}:${x.key}`, type, name: x.name, poster: x.poster, genres: [x.group], imdbRating: x.rating || undefined, description: x.description });
const parseExtra = (s) => Object.fromEntries(new URLSearchParams(s || ''));

async function xtInfo(src, action, idKey, id) {
  return xt(src, action, `&${idKey}=${enc(id)}`);
}

export async function addon(resource, type, id, extraStr) {
  const extra = parseExtra(extraStr);
  if (resource === 'catalog') {
    const q = (extra.search || '').toLowerCase();
    if (type === 'tv') {
      return { metas: channels().filter((c) => c.name.toLowerCase().includes(q)).slice(0, 100)
        .map((c) => ({ id: `iptv:c:${c.id}`, type: 'tv', name: c.name, poster: c.logo, posterShape: 'square', genres: [c.group] })) };
    }
    const list = all(type === 'movie' ? 'movies' : 'series')
      .filter((x) => (!extra.genre || x.group === extra.genre) && (!q || x.name.toLowerCase().includes(q)))
      .sort((a, b) => (b.added || 0) - (a.added || 0));
    const skip = +extra.skip || 0;
    return { metas: list.slice(skip, skip + 100).map((x) => toMeta(type, x)) };
  }

  const [, kind, srcId, ...rest] = id.split(':');
  const key = rest.join(':');
  const src = sourceById(srcId);
  const c = src && content.get(srcId);

  if (resource === 'meta') {
    if (kind === 'c') {
      const ch = channelById(`${srcId}:${key}`);
      return { meta: ch && { id, type: 'tv', name: ch.name, poster: ch.logo, posterShape: 'square', logo: ch.logo, genres: [ch.group] } };
    }
    if (kind === 'm') {
      const m = c?.movies.find((x) => x.key === key);
      if (!m) return { meta: null };
      const meta = toMeta('movie', { ...m, source: srcId });
      if (src.type === 'xtream') {
        const { info = {} } = await xtInfo(src, 'get_vod_info', 'vod_id', m.sid).catch(() => ({}));
        Object.assign(meta, {
          description: info.plot || info.description, background: info.backdrop_path?.[0], runtime: info.duration,
          releaseInfo: (info.releasedate || '').slice(0, 4), cast: info.cast ? info.cast.split(/,\s*/) : undefined,
          director: info.director ? [info.director] : undefined, genres: info.genre ? info.genre.split(/,\s*/) : meta.genres,
          trailers: info.youtube_trailer ? [{ source: info.youtube_trailer, type: 'Trailer' }] : undefined,
          imdbRating: info.rating || meta.imdbRating,
        });
      }
      return { meta };
    }
    if (kind === 's') {
      const s = c?.series.find((x) => x.key === key);
      if (!s) return { meta: null };
      const meta = { ...toMeta('series', { ...s, source: srcId }), releaseInfo: (s.released || '').slice(0, 4), videos: [] };
      if (src.type === 'xtream') {
        const info = await xtInfo(src, 'get_series_info', 'series_id', s.sid).catch(() => ({}));
        meta.background = info.info?.backdrop_path?.[0];
        meta.description ||= info.info?.plot;
        meta.cast = info.info?.cast ? info.info.cast.split(/,\s*/) : undefined;
        for (const eps of Object.values(info.episodes || {})) for (const e of eps) {
          meta.videos.push({ id: `iptv:e:${srcId}:${e.id}.${e.container_extension || 'mp4'}`, season: +e.season, episode: +e.episode_num, title: e.title,
            thumbnail: e.info?.movie_image, overview: e.info?.plot, released: e.info?.releasedate || e.info?.air_date || undefined });
        }
      } else {
        for (const e of s.episodes) meta.videos.push({ id: `iptv:e:${srcId}:${e.key}`, season: e.season, episode: e.episode, title: e.title });
      }
      return { meta };
    }
    return { meta: null };
  }

  if (resource === 'stream') {
    const hdr = { proxyHeaders: { request: { 'User-Agent': uaOf(src || {}) } }, notWebReady: true };
    if (kind === 'c') {
      const ch = channelById(`${srcId}:${key}`);
      return { streams: ch ? [{ url: ch.url, name: 'IPTV', title: `Live · ${ch.name}`, behaviorHints: { ...hdr, proxyHeaders: { request: { 'User-Agent': ch.ua } } } }] : [] };
    }
    if (kind === 'm') {
      const m = c?.movies.find((x) => x.key === key);
      return { streams: m ? [{ url: m.url, name: 'IPTV', title: src.name, behaviorHints: hdr }] : [] };
    }
    if (kind === 'e') {
      if (src?.type === 'xtream') {
        const [epId, ext] = key.split('.');
        return { streams: [{ url: xtUrl(src, 'series', epId, ext || 'mp4'), name: 'IPTV', title: src.name, behaviorHints: hdr }] };
      }
      const ep = c?.series.flatMap((s) => s.episodes).find((e) => e.key === key);
      return { streams: ep ? [{ url: ep.url, name: 'IPTV', title: src.name, behaviorHints: hdr }] : [] };
    }
  }
  return { streams: [] };
}
