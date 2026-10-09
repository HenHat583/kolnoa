// Live TV sessions: any IPTV source (TS, HLS, …) → ffmpeg → local HLS (played with hls.js).
// Video is copied when the browser can decode it; audio is always AAC. Optional subtitle track:
// text/teletext → WebVTT rendition, bitmap (DVB/PGS) → burned in. CEA-608 captions survive the copy.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { probe, encoderFor } from './media.js';
import { FFMPEG, TMP, rmQuiet } from './paths.js';

const ROOT = path.join(TMP, 'live');
const IDLE_MS = 25000;
const sessions = new Map(); // id -> { key, proc, dir, lastHit, error, tracks }
rmQuiet(ROOT);

const BITMAP = new Set(['dvb_subtitle', 'hdmv_pgs_subtitle', 'dvd_subtitle', 'xsub']);
const ffHeaders = (h) => (h && Object.keys(h).length ? ['-headers', Object.entries(h).map(([k, v]) => `${k}: ${v}\r\n`).join('')] : []);

// ffprobe JSON already summarised by media.probe; live inputs only need a short look.
export async function tracksOf(url, ua, headers) {
  const p = await probe(`${url}#live`, { 'User-Agent': ua, ...headers }, url);
  const videos = p.videos || (p.video ? [p.video] : []);
  const video = videos.reduce((a, b) => ((b.height || 0) > (a?.height || 0) ? b : a), null);
  // HLS inputs expose every variant as a program: keep tracks from the chosen variant only.
  const prog = video && p.programs?.find((ix) => ix.includes(video.index));
  const inProg = (x) => !prog || prog.includes(x.index);
  return {
    video,
    audio: p.audio.filter(inProg),
    subs: p.subs.filter(inProg).map((s) => ({ ...s, bitmap: BITMAP.has(s.codec) })),
    cc: videos.some((v) => v.cc),
  };
}

const langIs = (code, pref) => !!code && !!pref && code.toLowerCase().slice(0, 2) === pref.toLowerCase().slice(0, 2);

