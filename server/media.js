// ffprobe / ffmpeg powered media helpers: probe, live transcode/remux to fragmented MP4, subtitles, OpenSubtitles hash, HTTP proxy.
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { decode, parse, osHash } from './subs.js';
import { FFMPEG, FFPROBE, DATA } from './paths.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isLimitReply, nextUtcMidnight, isLocalUrl, engineNoRealSubs } from './subtitle-quota.js';

const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

export function assertHttp(url) {
  const u = new URL(url); // throws on garbage
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw Object.assign(new Error('only http(s) urls'), { status: 400 });
  return url;
}

const ffHeaders = (h) => {
  const all = Object.entries(h || {});
  const ua = all.find(([k]) => k.toLowerCase() === 'user-agent')?.[1];
  const rest = all.filter(([k]) => k.toLowerCase() !== 'user-agent');
  return [...(ua ? ['-user_agent', ua] : []), ...(rest.length ? ['-headers', rest.map(([k, v]) => `${k}: ${v}\r\n`).join('')] : [])];
};
// Keep ffmpeg from following a playlist/redirect onto file: or other local protocols.
const SAFE = ['-protocol_whitelist', 'http,https,tcp,tls,crypto,hls'];

function run(cmd, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    const out = [], err = [];
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    const t = setTimeout(() => p.kill(), timeoutMs);
    p.on('error', reject);
    p.on('close', (code) => {
      clearTimeout(t);
      code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(Buffer.concat(err).toString().trim().split('\n').pop() || `${cmd} exited ${code}`));
    });
  });
}

const cache = (fn, max = 200) => {
  const m = new Map();
  return (key, ...args) => {
    if (!m.has(key)) {
      if (m.size >= max) m.delete(m.keys().next().value);
      const p = fn(key, ...args);
      p.catch(() => m.delete(key));
      m.set(key, p);
    }
    return m.get(key);
  };
};

// key = cache key (the url, or url#live for a short live probe)
export const probe = cache(async (key, headers, url = key) => {
  const live = key.endsWith('#live');
  const raw = JSON.parse((await run(FFPROBE, ['-v', 'error', ...SAFE, ...ffHeaders(headers), ...(live ? ['-analyzeduration', '4000000', '-probesize', '4000000'] : []),
    '-print_format', 'json', '-show_format', '-show_streams', ...(live ? ['-show_programs'] : []), '-i', url], live ? 25000 : 60000)).toString());
  const tag = (s, k) => s.tags?.[k] || s.tags?.[k.toUpperCase()] || '';
  const videos = raw.streams.filter((s) => s.codec_type === 'video' && !s.disposition?.attached_pic).map((v) => ({
    index: v.index, codec: v.codec_name, profile: v.profile, pixFmt: v.pix_fmt, width: v.width, height: v.height,
    hdr: /smpte2084|arib-std-b67/.test(v.color_transfer || ''), cc: !!v.closed_captions,
  }));
  return {
    duration: +raw.format?.duration || 0,
    bitrate: +raw.format?.bit_rate || 0,
    format: raw.format?.format_name || '',
    video: videos[0],
    videos,
    programs: (raw.programs || []).map((p) => (p.streams || []).map((x) => x.index)),
    audio: raw.streams.filter((s) => s.codec_type === 'audio').map((s) => ({
      index: s.index, codec: s.codec_name, channels: s.channels, lang: tag(s, 'language'), title: tag(s, 'title'), default: !!s.disposition?.default,
    })),
    subs: raw.streams.filter((s) => s.codec_type === 'subtitle').map((s) => ({
      index: s.index, codec: s.codec_name, lang: tag(s, 'language'), title: tag(s, 'title'), forced: !!s.disposition?.forced, text: TEXT_SUBS.has(s.codec_name),
    })),
  };
});

let nvenc;
export const encoderFor = async (pref) => {
  if (pref === 'libx264') return 'libx264';
  if (pref === 'nvenc') return 'h264_nvenc';
  nvenc ??= run(FFMPEG, ['-hide_banner', '-f', 'lavfi', '-i', 'color=black:s=256x256:d=0.2', '-c:v', 'h264_nvenc', '-f', 'null', '-'], 20000).then(() => true, () => false);
  return (await nvenc) ? 'h264_nvenc' : 'libx264';
};

