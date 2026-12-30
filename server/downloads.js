// Downloads for offline viewing (phone): a stream's file (HTTP / debrid link, or a torrent read through this engine) and
// its subtitle, kept in DATA/downloads. Resumes with Range after a pause, a lost connection or a restart.
import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './paths.js';
import { newId } from './store.js';
import { subtitles } from './media.js';
import { toSrt } from './subs.js';

const DIR = path.join(DATA, 'downloads');
const LIST = path.join(DIR, 'downloads.json');
let list = [];
const running = new Map(); // id → AbortController
try { list = JSON.parse(fs.readFileSync(LIST, 'utf8')); } catch {}
const save = () => { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(LIST + '.tmp', JSON.stringify(list)); fs.renameSync(LIST + '.tmp', LIST); };
const file = (d) => path.join(DIR, d.id + '.video');
const subFile = (d) => path.join(DIR, d.id + '.srt');
const pub = ({ headers, url, ...d }) => ({ ...d, speed: d.status === 'downloading' ? d.speed || 0 : 0 });

export const all = () => list.map(pub);

/** {meta: {id, type, name, poster, background}, videoId, label, url, headers, sub: {url, lang} | null} */
export function add(input) {
  const d = {
    id: newId(), meta: input.meta, videoId: input.videoId, label: input.label || '', url: input.url, headers: input.headers || {},
    sub: input.sub?.url ? { url: input.sub.url, lang: input.sub.lang || '' } : null, size: 0, done: 0, status: 'queued', created: Date.now(),
  };
  list.push(d);
  save();
  start(d);
  return pub(d);
}

async function getSub(d) {
  if (!d.sub || d.sub.saved) return;
  try {
    fs.writeFileSync(subFile(d), toSrt(await subtitles(d.sub.url, d.sub.lang)));
    d.sub.saved = true;
  } catch (e) { console.warn('download subtitle:', e.message); }
}

async function start(d) {
  if (running.has(d.id)) return;
  const ac = new AbortController();
  running.set(d.id, ac);
  d.status = 'downloading'; d.error = null;
  getSub(d).then(save);
  try {
    let at = fs.existsSync(file(d)) ? fs.statSync(file(d)).size : 0;
    const r = await fetch(d.url, { headers: { ...d.headers, ...(at ? { Range: `bytes=${at}-` } : {}) }, signal: ac.signal, redirect: 'follow' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (r.status === 200) at = 0; // no ranges: from the start
    const len = +r.headers.get('content-length') || 0;
    d.size = len ? at + len : d.size;
    const out = fs.createWriteStream(file(d), { flags: at ? 'a' : 'w' });
    let t0 = Date.now(), n0 = at, last = 0;
    d.done = at;
    try {
      for await (const c of r.body) {
        if (!out.write(c)) await new Promise((res) => out.once('drain', res));
        d.done += c.length;
        const now = Date.now();
        if (now - t0 > 1000) { d.speed = Math.round(((d.done - n0) * 1000) / (now - t0)); t0 = now; n0 = d.done; }
        if (now - last > 5000) { last = now; save(); }
      }
    } finally { await new Promise((res) => out.end(res)); }
    if (d.size && d.done < d.size) throw new Error('connection closed early');
    d.size = d.done;
    d.status = 'done';
    await getSub(d);
  } catch (e) {
    if (d.status === 'downloading') { d.status = ac.signal.aborted ? 'paused' : 'error'; d.error = ac.signal.aborted ? null : e.message; }
    // A dropped connection resumes by itself a little later (up to the point where it keeps failing).
    if (d.status === 'error' && (d.retries = (d.retries || 0) + 1) <= 20) setTimeout(() => d.status === 'error' && start(d), 15000);
  } finally {
    running.delete(d.id);
    save();
  }
}

export function pause(id) {
  const d = list.find((x) => x.id === id);
  if (!d) return null;
  if (d.status !== 'done') d.status = 'paused';
  running.get(id)?.abort();
  save();
  return pub(d);
}
export function resume(id) {
  const d = list.find((x) => x.id === id);
  if (d && d.status !== 'done') { d.retries = 0; start(d); }
  return d && pub(d);
}
export function remove(id) {
  running.get(id)?.abort();
  const d = list.find((x) => x.id === id);
  list = list.filter((x) => x.id !== id);
  if (d) for (const f of [file(d), subFile(d)]) fs.rmSync(f, { force: true });
  save();
}

/** The downloaded file (with ranges, for seeking) or its subtitle as SubRip. */
export function serve(req, res, id, sub) {
  const d = list.find((x) => x.id === id);
  const f = d && (sub ? subFile(d) : file(d));
  if (!f || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(f).size;
  const type = sub ? 'application/x-subrip; charset=utf-8' : /\.mp4|mp4/i.test(d.label + d.url) ? 'video/mp4' : 'video/x-matroska';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (!m) { res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' }); return fs.createReadStream(f).pipe(res); }
  const a = m[1] ? +m[1] : Math.max(0, size - +m[2]), b = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (a >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
  res.writeHead(206, { 'Content-Type': type, 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' });
  fs.createReadStream(f, { start: a, end: b }).pipe(res);
}

// Downloads cut off by the engine stopping (app killed) carry on when it starts again; paused ones stay paused.
for (const d of list) if (d.status === 'downloading' || d.status === 'queued' || d.status === 'error') setTimeout(() => start(d), 3000);