// audio/sub: explicit stream index; audioLang/subLang: preferences used when no index is given (sub = -1 means off).
export async function start({ url, ua, headers, audio, sub, audioLang, subLang, hevc, encoder, viewer }) {
  const key = JSON.stringify([url, audio ?? audioLang ?? null, sub ?? subLang ?? null, !!hevc]);
  for (const [id, s] of sessions) if (s.key === key && !s.error && s.proc.exitCode === null) { s.lastHit = Date.now(); s.viewer = viewer; return { id, tracks: s.tracks }; }
  // Providers limit simultaneous connections (max-conn): a viewer zapping away frees its previous channel first.
  if (viewer) for (const [id, s] of sessions) if (s.viewer === viewer) stop(id);

  const tracks = await tracksOf(url, ua, headers);
  const v = tracks.video;
  const a = tracks.audio.find((x) => x.index === +audio) || (audio == null && tracks.audio.find((x) => langIs(x.lang, audioLang))) || tracks.audio[0];
  const s = sub != null ? tracks.subs.find((x) => x.index === +sub) || null
    : tracks.subs.find((x) => !x.bitmap && langIs(x.lang, subLang)) || null;
  const burn = s?.bitmap;
  const copy = v && !burn && ((v.codec === 'h264' && !/10|12/.test(v.pixFmt || '')) || (v.codec === 'hevc' && hevc));
  const venc = copy ? null : await encoderFor(encoder);

  const id = crypto.randomBytes(6).toString('hex');
  const dir = path.join(ROOT, id);
  fs.mkdirSync(dir, { recursive: true });
  const args = ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'http,https,tcp,tls,crypto,udp,rtp,hls',
    '-user_agent', ua, ...ffHeaders(headers),
    ...(/^https?:/.test(url) && !/\.m3u8(\?|$)/i.test(url) ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '4'] : []),
    ...(s?.codec === 'dvb_teletext' ? ['-txt_format', 'text'] : []),
    '-fflags', '+genpts+discardcorrupt', '-i', url];
  if (burn) args.push('-filter_complex', `[0:${v.index}][0:${s.index}]overlay=eof_action=pass,format=yuv420p[vo]`, '-map', '[vo]');
  else if (v) args.push('-map', `0:${v.index}`);
  if (a) args.push('-map', `0:${a.index}`);
  if (s && !burn) args.push('-map', `0:${s.index}`);
  args.push(...(copy ? ['-c:v', 'copy']
    : venc === 'h264_nvenc' ? ['-c:v', 'h264_nvenc', '-preset', 'p3', '-tune', 'll', '-rc', 'vbr', '-cq', '23', '-g', '50', ...(burn ? [] : ['-vf', 'format=yuv420p'])]
      : ['-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-crf', '22', '-g', '50', ...(burn ? [] : ['-pix_fmt', 'yuv420p'])]));
  if (a) args.push('-c:a', 'aac', '-ac', '2', '-b:a', '160k');
  if (s && !burn) args.push('-c:s', 'webvtt');
  const vsm = [v && 'v:0', a && 'a:0', s && !burn && 's:0,sgroup:subs', 'name:live'].filter(Boolean).join(',');
  args.push('-f', 'hls', '-hls_time', '2', '-hls_list_size', '2700', '-hls_flags', 'delete_segments+independent_segments+omit_endlist',
    '-var_stream_map', vsm, '-master_pl_name', 'master.m3u8', path.join(dir, 'stream_%v.m3u8'));

  const proc = spawn(FFMPEG, args, { windowsHide: true });
  const sess = { key, viewer, proc, dir, lastHit: Date.now(), error: null, tracks: { ...tracks, selected: { audio: a?.index, sub: s?.index ?? null, burn: !!burn, copy } } };
  sessions.set(id, sess);
  let err = '';
  proc.stderr.on('data', (d) => { err = (err + d).slice(-1500); });
  proc.on('close', (code) => { if (code && !sess.stopped) sess.error = err.trim().split('\n').pop() || `ffmpeg exited ${code}`; });

  // Wait for the first segment so hls.js doesn't start on an empty playlist.
  const playlist = path.join(dir, 'stream_live.m3u8');
  for (let i = 0; i < 100; i++) {
    if (sess.error) { stop(id); throw Object.assign(new Error(sess.error), { status: 502 }); }
    if (fs.existsSync(playlist) && fs.readFileSync(playlist, 'utf8').includes('#EXTINF')) return { id, tracks: sess.tracks };
    await new Promise((r) => setTimeout(r, 200));
  }
  stop(id);
  throw Object.assign(new Error('channel did not start within 20s'), { status: 504 });
}

const TYPES = { '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.vtt': 'text/vtt', '.m4s': 'video/iso.segment', '.mp4': 'video/mp4' };
export function serve(res, id, file) {
  const s = sessions.get(id);
  const f = s && path.join(s.dir, path.basename(file));
  if (!s || !fs.existsSync(f)) { res.writeHead(s?.error ? 502 : 404, { 'Content-Type': 'text/plain' }); return res.end(s?.error || 'not found'); }
  s.lastHit = Date.now();
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  fs.createReadStream(f).pipe(res);
}

export function stop(id) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  s.stopped = true;
  s.proc.kill('SIGKILL');
  setTimeout(() => rmQuiet(s.dir), 1000);
}

// The page left the channel: stop in a few seconds unless another player picks the same session up.
export function release(id) {
  const s = sessions.get(id);
  if (s) s.lastHit = Math.min(s.lastHit, Date.now() - IDLE_MS + 4000);
}

// Providers cap connections: one viewer (a player tab) holds one channel at a time, whichever kind of session.
export const stopViewer = (viewer) => { if (viewer) for (const [id, s] of sessions) if (s.viewer === viewer) stop(id); };

export function keepalive(id) { const s = sessions.get(id); if (s) s.lastHit = Date.now(); return !!s; }

export const count = () => sessions.size;

setInterval(() => { for (const [id, s] of sessions) if (Date.now() - s.lastHit > IDLE_MS) stop(id); }, 5000).unref();