// Where a cut at t starts when the picture is copied: the keyframe at or before t. The copied picture starts there
// whatever t was, so the player's clock (which the subtitles follow) has to start there too. Times relative to the
// file's start, like ffmpeg's -ss (TS / HLS start far from zero).
export const keyframe = cache(async (key, url, t, headers) => {
  if (!(t > 0)) return 0;
  const j = await run(FFPROBE, ['-v', 'error', ...SAFE, ...ffHeaders(headers), '-read_intervals', `+${t}%+#1`, '-select_streams', 'v:0',
    '-show_entries', 'packet=pts_time,flags:format=start_time', '-of', 'json', '-i', url], 60000).then((b) => JSON.parse(b.toString())).catch(() => null);
  const p = j?.packets?.[0], k = +p?.pts_time - (+j?.format?.start_time || 0); // "+t": t after the file's start
  return isFinite(k) && /K/.test(p.flags) && k <= t + 0.001 && k > t - 30 ? +Math.max(0, k).toFixed(3) : t;
});
// ffmpeg seeks 3/23 s before -ss when a stream has B-frames (a dts guess), which lands on the keyframe before the one
// asked for; +0.15 s keeps it on the asked one.
const KEY_SEEK = 0.15;

// GET /transcode?url&t&audio&v=copy|enc&a=copy|enc&h={headers}
export async function transcode(req, res, q, settings) {
  const url = assertHttp(q.get('url'));
  const headers = q.get('h') ? JSON.parse(q.get('h')) : null;
  const t = Math.max(0, +q.get('t') || 0);
  const audio = q.get('audio');
  const venc = q.get('v') === 'enc' ? await encoderFor(settings.encoder) : 'copy';
  const vargs = venc === 'copy' ? ['-c:v', 'copy']
    : venc === 'h264_nvenc' ? ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '23', '-b:v', '0', '-profile:v', 'high', '-g', '48', '-vf', 'format=yuv420p']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-profile:v', 'high', '-g', '48', '-pix_fmt', 'yuv420p'];
  const aargs = q.get('a') === 'copy' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-ac', '2', '-b:a', '192k'];
  // Copied picture: the player asks /api/keyframe first and passes that time as t. -noaccurate_seek starts the sound at the
  // same keyframe: trimmed to t (the default) it began seconds after the picture (ffmpeg 6.1: 4-8 s of nothing, which
  // browsers close up, so the sound ran ahead of the picture by that much).
  const seek = !t ? [] : venc === 'copy' ? ['-noaccurate_seek', '-ss', String(t + KEY_SEEK)] : ['-ss', String(t)];
  const args = ['-hide_banner', '-loglevel', 'error', ...SAFE, ...ffHeaders(headers), ...seek, '-i', url,
    '-map', '0:v:0', '-map', audio ? `0:${+audio}` : '0:a:0?', '-sn', '-dn', '-map_chapters', '-1',
    ...vargs, ...aargs, '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1'];
  const ff = spawn(FFMPEG, args, { windowsHide: true });
  let err = '';
  ff.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
  ff.on('close', (code) => { if (code && !res.destroyed) console.warn('ffmpeg', code, err.trim()); });
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  ff.stdout.pipe(res);
  res.once('close', () => ff.kill('SIGKILL'));
}

