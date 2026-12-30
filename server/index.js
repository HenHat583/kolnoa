// Kolnoa server: state API (profiles, account, addons, IPTV) + streaming server (torrents, transcode, live HLS, subtitles, proxy) + client.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, DIST, PLATFORM, hasFfmpeg } from './paths.js';
import * as store from './store.js';
import * as stremio from './stremio.js';
import * as iptv from './iptv.js';
import * as media from './media.js';
import * as live from './live.js';
import * as dvr from './dvr.js';
import * as recorder from './recorder.js';
import { toSrt } from './subs.js';
import { alignPiecewise, retime } from './subsync.js';
import { rankStreams, isAnime } from './rank.js';
import { skips } from './skips.js';
import { translation, translatedCues, warm, history, videoTranslation, jobLabel } from './translate.js';
import * as providers from './providers.js';

/** A key's provider (told by its shape, else probed) and one real call: { provider, name, status, model, detail }. */
async function checkKey({ key, provider, model, baseUrl }) {
  key = String(key || '').trim();
  if (!key) return { provider: null, status: 'invalid', detail: 'empty' };
  const c = { key, provider: provider === 'custom' ? 'custom' : providers.detect(key), model, baseUrl };
  const v = c.provider ? { provider: c.provider, ...(await providers.validate(c)) } : await providers.probe(key);
  return { ...v, name: providers.PROVIDERS[v.provider]?.name || '', models: providers.PROVIDERS[v.provider]?.models || [] };
}
import * as downloads from './downloads.js';

const PORT = process.env.PORT != null ? +process.env.PORT : 8787;
const whole = new Map(); // ffmpeg extractions of a video's English track for translation (desktop fallback)
const HOST = process.env.HOST || '0.0.0.0';
const DEV = process.argv.includes('--dev');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

await store.load();
// Keys never checked (1.4.1's Gemini key, carried over): one real call each, in the background.
for (const k of store.get().server.translate.keys.filter((x) => x.status === 'unchecked')) {
  providers.validate(k).then((v) => { Object.assign(k, { status: v.status, detail: v.detail, at: Date.now() }); store.save(); }, () => {});
}
// Torrent streaming is optional: its native helpers may be missing on some platforms (Android).
// Loaded on first use, with a timeout, so it can never hold up the rest of the engine.
let torrent = null, torrentP = null;
const getTorrent = () => (torrentP ??= Promise.race([import('./torrent.js'), new Promise((_, rej) => setTimeout(() => rej(new Error('load timeout')), 20000))])
  .then((m) => (torrent = m), (e) => { console.warn('torrents unavailable:', e.message); return null; }));
const withTorrent = async () => (await getTorrent()) || (() => { throw Object.assign(new Error('Torrent streaming is not available on this device'), { status: 501 }); })();

await iptv.init();
recorder.init();
stremio.pull().catch(() => {});
// In-app updates are desktop-only; the Android app updates itself natively.
const updater = PLATFORM === 'android' ? null : await import('./updater.js');
if (updater && !DEV) updater.autoCheck(() => store.get().server.autoUpdate !== false);

