// Channel recording without ffmpeg: HLS segments (decrypted) or the raw TS stream are written straight to disk.
// Recordings are scheduled from the guide (start/end with padding) or started "now"; the scheduler survives restarts.
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.js';
import * as iptv from './iptv.js';
import { RECORDINGS } from './paths.js';
import { client, resolveMedia, parseMedia, sleep } from './hls.js';

const PRE = 60e3, POST = 3 * 60e3; // start a minute early, keep 3 minutes after the guide says it ended
const running = new Map(); // id -> AbortController
const recs = () => (store.get().recordings ||= []);
const fail = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };

export const list = () => recs().map((r) => ({ ...r, running: running.has(r.id) }));
export const fileOf = (id) => {
  const r = recs().find((x) => x.id === id);
  return r?.file && path.join(RECORDINGS, r.file);
};

export function schedule({ ch, title, start, end, profile }) {
  const c = iptv.channelById(ch);
  if (!c) fail('unknown channel', 404);
  start = +start || Date.now();
  end = +end;
  if (!(end > Date.now())) fail('that programme has already ended');
  if (end - start > 12 * 3600e3) fail('recordings are limited to 12 hours');
  const dup = recs().find((r) => r.ch === ch && ['scheduled', 'recording'].includes(r.status) && r.start < end && start < r.end);
  if (dup) return dup;
  const rec = { id: store.newId(), ch, channel: c.name, logo: c.logo, title: title || c.name, start, end, status: 'scheduled', bytes: 0, file: null, error: null, created: Date.now(), profile: profile || null };
  recs().push(rec);
  store.save();
  tick();
  return rec;
}

export function stop(id) {
  const r = recs().find((x) => x.id === id);
  if (!r) fail('unknown recording', 404);
  if (running.has(id)) { r.end = Math.min(r.end, Date.now()); running.get(id).abort(); }
  else if (r.status === 'scheduled') r.status = 'cancelled';
  store.save();
  return r;
}

export function remove(id) {
  const r = recs().find((x) => x.id === id);
  if (!r) return;
  running.get(id)?.abort();
  if (r.file) fs.rmSync(path.join(RECORDINGS, r.file), { force: true });
  store.get().recordings = recs().filter((x) => x.id !== id);
  store.save();
}

async function recordHls(mediaUrl, http, signal, write) {
  let last = -1, first = true, errors = 0, initDone = false;
  while (!signal.aborted) {
    let pl;
    try {
      const { text, url } = await http.text(mediaUrl, signal);
      pl = parseMedia(text, url);
      errors = 0;
    } catch (e) {
      if (signal.aborted) break;
      if (++errors > 60) throw e; // ~2 minutes of failures
      await sleep(2000, signal);
      continue;
    }
    const tail = pl.segments.at(-1)?.seq ?? -1;
    if (tail < last - 100) last = pl.mediaSequence - 1; // the server restarted its sequence numbers
    let segs = pl.segments.filter((s) => s.seq > last);
    if (first) { segs = segs.slice(-3); first = false; } // begin at the live edge
    for (const seg of segs) {
      if (signal.aborted) break;
      try {
        if (seg.map && !initDone) { write(await http.bytes(seg.map, signal), 'init'); initDone = true; }
        write(await http.segment(seg, signal));
      } catch (e) { if (signal.aborted) break; } // one bad segment shouldn't end the recording
      last = seg.seq;
    }
    if (pl.endList) break;
    await sleep(Math.max(1000, pl.targetDuration * 500), signal);
  }
}

async function recordStream(url, http, signal, write) {
  while (!signal.aborted) {
    try {
      const r = await http.get(url, signal);
      for await (const chunk of r.body) write(Buffer.from(chunk));
    } catch (e) { if (signal.aborted) break; }
    await sleep(2000, signal); // reconnect
  }
}

async function run(rec) {
  const ac = new AbortController();
  running.set(rec.id, ac);
  rec.status = 'recording';
  rec.error = null;
  store.save();
  const timer = setTimeout(() => ac.abort(), Math.max(0, rec.end + POST - Date.now()));
  let out = null;
  const write = (buf, kind) => {
    if (!out) {
      rec.file ||= `${rec.id}.${kind === 'init' ? 'mp4' : 'ts'}`;
      fs.mkdirSync(RECORDINGS, { recursive: true });
      out = fs.createWriteStream(path.join(RECORDINGS, rec.file), { flags: 'a' });
    }
    out.write(buf);
    rec.bytes += buf.length;
  };
  const saver = setInterval(() => store.save(), 15000);
  try {
    const c = iptv.channelById(rec.ch);
    if (!c) throw new Error('channel no longer in your playlists');
    const http = client({ 'User-Agent': c.ua, ...c.headers });
    const media = await resolveMedia(c.url, http, ac.signal);
    if (media?.separateAudio) rec.error = 'this channel sends audio separately; the recording may be silent';
    media ? await recordHls(media.url, http, ac.signal, write) : await recordStream(c.url, http, ac.signal, write);
    rec.status = rec.bytes ? 'done' : 'failed';
    if (!rec.bytes) rec.error ||= 'no data was received';
  } catch (e) {
    rec.status = rec.bytes ? 'done' : 'failed';
    if (!ac.signal.aborted) rec.error = e.message;
  } finally {
    clearTimeout(timer);
    clearInterval(saver);
    running.delete(rec.id);
    await new Promise((r) => (out ? out.end(r) : r()));
    store.save();
  }
}

function tick() {
  const now = Date.now();
  for (const r of recs()) {
    if (r.status === 'scheduled' && now >= r.start - PRE && now < r.end + POST) run(r);
    else if (r.status === 'scheduled' && now >= r.end + POST) { r.status = 'missed'; store.save(); }
  }
}

export function init() {
  // A recording interrupted by a restart continues (appending) if its window is still open.
  for (const r of recs()) if (r.status === 'recording') r.status = Date.now() < r.end + POST ? 'scheduled' : r.bytes ? 'done' : 'failed';
  store.save();
  setInterval(tick, 5000).unref();
  tick();
}

// GET /recordings/<id> with range support (players seek inside the file).
export function serve(req, res, id) {
  const f = fileOf(id);
  if (!f || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(f).size;
  const type = f.endsWith('.mp4') ? 'video/mp4' : 'video/mp2t';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
  if (m && (m[1] || m[2])) {
    let start = m[1] ? +m[1] : size - +m[2], end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
    if (start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(f, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': size });
  fs.createReadStream(f).pipe(res);
}