// A seek or a new alignment window can ask for the same file again. Successful
// downloads already share a promise via cache(). Also remember rejected downloads.
const subtitleLimits = new Map(), subtitleFailures = new Map();
// The last 20 subtitle files on disk: reopening a title (even after a restart) costs the free quotas (Wyzie: 1,000 a
// day) nothing. Raw bytes, so decoding still follows the language asked for.
const SUB_DIR = path.join(DATA, 'subtitle-cache'), SUB_KEEP = 20;
export const subtitleFile = (url) => path.join(SUB_DIR, crypto.createHash('sha1').update(url).digest('hex') + '.sub');
export function keepSubtitle(file, bytes, keep = SUB_KEEP) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    const all = fs.readdirSync(path.dirname(file)).map((n) => path.join(path.dirname(file), n))
      .map((f) => [f, fs.statSync(f).mtimeMs]).sort((a, b) => b[1] - a[1]);
    for (const [f] of all.slice(keep)) fs.rmSync(f, { force: true });
  } catch {}
}
export const subtitles = cache(async (url, lang) => {
  const origin = new URL(assertHttp(url)).origin;
  const now = Date.now();
  if (subtitleLimits.get(origin) > now) throw new Error('Subtitle host paused until 00:00 UTC');
  if (subtitleFailures.get(url) > now) throw new Error('Recent subtitle download failed');
  subtitleLimits.delete(origin);
  subtitleFailures.delete(url);
  const kept = subtitleFile(url);
  try { const b = fs.readFileSync(kept); fs.utimesSync(kept, new Date(), new Date()); return parse(decode(b, lang)); } catch {}
  const local = isLocalUrl(url);
  if (!local && engineNoRealSubs()) throw new Error('Real subtitle hosts are off (KOLNOA_NO_REAL_SUBS)');
  // One line per real request, for auditing the free quotas (Wyzie counts file downloads too).
  if (!local) console.info('subtitle request file', new URL(url).hostname);
  try {
    const r = await fetch(url, { redirect: 'follow' });
    if (r.status === 429) {
      subtitleLimits.set(origin, nextUtcMidnight());
      await r.body?.cancel().catch(() => {});
      throw new Error('Subtitle host paused until 00:00 UTC');
    }
    const bytes = Buffer.from(await r.arrayBuffer());
    if ((!r.ok || (bytes.length < 4096 && !bytes.includes('-->'))) && isLimitReply(r.status, bytes.toString('utf8', 0, 4096))) {
      subtitleLimits.set(origin, nextUtcMidnight());
      throw new Error('Subtitle host paused until 00:00 UTC');
    }
    if (!r.ok) throw new Error(`subtitle fetch ${r.status}`);
    const cues = parse(decode(bytes, lang));
    if (cues.length && !url.includes('/api/subtitles/translate')) keepSubtitle(kept, bytes); // (translations: their own cache)
    return cues;
  } catch (e) {
    if (!subtitleLimits.has(origin)) {
      if (subtitleFailures.size >= 200) subtitleFailures.delete(subtitleFailures.keys().next().value);
      subtitleFailures.set(url, Date.now() + 600000);
    }
    throw e;
  }
});

// start / limit (seconds): only that stretch of the film, e.g. as the timing reference for syncing another file. The
// track is interleaved with the video, so every second read is a second of video downloaded: a short window where the
// viewer is (already being fetched for playback), not the whole film. Times stay absolute (-copyts).
// Picture subtitles (Blu-ray PGS, DVD) can't be read as text, but their packets still say when each line appears:
// times only, which is all subtitle sync needs.
export const embeddedSubtitles = cache(async (key, url, index, headers, limit, start, times) => {
  const win = [...(start ? ['-ss', String(+start)] : []), ...(limit ? ['-t', String(+limit)] : []), ...(start ? ['-copyts'] : [])];
  if (!times) return parse((await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...SAFE, ...ffHeaders(headers), ...win, '-i', assertHttp(url), '-map', `0:${+index}`, '-f', 'srt', 'pipe:1'], 300000)).toString('utf8'));
  const out = (await run(FFPROBE, ['-v', 'error', ...SAFE, ...ffHeaders(headers), '-read_intervals', `${+start || 0}%+${+limit || 600}`, '-select_streams', String(+index),
    '-show_entries', 'packet=pts_time,duration_time,size', '-of', 'csv=p=0', '-i', assertHttp(url)], 300000)).toString();
  // A PGS line is a picture (kilobytes); the packet that clears it is a few dozen bytes.
  return out.split('\n').map((l) => l.split(',')).filter(([t, , size]) => +size > 200 && isFinite(+t))
    .map(([t, d]) => ({ start: +t, end: +t + (+d || 2), text: '' }));
});

export const videoHash = cache(async (url, headers) => {
  const chunk = async (range) => {
    const r = await fetch(assertHttp(url), { headers: { ...headers, Range: range } });
    if (r.status !== 206) throw new Error('range requests unsupported');
    return { buf: Buffer.from(await r.arrayBuffer()), total: +r.headers.get('content-range').split('/')[1] };
  };
  const head = await chunk('bytes=0-65535');
  const tail = await chunk(`bytes=${Math.max(0, head.total - 65536)}-${head.total - 1}`);
  return { hash: osHash(head.total, head.buf, tail.buf), size: head.total };
});

// GET /proxy?url&h={headers} — for streams that need request headers or lack CORS.
export async function proxy(req, res, q) {
  const url = assertHttp(q.get('url'));
  const ac = new AbortController();
  res.once('close', () => ac.abort());
  const headers = { ...(q.get('h') ? JSON.parse(q.get('h')) : {}) };
  if (req.headers.range) headers.Range = req.headers.range;
  const r = await fetch(url, { headers, signal: ac.signal, redirect: 'follow' });
  const out = { 'Access-Control-Allow-Origin': '*' };
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) if (r.headers.get(k)) out[k] = r.headers.get(k);
  res.writeHead(r.status, out);
  if (req.method === 'HEAD' || !r.body) return res.end();
  Readable.fromWeb(r.body).on('error', () => res.destroy()).pipe(res);
}

