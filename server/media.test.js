import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { PassThrough } from 'node:stream';

const req = createRequire(import.meta.url);
process.env.KOLNOA_FFMPEG ??= req('ffmpeg-static');
process.env.KOLNOA_FFPROBE ??= req('ffprobe-static').path;
const { keyframe, transcode } = await import('./media.js');
const FF = process.env.KOLNOA_FFMPEG, FP = process.env.KOLNOA_FFPROBE;

// Encoded like a BluRay / WEB release: keyframes every 2 s, B-frames, AC3 sound (which the player re-encodes), MKV.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kolnoa-media-'));
const clip = path.join(dir, 'clip.mkv');
const generated = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=20', '-f', 'lavfi', '-i', 'sine=f=440:d=20',
  '-c:v', 'libx264', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-bf', '2', '-c:a', 'ac3', '-y', clip]);
assert.equal(generated.status, 0, `ffmpeg could not generate the test clip: ${generated.error?.message || generated.stderr}`);
const size = fs.statSync(clip).size;
const srv = http.createServer((q, r) => {
  const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = m ? +m[1] : 0, z = m?.[2] ? +m[2] : size - 1;
  r.writeHead(m ? 206 : 200, { 'Accept-Ranges': 'bytes', 'Content-Length': z - a + 1, ...(m ? { 'Content-Range': `bytes ${a}-${z}/${size}` } : {}) });
  fs.createReadStream(clip, { start: a, end: z }).pipe(r);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${srv.address().port}/clip.mkv`;
after(() => { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('a resume in a copied picture starts on its keyframe, sound and picture together', async () => {
  const k = await keyframe(`${url}@9.3`, url, 9.3);
  assert.ok(Math.abs(k - 8) < 0.01, `keyframe before 9.3 s: ${k}`);

  const res = new PassThrough(), chunks = [];
  res.writeHead = () => {};
  res.on('data', (c) => chunks.push(c));
  const done = new Promise((r) => res.on('end', r));
  await transcode({}, res, new URLSearchParams({ url, t: String(k), v: 'copy', a: 'enc' }), {});
  await done;
  const out = path.join(dir, 'out.mp4');
  fs.writeFileSync(out, Buffer.concat(chunks));
  const pts = (s) => spawnSync(FP, ['-v', 'error', '-select_streams', s, '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', out]).stdout.toString()
    .trim().split('\n').map(Number).sort((a, b) => a - b);
  const v = pts('v'), a = pts('a');
  // Started on the keyframe at 8 s (ffmpeg's own seek lands 3/23 s early, on the keyframe at 6 s, unless told otherwise).
  assert.ok(Math.abs(v.length - 12 * 25) <= 3, `${v.length} frames: the cut did not start at 8 s`);
  // The sound starts with the picture and has no hole (accurate seek left seconds of nothing, which browsers close up).
  assert.ok(Math.abs(a[0] - v[0]) < 0.1, `sound starts at ${a[0]}, picture at ${v[0]}`);
  const hole = Math.max(...a.slice(1).map((x, i) => x - a[i]));
  assert.ok(hole < 0.1, `a ${hole.toFixed(2)} s hole in the sound`);
});

test('debrid "failed" 30-second clips are caught by the link, before any player', async () => {
  const { errorClip, alive } = await import('./media.js');
  const tio = 'https://torrentio.strem.fun/resolve/realdebrid/KEY/abc/null/0/Show.S02E04.mkv';
  // Torrentio's own clips (addon/crates/addon/src/providers/static_videos.rs), sizes as measured.
  for (const n of ['downloading_v3', 'download_failed_v3', 'failed_access_v3', 'failed_unavailable_v1', 'limits_exceeded_v2', 'blocked_access_v2'])
    assert.equal(errorClip(tio, `https://torrentio.strem.fun/videos/${n}.mp4`, 150_000, 'video/mp4'), true, n);
  assert.equal(errorClip(tio, 'https://x.download.real-debrid.com/d/ABC/Show.S02E04.1080p.mkv', 2.4e9, 'video/x-matroska'), false);
  assert.equal(errorClip(tio, 'https://x.download.real-debrid.com/d/ABC/Show.S02E04.1080p.mkv', 140_000, 'video/x-matroska'), true); // resolved, but tiny
  assert.equal(errorClip('https://addon.example/static/trailer.mp4', null, 3e6, 'video/mp4'), false); // not debrid: a short video is fine
  assert.equal(errorClip('https://a.example/anime/output.m3u8', null, 900, 'application/vnd.apple.mpegurl'), false);
  // alive() says dead (clip) for a debrid link that redirects to one.
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/resolve/')) { res.writeHead(302, { Location: '/videos/download_failed_v3.mp4' }); return res.end(); }
    res.writeHead(206, { 'content-type': 'video/mp4', 'content-range': 'bytes 0-9/133138', 'content-length': '10' }); res.end('0123456789');
  }).listen(0);
  try {
    const r = await alive(`http://127.0.0.1:${srv.address().port}/resolve/realdebrid/KEY/abc`, {});
    assert.equal(r.ok, false); assert.equal(r.clip, true);
  } finally { srv.close(); }
});
