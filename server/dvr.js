// Live-TV time-shift buffer for native players (Android): the provider's HLS segments are mirrored to disk and
// served as a local sliding playlist of up to WINDOW_MS, so pause / rewind work even when the provider keeps
// only a few seconds. Plain TS streams can't be segmented without ffmpeg — those play directly instead.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as iptv from './iptv.js';
import { client, resolveMedia, parseMedia, sleep } from './hls.js';
import { TMP, rmQuiet } from './paths.js';

const ROOT = path.join(TMP, 'dvr');
const WINDOW_MS = 90 * 60e3;
const IDLE_MS = 3 * 60e3; // players ping /keepalive while mounted, so this only reaps abandoned sessions
const sessions = new Map();
rmQuiet(ROOT);

export async function start({ ch, viewer }) {
  const c = iptv.channelById(ch);
  if (!c) throw Object.assign(new Error('unknown channel'), { status: 404 });
  for (const [id, s] of sessions) if (s.ch === ch && !s.error) { s.lastHit = Date.now(); s.viewer = viewer; return { id, url: `/dvr/${id}/index.m3u8` }; }
  if (viewer) for (const [id, s] of sessions) if (s.viewer === viewer) stop(id); // providers cap connections

  const http = client({ 'User-Agent': c.ua, ...c.headers });
  const ac = new AbortController();
  const media = await resolveMedia(c.url, http, ac.signal);
  if (!media) return { direct: true, url: c.url, headers: { 'User-Agent': c.ua, ...c.headers } };

  const id = crypto.randomBytes(6).toString('hex');
  const dir = path.join(ROOT, id);
  fs.mkdirSync(dir, { recursive: true });
  const s = { ch, viewer, dir, ac, segs: [], target: 6, map: null, lastHit: Date.now(), error: null };
  sessions.set(id, s);
  loop(s, media.url, http).catch((e) => { s.error = e.message; });

  for (let i = 0; i < 150 && s.segs.length < 2 && !s.error; i++) await sleep(200);
  if (!s.segs.length) { stop(id); throw Object.assign(new Error(s.error || 'channel did not start'), { status: 502 }); }
  return { id, url: `/dvr/${id}/index.m3u8` };
}

async function loop(s, mediaUrl, http) {
  let last = -1, first = true, errors = 0;
  while (!s.ac.signal.aborted) {
    let pl;
    try {
      const { text, url } = await http.text(mediaUrl, s.ac.signal);
      pl = parseMedia(text, url);
      errors = 0;
    } catch (e) {
      if (s.ac.signal.aborted) return;
      if (++errors > 30) throw e;
      await sleep(2000, s.ac.signal);
      continue;
    }
    s.target = Math.ceil(pl.targetDuration);
    if ((pl.segments.at(-1)?.seq ?? -1) < last - 100) last = pl.mediaSequence - 1;
    let segs = pl.segments.filter((x) => x.seq > last);
    if (first) { segs = segs.slice(-3); first = false; }
    for (const seg of segs) {
      if (s.ac.signal.aborted) return;
      try {
        if (seg.map && !s.map) { fs.writeFileSync(path.join(s.dir, 'init.mp4'), await http.bytes(seg.map, s.ac.signal)); s.map = 'init.mp4'; }
        const name = `${seg.seq}.${seg.map ? 'm4s' : 'ts'}`;
        fs.writeFileSync(path.join(s.dir, name), await http.segment(seg, s.ac.signal));
        s.segs.push({ name, duration: seg.duration || pl.targetDuration, discontinuity: s.segs.length > 0 && seg.seq !== last + 1 });
      } catch (e) { if (s.ac.signal.aborted) return; }
      last = seg.seq;
    }
    // Slide the window: drop segments older than WINDOW_MS.
    let total = s.segs.reduce((n, x) => n + x.duration * 1000, 0);
    while (s.segs.length > 3 && total > WINDOW_MS) {
      const old = s.segs.shift();
      total -= old.duration * 1000;
      fs.rm(path.join(s.dir, old.name), { force: true }, () => {});
      s.dropped = (s.dropped || 0) + 1;
    }
    if (pl.endList) return;
    await sleep(Math.max(1000, pl.targetDuration * 500), s.ac.signal);
  }
}

function playlist(s) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:6', `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(s.target, ...s.segs.map((x) => x.duration)))}`,
    `#EXT-X-MEDIA-SEQUENCE:${s.dropped || 0}`, `#EXT-X-DISCONTINUITY-SEQUENCE:0`];
  if (s.map) lines.push(`#EXT-X-MAP:URI="${s.map}"`);
  for (const x of s.segs) {
    if (x.discontinuity) lines.push('#EXT-X-DISCONTINUITY');
    lines.push(`#EXTINF:${x.duration.toFixed(3)},`, x.name);
  }
  return lines.join('\n') + '\n';
}

export function serve(res, id, file) {
  const s = sessions.get(id);
  if (!s) { res.writeHead(404); return res.end('no such session'); }
  s.lastHit = Date.now();
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (file === 'index.m3u8') { res.writeHead(200, { ...cors, 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end(playlist(s)); }
  const f = path.join(s.dir, path.basename(file));
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { ...cors, 'Content-Type': file.endsWith('.ts') ? 'video/mp2t' : 'video/mp4' });
  fs.createReadStream(f).pipe(res);
}

// Providers cap connections: one viewer (a player tab) holds one channel at a time, whichever kind of session.
export const stopViewer = (viewer) => { if (viewer) for (const [id, s] of sessions) if (s.viewer === viewer) stop(id); };

export function keepalive(id) { const s = sessions.get(id); if (s) s.lastHit = Date.now(); return !!s; }

export function stop(id) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  s.ac.abort();
  setTimeout(() => fs.rm(s.dir, { recursive: true, force: true }, () => {}), 1000);
}

export function release(id) { const s = sessions.get(id); if (s) s.lastHit = Math.min(s.lastHit, Date.now() - IDLE_MS + 5000); }
export const count = () => sessions.size;

setInterval(() => { for (const [id, s] of sessions) if (Date.now() - s.lastHit > IDLE_MS) stop(id); }, 5000).unref();