// Debrid addons answer a link they can't serve (not cached any more, RD down, limits, blocked) with a playable 30-second
// "failed" video instead of an error: Torrentio redirects to /videos/download_failed_v3.mp4, failed_access_v3,
// limits_exceeded_v2... (all 30.0 s, 120-175 KB, measured 2026-12-28). Caught here, before any player gets the link:
// the redirect target is such a clip, or a debrid link resolves to a file far too small to be a film or an episode.
const CLIP_NAME = /\/(downloading|download_failed|failed_[a-z_]+|limits_exceeded|blocked_access)(_v\d+)?\.mp4$/i;
const DEBRID = /torrentio|debrid|comet|mediafusion|\/resolve\//i;
export function errorClip(url, finalUrl, size, type = '', debrid = false) {
  let path = '';
  try { path = decodeURIComponent(new URL(finalUrl || url).pathname); } catch {}
  if (CLIP_NAME.test(path)) return true;
  if (!debrid && !DEBRID.test(url) && !DEBRID.test(finalUrl)) return false;
  // A CDN can also put genuine films under /videos/. Only use a small *total* file size.
  return size > 0 && size < 1e6 && !/mpegurl|dash|text|json/i.test(type || '') && !/\.(m3u8|mpd)$/i.test(path);
}

// Torrentio's clips are fast-start MP4s. Read the movie header in the existing range request
// even on Android (no ffprobe). Never scan video payloads, fetch a second range or buffer a film.
async function shortMp4(reader, first) {
  const buf = Buffer.allocUnsafe(65536);
  let used = 0;
  const need = async (end) => {
    if (end > buf.length) return false;
    while (used < end) {
      const bytes = used ? (await reader.read()).value : first;
      if (!bytes?.length) return false;
      const n = Math.min(bytes.length, buf.length - used);
      buf.set(bytes.subarray(0, n), used);
      used += n;
    }
    return true;
  };
  let moovEnd = 0;
  for (let i = 0; await need(i + 8);) {
    const size = buf.readUInt32BE(i), box = buf.toString('latin1', i + 4, i + 8);
    if (size < 8 || (moovEnd && i + size > moovEnd)) return false;
    if (!moovEnd && box === 'moov') {
      moovEnd = i + size;
      i += 8;
      continue;
    }
    if (moovEnd && box === 'mvhd') {
      if (size < 28 || !await need(i + 28) || buf[i + 8] > 1) return false;
      const wide = buf[i + 8] === 1;
      if (wide && (size < 40 || !await need(i + 40))) return false;
      const scale = buf.readUInt32BE(i + (wide ? 28 : 20));
      const ticks = wide ? Number(buf.readBigUInt64BE(i + 32)) : buf.readUInt32BE(i + 24);
      return scale > 0 && ticks >= 29 * scale && ticks <= 31 * scale;
    }
    if (!moovEnd && !['ftyp', 'free', 'skip', 'wide'].includes(box)) return false;
    i += size;
  }
  return false;
}

// A source is alive once its first bytes arrive (for a torrent: peers found and data flowing). The player warms up the
// next sources with this while one is loading, and switches to whichever answered first.
export async function alive(url, headers, ms = 10_000, debrid = false) {
  const t0 = Date.now(), ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const get = (range) => fetch(url, { headers: range ? { ...headers, Range: 'bytes=0-65535' } : headers, signal: ctrl.signal });
    let r = await get(true);
    if (!r.ok) { r.body?.cancel().catch(() => {}); r = await get(false); } // some servers refuse a Range (416) yet play fine
    if (!r.ok) { r.body?.cancel().catch(() => {}); return { ok: false, status: r.status }; }
    const size = r.status === 206 ? Number(r.headers.get('content-range')?.split('/')[1]) : Number(r.headers.get('content-length'));
    const check = debrid || DEBRID.test(url) || DEBRID.test(r.url);
    if (errorClip(url, r.url, size, r.headers.get('content-type'), check)) { r.body?.cancel().catch(() => {}); return { ok: false, clip: true, ms: Date.now() - t0 }; }
    const rd = r.body.getReader();
    try {
      const { value } = await rd.read();
      if (check && await shortMp4(rd, value)) return { ok: false, clip: true, ms: Date.now() - t0 };
      return { ok: !!value?.length, ms: Date.now() - t0 };
    } finally { rd.cancel().catch(() => {}); }
  } catch (e) {
    return { ok: false, error: ctrl.signal.aborted ? 'timeout' : e.message };
  } finally { clearTimeout(timer); }
}