// The Android shell loads the UI from its own origin and calls this engine on 127.0.0.1, so everything is CORS-enabled.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Range', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS', 'Access-Control-Expose-Headers': 'Content-Length, Content-Range' };
const json = (res, data, status = 200) => {
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};
const body = async (req) => {
  let s = '';
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : null;
};
let actualPort = PORT;
const lanUrls = () => Object.values(os.networkInterfaces()).flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${actualPort}`);
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

// Stremio library item → Kolnoa library item.
const convertItem = (i) => ({
  _id: i._id, type: i.type, name: i.name, poster: i.poster, posterShape: i.posterShape || 'poster', background: i.background,
  removed: !!i.removed, temp: !!i.temp, _ctime: i._ctime, _mtime: i._mtime,
  state: {
    lastWatched: i.state?.lastWatched || null, timeOffset: (i.state?.timeOffset || 0) / 1000, duration: (i.state?.duration || 0) / 1000,
    video_id: i.state?.video_id || null, watched: i.state?.flaggedWatched && i.type === 'movie' ? [i._id] : [],
    timesWatched: i.state?.timesWatched || 0, upNext: false, lastStream: null,
  },
});

async function api(req, res, url) {
  const q = url.searchParams;
  const p = url.pathname;
  const s = store.get();
  const M = req.method;
  let m;

  if (p === '/api/state' && M === 'GET') {
    const pid = q.get('profile');
    // Signed in: what other devices (and the Stremio apps) watched since is pulled first, briefly.
    if (pid && stremio.syncs(pid)) await Promise.race([stremio.libraryPull(store.data(pid).library), new Promise((r) => setTimeout(r, 4000))]);
    return json(res, {
      ...store.publicState(),
      profileData: pid && store.profile(pid) ? store.data(pid) : null,
      server: { ...store.serverPublic(), lan: HOST === '127.0.0.1' ? [] : lanUrls(), torrents: torrent?.activeCount() ?? 0, torrentSupport: torrentP ? !!torrent : null, liveSessions: live.count() + dvr.count(), epg: iptv.epgStatus(), platform: PLATFORM, ffmpeg: hasFfmpeg(), update: updater?.state() },
    });
  }
  if (p === '/api/server' && M === 'PUT') { const { translate, geminiKey, ...b } = await body(req); Object.assign(s.server, b); store.save(); return json(res, store.serverPublic()); }

  // ---- translation API keys (Settings; shared by every profile). The provider is told by the key and confirmed by one
  // tiny real call (server/providers.js); keys are never sent back or logged, only the last 4 characters.
  if (p === '/api/translate/check' && M === 'POST') return json(res, await checkKey(await body(req)));
  if (p === '/api/translate/keys' && M === 'POST') {
    const b = await body(req), v = await checkKey(b);
    // An invalid key is not kept: translation stays on the other keys / the free translator, and the UI says so.
    if (v.provider && v.status !== 'invalid') { // (a model error is kept: Change model)
      s.server.translate.keys.push({ id: store.newId(), key: String(b.key).trim(), provider: v.provider, model: b.model || undefined, baseUrl: b.baseUrl || undefined, status: v.status, detail: v.detail, at: Date.now() });
      s.server.translate.free = false;
      store.save();
    }
    return json(res, { ...v, translate: store.translatePublic() });
  }
  if ((m = p.match(/^\/api\/translate\/keys\/(\w+)(\/test)?$/))) {
    const t = s.server.translate, k = t.keys.find((x) => x.id === m[1]);
    if (!k) throw bad('unknown key', 404);
    if (M === 'DELETE') { t.keys = t.keys.filter((x) => x !== k); store.save(); return json(res, store.translatePublic()); }
    if (M === 'PUT') { const b = await body(req); if (b.model != null) k.model = b.model || undefined; if (b.baseUrl != null) k.baseUrl = b.baseUrl; }
    if (M === 'PUT' || (M === 'POST' && m[2])) {
      const v = await providers.validate(k);
      Object.assign(k, { status: v.status, detail: v.detail, at: Date.now() });
      store.save();
      return json(res, { ...v, provider: k.provider, translate: store.translatePublic() });
    }
  }
  if (p === '/api/translate/history') return json(res, history());
  if (p === '/api/translate' && M === 'PUT') { const b = await body(req); if ('free' in b) s.server.translate.free = !!b.free; if (b.quality) s.server.translate.quality = b.quality === 'best' ? 'best' : 'fast'; store.save(); return json(res, store.translatePublic()); }

  // ---- app updates (desktop)
  if (updater && p === '/api/update' && M === 'GET') return json(res, updater.state());
  if (updater && p === '/api/update/check' && M === 'POST') return json(res, await updater.check());
  if (updater && p === '/api/update/download' && M === 'POST') return json(res, updater.download());
  if (updater && p === '/api/update/install' && M === 'POST') {
    // A custom header can't be sent cross-origin without a CORS preflight, which this server refuses: web pages can't trigger it.
    if (req.headers['x-kolnoa'] !== '1') throw bad('Forbidden', 403);
    updater.install();
    return json(res, { ok: true });
  }

  // ---- addons (written through to the Stremio account when signed in)
  if (p === '/api/addons' && M === 'PUT') {
    s.addons = (await body(req)).filter((a) => !a.flags?.builtin);
    store.save();
    await stremio.push();
    return json(res, store.publicState());
  }

  // ---- Stremio account
  if (p === '/api/account/link' && M === 'POST') return json(res, await stremio.linkCreate());
  if ((m = p.match(/^\/api\/account\/link\/(\w+)$/))) return json(res, (await stremio.linkRead(m[1])) ? store.publicState() : { pending: true });
  if (p === '/api/account/logout' && M === 'POST') { await stremio.logout(); return json(res, store.publicState()); }
  if (p === '/api/account/sync' && M === 'POST') { await stremio.pull(); return json(res, store.publicState()); }

  // ---- profiles
  if (p === '/api/profiles' && M === 'POST') { store.createProfile(await body(req)); return json(res, store.publicState()); }
  if ((m = p.match(/^\/api\/profiles\/(\w+)$/))) {
    if (M === 'PUT') { store.updateProfile(m[1], await body(req)); return json(res, store.publicState()); }
    if (M === 'DELETE') { store.deleteProfile(m[1]); return json(res, store.publicState()); }
  }
  if ((m = p.match(/^\/api\/profiles\/(\w+)\/unlock$/)) && M === 'POST') {
    const prof = store.profile(m[1]);
    return json(res, { ok: !!prof && (!prof.pinHash || prof.pinHash === store.hashPin(String((await body(req)).pin))) });
  }

  // ---- per-profile data
  if ((m = p.match(/^\/api\/p\/(\w+)\/(.+)$/))) {
    const d = store.data(m[1]);
    const rest = m[2];
    let k;
    if ((k = rest.match(/^library\/(.+)$/))) {
      const id = decodeURIComponent(k[1]);
      if (M === 'PUT') {
        d.library[id] = await body(req);
        store.save();
        if (stremio.syncs(m[1])) stremio.libraryPush(d.library[id]);
        return json(res, d.library[id]);
      }
      if (M === 'DELETE') { delete d.library[id]; store.save(); return json(res, { ok: true }); }
    }
    if (rest === 'settings' && M === 'PUT') { d.settings = { ...d.settings, ...(await body(req)) }; store.save(); return json(res, d.settings); }
    if (rest === 'tv' && M === 'PUT') { d.tv = { ...d.tv, ...(await body(req)) }; store.save(); return json(res, d.tv); }
    if (rest === 'import-stremio-library' && M === 'POST') {
      if (!s.account) throw bad('Sign in to your Stremio account first');
      const items = (await stremio.libraryGet(s.account.authKey)).filter((i) => !i.removed || i.state?.timeOffset > 0).map(convertItem)
        .filter((i) => !d.library[i._id] || new Date(d.library[i._id]._mtime) < new Date(i._mtime));
      for (const i of items) d.library[i._id] = i;
      store.save();
      return json(res, { imported: items.length, library: d.library });
    }
  }

  // ---- IPTV
  if (p === '/api/iptv/sources' && M === 'POST') {
    const { file, ...input } = await body(req);
    if (!['m3u', 'xtream', 'file'].includes(input.type)) throw bad('unknown source type');
    if (input.type === 'm3u') media.assertHttp(input.url);
    if (input.type === 'xtream' && (!input.server || !input.username)) throw bad('server and username are required');
    await iptv.addSource(input, file);
    return json(res, store.publicState());
  }
  if ((m = p.match(/^\/api\/iptv\/sources\/(\w+)$/))) {
    if (M === 'PUT') { iptv.updateSource(m[1], await body(req)); return json(res, store.publicState()); }
    if (M === 'DELETE') { iptv.removeSource(m[1]); return json(res, store.publicState()); }
  }
  if ((m = p.match(/^\/api\/iptv\/sources\/(\w+)\/refresh$/)) && M === 'POST') {
    const src = s.iptv.sources.find((x) => x.id === m[1]);
    if (!src) throw bad('unknown source', 404);
    try { await iptv.refresh(src); } catch (e) { src.error = e.message; store.save(); throw e; }
    iptv.reloadEpg();
    return json(res, store.publicState());
  }
  if (p === '/api/iptv/channels') return json(res, iptv.channels());
  if (p === '/api/iptv/epg' && M === 'POST') {
    const { ids, from, to, withStatus } = await body(req);
    const guide = iptv.guide(ids.slice(0, 3000), +from || Date.now() - 3 * 3600e3, +to || Date.now() + 12 * 3600e3);
    // An early, empty result is temporary while the engine is reading XMLTV.
    return json(res, withStatus ? { guide, loading: iptv.epgLoading() } : guide);
  }
  if (p === '/api/iptv/epg-channels') return json(res, iptv.epgChannels());
  if (p === '/api/iptv/epg-map' && M === 'PUT') { iptv.setEpgMap(await body(req)); return json(res, { ok: true }); }
  if (p === '/api/iptv/catchup') return json(res, iptv.catchupUrl(q.get('ch'), { start: +q.get('start'), end: +q.get('end'), wall: q.get('wall') }));

  // ---- live sessions
  if (p === '/api/live' && M === 'POST') {
    const { ch, audio, sub, audioLang, subLang, hevc, viewer, from, wall } = await body(req);
    const c = iptv.channelById(ch);
    if (!c) throw bad('unknown channel', 404);
    // from: play the provider's archive from that moment (catch-up) instead of the live stream
    const at = from ? iptv.catchupUrl(ch, { start: +from, end: Date.now(), wall }) : c;
    dvr.stopViewer(viewer);
    const r = await live.start({ url: at.url, ua: at.ua || c.ua, headers: at.headers || c.headers, audio, sub, audioLang, subLang, hevc, viewer, encoder: s.server.encoder });
    return json(res, { ...r, master: `/live/${r.id}/master.m3u8` });
  }

  if ((m = p.match(/^\/api\/live\/(\w+)\/release$/)) && M === 'POST') { live.release(m[1]); dvr.release(m[1]); return json(res, { ok: true }); }
  if ((m = p.match(/^\/api\/live\/(\w+)\/keepalive$/)) && M === 'POST') return json(res, { ok: live.keepalive(m[1]) || dvr.keepalive(m[1]) });
  // Native players (Android): mirror HLS channels into a local time-shift buffer; TS channels come back as direct URLs.
  if (p === '/api/dvr' && M === 'POST') { const { ch, viewer } = await body(req); live.stopViewer(viewer); return json(res, await dvr.start({ ch, viewer })); }
  // Tracks of a buffered channel, probed from the local copy (fast, no extra provider connection).
  if ((m = p.match(/^\/api\/dvr\/(\w+)\/tracks$/))) {
    if (!hasFfmpeg()) throw bad('no ffmpeg', 501);
    return json(res, await live.tracksOf(`http://127.0.0.1:${server.address().port}/dvr/${m[1]}/index.m3u8`, 'Kolnoa', {}));
  }

  // ---- recordings
  if (p === '/api/recordings' && M === 'GET') return json(res, recorder.list());
  if (p === '/api/recordings' && M === 'POST') return json(res, recorder.schedule(await body(req)));
  if ((m = p.match(/^\/api\/recordings\/(\w+)\/stop$/)) && M === 'POST') return json(res, recorder.stop(m[1]));
  if ((m = p.match(/^\/api\/recordings\/(\w+)$/)) && M === 'DELETE') { recorder.remove(m[1]); return json(res, { ok: true }); }

  const headers = q.get('h') ? JSON.parse(q.get('h')) : undefined;
  if (p === '/api/probe') return json(res, await media.probe(media.assertHttp(q.get('url')), headers));
  if (p === '/api/keyframe') { const url = media.assertHttp(q.get('url')), t = +q.get('t') || 0; return json(res, { t: await media.keyframe(`${url}@${t}`, url, t, headers) }); }
  if (p === '/api/alive') return json(res, await media.alive(media.assertHttp(q.get('url')), headers, Math.min(+q.get('ms') || 10_000, 30_000), q.get('debrid') === '1'));
  if (p === '/api/subtitles') {
    const cues = await media.subtitles(q.get('url'), q.get('lang') || '');
    if (q.get('format') !== 'srt') return json(res, cues);
    res.writeHead(200, { 'Content-Type': 'application/x-subrip; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    return res.end(toSrt(cues));
  }
  if (p === '/api/subtitles/embedded') {
    const [url, index, limit, start, times] = ['url', 'index', 'limit', 'start', 'times'].map((k) => q.get(k) || '');
    return json(res, await media.embeddedSubtitles([url, index, limit, start, times].join('#'), url, index, headers, limit, start, times));
  }
  // An addon's subtitle file lined up with a reference that is in sync (the video's own track, often English, as much of
  // it as has been read): the cues come back retimed when the match is sure, untouched otherwise; sync says what was
  // found, with the shift for each stretch where it changes partway (another cut of the same episode).
  if (p === '/api/subtitles/align' && M === 'POST') {
    const { url, lang, ref } = await body(req);
    const cues = await media.subtitles(url, lang || '');
    const sync = alignPiecewise(Array.isArray(ref) ? ref : [], cues);
    const apply = sync.confident && (sync.scale !== 1 || sync.segments.some((g) => Math.abs(g.offset) >= 0.3));
    return json(res, { cues: apply ? retime(cues, sync) : cues, sync: { ...sync, applied: apply } });
  }
  // An addon's subtitle file machine-translated into Hebrew (server/translate.js), for titles with no Hebrew made by
  // people. As SubRip once all of it is done (clients read it like any addon file, /api/subtitles?url=<this>, so it is
  // synced the same; downloads save it); partial=1: what is done so far as JSON, from=<seconds> translated first.
  // 1.4.8: stream=<the video's url> translates its own English text track instead (preferred: same release, exact timing);
  // none: true when it has none that can be read (the client then asks with an addon's English file). index=<ffmpeg
  // stream>: where ffmpeg exists, a file whose lines can't be read one by one is extracted whole (desktop).
  if (p === '/api/subtitles/translate') {
    const opts = { keys: store.translateKeys(), from: +q.get('from') || 0, title: q.get('title') || '', video: q.get('id') || '' };
    let job;
    if (q.get('stream')) {
      const url = q.get('stream').startsWith('/') ? `http://127.0.0.1:${actualPort}${q.get('stream')}` : media.assertHttp(q.get('stream'));
      job = await videoTranslation(url, headers, q.get('track') || '', opts);
      if (!job && q.get('index') && hasFfmpeg()) {
        const k = `${url}#${q.get('index')}`;
        if (!whole.has(k)) whole.set(k, media.embeddedSubtitles(`${k}####`, url, q.get('index'), headers).then((c) => c.map((x) => ({ ...x, text: x.text.replace(/\{[^}]*\}/g, '').trim() })).filter((x) => x.text), () => null));
        const cues = await Promise.race([whole.get(k), new Promise((r) => setTimeout(r, 1000, 'wait'))]);
        if (cues === 'wait') return json(res, { cues: [], done: false, total: 0, by: 'עברית (תרגום אוטומטי · from the video\'s English)' });
        if (cues?.length) job = translation(cues, opts), job.fromVideo = true;
      }
      if (!job) return json(res, { cues: [], done: true, none: true, total: 0, error: "No English text subtitles readable in the video" });
    } else job = translation(await media.subtitles(q.get('url'), q.get('lang') || ''), opts);
    if (q.get('partial') === '1') return json(res, { cues: translatedCues(job), done: job.done, total: job.cues.length, error: job.error, by: jobLabel(job), engines: job.by?.engines, free: job.by?.free, video: !!job.fromVideo });
    await job.promise;
    if (job.error) throw new Error(job.error);
    const cues = translatedCues(job);
    res.writeHead(200, { 'Content-Type': 'application/x-subrip; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    return res.end(toSrt(cues));
  }
  // Pre-translation: a title's card opened, or the next episode while one plays (no Hebrew addon file: its English one).
  if (p === '/api/subtitles/translate/warm' && M === 'POST') {
    const b = await body(req);
    const w = await warm(s.addons, { type: b.type, video: b.id, stream: b.stream });
    // 1.4.8: the next episode's resolved source (b.stream, a debrid / HTTP link): its own English track first.
    const opts = { keys: store.translateKeys(), title: b.title || '', video: b.id };
    if (!w.hebrew && b.stream && await videoTranslation(media.assertHttp(b.stream), b.h, '', opts).catch(() => null)) return json(res, { ...w, video: true });
    if (w.url) translation(await media.subtitles(w.url, w.lang), opts);
    return json(res, w);
  }
  // Skip intro / recap / credits marks for what is playing (server/skips.js).
  if (p === '/api/skips') {
    const url = q.get('url');
    return json(res, await skips({ id: q.get('id'), anime: q.get('anime') === '1', dur: +q.get('dur') || 0, url: url && media.assertHttp(url), headers }));
  }
  // ---- downloads (phone, offline viewing)
  if (p === '/api/downloads' && M === 'GET') return json(res, downloads.all());
  if (p === '/api/downloads' && M === 'POST') { const b = await body(req); media.assertHttp(b.url); return json(res, downloads.add(b)); }
  if ((m = p.match(/^\/api\/downloads\/(\w+)\/(pause|resume)$/)) && M === 'POST') return json(res, downloads[m[2]](m[1]));
  if ((m = p.match(/^\/api\/downloads\/(\w+)$/)) && M === 'DELETE') { downloads.remove(m[1]); return json(res, { ok: true }); }
  // The order the player tries sources in (server/rank.js; the desktop client imports it, Android asks here).
  if (p === '/api/streams/rank' && M === 'POST') {
    const { streams, bg, meta, id, maxRes } = await body(req);
    return json(res, { streams: rankStreams(Array.isArray(streams) ? streams : [], { bg, maxRes: Number(maxRes) || 0 }), anime: isAnime(meta, id) });
  }
  if (p === '/api/hash') return json(res, await media.videoHash(media.assertHttp(q.get('url')), headers));
  if ((m = p.match(/^\/api\/torrent\/([0-9a-fA-F]{40})\/stats$/))) return json(res, await (await withTorrent()).stats(m[1], q.getAll('tr')));
  return json(res, { error: 'not found' }, 404);
}

// Built-in IPTV addon: /iptv/manifest.json, /iptv/{resource}/{type}/{id}[/{extra}].json
async function iptvAddon(res, pathname) {
  if (pathname === '/iptv/manifest.json') return json(res, iptv.manifest());
  const m = pathname.match(/^\/iptv\/(catalog|meta|stream)\/(\w+)\/([^/]+?)(?:\/([^/]+))?\.json$/);
  if (!m) return json(res, { error: 'not found' }, 404);
  return json(res, await iptv.addon(m[1], m[2], decodeURIComponent(m[3]), m[4] && decodeURIComponent(m[4])));
}

async function serveStatic(req, res, url) {
  let file = path.join(DIST, path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, ''));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

let vite;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    let m;
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if ((m = url.pathname.match(/^\/recordings\/(\w+)/))) return recorder.serve(req, res, m[1]);
    if ((m = url.pathname.match(/^\/downloads\/(\w+)(\.srt)?$/))) return downloads.serve(req, res, m[1], !!m[2]);
    if ((m = url.pathname.match(/^\/dvr\/(\w+)\/([\w.-]+)$/))) return dvr.serve(res, m[1], m[2]);
    if (url.pathname.startsWith('/iptv/')) return await iptvAddon(res, url.pathname);
    if ((m = url.pathname.match(/^\/live\/(\w+)\/([\w.-]+)$/))) return live.serve(res, m[1], m[2]);
    if ((m = url.pathname.match(/^\/torrent\/([0-9a-fA-F]{40})(?:\/(\d+))?/))) return await (await withTorrent()).serveFile(req, res, m[1], m[2], url.searchParams.getAll('tr'));
    if (url.pathname === '/transcode') return await media.transcode(req, res, url.searchParams, store.get().server);
    if (url.pathname === '/proxy') return await media.proxy(req, res, url.searchParams);
    if (vite) return vite.middlewares(req, res);
    return await serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) json(res, { error: e.message }, e.status || 500);
    else res.destroy();
  }
});

if (DEV) {
  const { createServer } = await import('vite');
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.js'), root: path.join(ROOT, 'client'), server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
}

// Shells (Electron / Android) await this to learn the port (PORT=0 picks a free one).
export const ready = new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(PORT, HOST, () => {
    const port = (actualPort = server.address().port);
    console.log(`Kolnoa on http://localhost:${port}`);
    if (HOST !== '127.0.0.1') for (const u of lanUrls()) console.log(`  LAN: ${u}`);
    resolve(port);
  });
});
