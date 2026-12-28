// Fake IPTV provider + Stremio addon for end-to-end tests. Nothing here touches the internet.
//   /list.m3u             two live channels with M3U "shift" catch-up (?utc=&lutc=) and an XMLTV guide (/epg.xml)
//   /list2.m3u            a second playlist ("Second 1/2", group "Second list") with its own guide (/epg2.xml), for multi-source tests
//   /addon/manifest.json  catalog + meta + streams + subtitles for a test movie (ktm1) and series (kts1)
//                         streams: a debrid error clip on ktm1, a broken link, then a good one
//                         ktm3 "Languages": two audio tracks (eng, heb) + an embedded English subtitle flagged default,
//                         addon subtitles English first, then Hebrew tagged 'Hebrew' (the profile wants 'heb')
//   /slow/manifest.json   same, but a source that never answers comes first (the 90 s start budget)
// URLs inside answers use the request's Host, so an Android emulator reaching us as 10.0.2.2 gets working links.
// Live segment k (2 s) of absolute time k*2s is file k % N of a pre-rendered 10 min loop with a burnt-in clock.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { CUES, cueStart, cueEnd } from './cues.mjs';

const PORT = +(process.env.FAKE_PORT || 8901), SEG = 2;
const DIR = path.join(import.meta.dirname, '.cache', 'fake');
const FF = createRequire(import.meta.url)('ffmpeg-static');
const ff = (...args) => execFileSync(FF, ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
const label = (t) => `drawtext=fontfile=C\\:/Windows/Fonts/arial.ttf:text='${t}':fontsize=40:fontcolor=white:x=(w-tw)/2:y=(h-th)/2`;

if (!fs.existsSync(path.join(DIR, 'seg299.ts'))) {
  fs.mkdirSync(DIR, { recursive: true });
  console.log('rendering test media (once)…');
  ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440',
    '-t', '600', '-vf', "drawtext=fontfile=C\\:/Windows/Fonts/arial.ttf:text='%{pts\\:hms}':fontsize=48:fontcolor=white:box=1:boxcolor=black@0.6:x=20:y=20",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-c:a', 'aac',
    '-f', 'hls', '-hls_time', String(SEG), '-hls_list_size', '0', '-hls_segment_filename', path.join(DIR, 'seg%d.ts'), path.join(DIR, 'index.m3u8'));
  ff('-i', path.join(DIR, 'index.m3u8'), '-t', '120', '-c', 'copy', '-movflags', '+faststart', path.join(DIR, 'good.mp4'));
  ff('-f', 'lavfi', '-i', 'color=c=0x2a2350:s=300x450', '-frames:v', '1', '-vf', label('TEST'), path.join(DIR, 'poster.png'));
  ff('-f', 'lavfi', '-i', 'color=c=0x1d3b4f:s=1280x720', '-frames:v', '1', '-vf', label('Kolnoa test'), path.join(DIR, 'bg.png'));
}
const N = fs.readdirSync(DIR).filter((f) => /^seg\d+\.ts$/.test(f)).length;
if (!fs.existsSync(path.join(DIR, 'unavailable.mp4'))) {
  ff('-f', 'lavfi', '-i', 'color=c=orange:s=640x360:d=30', '-vf', label('Unavailable'), '-c:v', 'libx264', '-movflags', '+faststart', path.join(DIR, 'unavailable.mp4'));
}

const playlist = (from, to, vod) => {
  let out = `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:${SEG}\n#EXT-X-MEDIA-SEQUENCE:${from}\n${vod ? '#EXT-X-PLAYLIST-TYPE:VOD\n' : ''}`;
  for (let k = from; k <= to; k++) out += `${k % N === 0 && k !== from ? '#EXT-X-DISCONTINUITY\n' : ''}#EXTINF:${SEG}.000,\nseg/${k}.ts\n`;
  return out + (vod ? '#EXT-X-ENDLIST\n' : '');
};
const pad = (n) => String(n).padStart(2, '0');
const xt = (ms) => { const d = new Date(ms + 3 * 3600e3); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00 +0300`; };

// Hebrew subtitles in windows-1255, the legacy codepage real Israeli subtitle files still use.
const cp1255 = (s) => Buffer.from([...s].map((c) => { const u = c.codePointAt(0); return u >= 0x5d0 && u <= 0x5ea ? u - 0x5d0 + 0xe0 : u < 128 ? u : 63; }));
const srtTime = (s) => { const ms = Math.round(s * 1000); return `00:${pad(Math.floor(ms / 60000))}:${pad(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`; };
// Two ways Hebrew subtitle files are typed, both shown on screen as "שלום עולם." etc. with the punctuation on the left:
//   REVERSED, like most real files (Qsubs, Ktuvit…): typed for left-to-right players, punctuation at the start of the
//   line, dialogue dash at the end (Test Movie);  TYPED_RTL: plain logical order (Subtitle check movie).
const REVERSED = ['.שלום עולם', '?שלום, מה שלומך', '!שלום עולם, זה עובד', '...שלום, רגע', '!?שלום, באמת', '?שלום, אתה בא -\n.כן, אני בא -'];
const TYPED_RTL = ['שלום עולם.', 'שלום, מה שלומך?', 'שלום עולם, זה עובד!', 'שלום, רגע...', 'שלום, באמת?!', '- שלום, אתה בא?\n- כן, אני בא.'];
const srt = (heb, late = 0) => Array.from({ length: CUES }, (_, i) => `${i + 1}\n${srtTime(cueStart(i) + late)} --> ${srtTime(cueEnd(i) + late)}\nKolnoa test subtitle ${i + 1}\n${heb[i % heb.length]}\n`).join('\n');
const SRT = srt(REVERSED), SRT_RTL = srt(TYPED_RTL);
const ENG_SRT = Array.from({ length: CUES }, (_, i) => `${i + 1}\n${srtTime(cueStart(i))} --> ${srtTime(cueEnd(i))}\nEnglish test subtitle ${i + 1}\n`).join('\n');
// Languages (ktm3): the test clip with a second audio track (880 Hz, Hebrew) and an embedded English subtitle flagged default.
// Rebuilt when the English cues change (cues.mjs), not only when missing: a stale clip would make the sync tests fail.
if (!fs.existsSync(path.join(DIR, 'multi.mp4')) || !fs.existsSync(path.join(DIR, 'eng.srt')) || fs.readFileSync(path.join(DIR, 'eng.srt'), 'utf8') !== ENG_SRT) {
  fs.writeFileSync(path.join(DIR, 'eng.srt'), ENG_SRT);
  ff('-i', path.join(DIR, 'good.mp4'), '-f', 'lavfi', '-t', '120', '-i', 'sine=frequency=880', '-i', path.join(DIR, 'eng.srt'),
    '-map', '0:v', '-map', '0:a', '-map', '1:a', '-map', '2:s', '-c:v', 'copy', '-c:a', 'aac', '-c:s', 'mov_text',
    '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=heb', '-metadata:s:s:0', 'language=eng', '-disposition:s:0', 'default',
    '-movflags', '+faststart', path.join(DIR, 'multi.mp4'));
}

// The same clip as MKV: the player transcodes it, so a seek reloads the stream.
if (!fs.existsSync(path.join(DIR, 'good.mkv'))) ff('-i', path.join(DIR, 'good.mp4'), '-c', 'copy', path.join(DIR, 'good.mkv'));

const GH_SETUP = Buffer.alloc(2_000_000, 'kolnoa fake installer ');
// Fargo sync test (ktf1), built on request from the subtitle files test/subsync-real.mjs fetched: a black video as long as
// the episode carrying a BluRay English file as its own track, and an HDTV Hebrew file from the addon. The HDTV copy cut
// the ad breaks elsewhere, so the Hebrew drifts further off at each break and the player has to follow.
function fargo() {
  const src = path.join(DIR, '..', 'fargo'), out = path.join(DIR, 'fargo.mp4');
  const he = JSON.parse(fs.readFileSync(path.join(src, 'he-1x01.json'))), en = JSON.parse(fs.readFileSync(path.join(src, 'en-1x01.json')));
  const h = he.find((x) => /HDTV\.x264-REMARKABLE/.test(x.id)) || he.find((x) => /HDTV/.test(x.id)) || he[0];
  const e = en.find((x) => x.id === '5980994') || en[0];
  const ts = (t) => new Date(Math.max(0, t) * 1000).toISOString().slice(11, 23).replace('.', ',');
  const toSrt = (cues) => cues.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.text}\n`).join('\n');
  fs.writeFileSync(path.join(DIR, 'fargo-he.srt'), toSrt(h.cues));
  fs.writeFileSync(path.join(DIR, 'fargo-en.srt'), toSrt(e.cues));
  const duration = Math.ceil(Math.max(e.cues.at(-1).end, h.cues.at(-1).end) + 30);
  if (!fs.existsSync(out)) ff('-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=2', '-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-i', path.join(DIR, 'fargo-en.srt'),
    '-t', String(duration), '-map', '0:v', '-map', '1:a', '-map', '2:s', '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-g', '20',
    '-c:a', 'aac', '-b:a', '16k', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-movflags', '+faststart', out);
  return { hebrew: h.id, english: e.id, duration };
}

const movie = (B, id = 'ktm1', name = 'Test Movie') => ({ id, type: 'movie', name, poster: `${B}/poster.png`, background: `${B}/bg.png`, description: 'A two-minute test pattern.', releaseInfo: '2026', runtime: '2 min', genres: ['Test'], cast: ['Kolnoa Tester', 'Test Pattern'] });
const series = (B) => ({
  id: 'kts1', type: 'series', name: 'Test Series', poster: `${B}/poster.png`, background: `${B}/bg.png`, description: 'Three short test episodes.', releaseInfo: '2026', genres: ['Test'],
  videos: [1, 2, 3].map((e) => ({ id: `kts1:1:${e}`, title: `Episode ${e}`, season: 1, episode: e, released: '2026-01-0' + e + 'T00:00:00.000Z' })),
});
const manifest = (slow) => ({
  id: slow ? 'kolnoa.test.slow' : 'kolnoa.test', version: '1.0.0', name: slow ? 'Kolnoa Test (slow)' : 'Kolnoa Test',
  resources: ['catalog', 'meta', 'stream', 'subtitles'], types: ['movie', 'series'], idPrefixes: ['kt'],
  catalogs: [{ type: 'movie', id: 'kt-movies', name: 'Test movies' }, { type: 'series', id: 'kt-series', name: 'Test series' }],
});
const streams = (B, slow, id) => id === 'ktf1' ? [{ name: 'Test\nFargo', title: 'Fargo.Sync.Test.mp4', url: `${B}/fargo.mp4`, behaviorHints: { filename: 'Fargo.Sync.Test.mp4' } }]
  : id === 'ktm3' ? [{ name: 'Test\nMulti', title: 'Multi.Lang.mp4', url: `${B}/multi.mp4`, behaviorHints: { filename: 'Multi.Lang.mp4' } }] : [
  ...(slow ? [{ name: 'Test\nHANG', title: 'never answers', url: `${B}/hang.mp4` }] : []),
  ...(id === 'ktm1' ? [{ name: 'Test Debrid', title: 'error clip', url: `${B}/unavailable.mp4` }] : []),
  { name: 'Test\n404', title: 'broken link', url: `${B}/missing.mp4` },
  { name: 'Test\n360p', title: 'Good.Test.360p.mp4\n💾 4 MB', url: `${B}/good.mp4`, behaviorHints: { bingeGroup: 'kolnoa-test-good', filename: 'Good.Test.360p.mp4' } },
];

const sendFile = (req, res, f, type) => {
  const size = fs.statSync(f).size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  const start = m ? +m[1] || 0 : 0, end = m && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  res.writeHead(m ? 206 : 200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(m ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
  fs.createReadStream(f, { start, end }).pipe(res);
};
const json = (res, o) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const B = `http://${req.headers.host || `127.0.0.1:${PORT}`}`;
  const now = Date.now();
  let m;
  if (u.pathname === '/list.m3u') {
    const ch = (n) => `#EXTINF:-1 tvg-id="kt${n}" tvg-name="Kolnoa Test ${n}" group-title="Kolnoa test" catchup="shift" catchup-days="3",Kolnoa Test ${n}\n${B}/live${n}.m3u8\n`;
    res.end(`#EXTM3U url-tvg="${B}/epg.xml"\n${ch(1)}${ch(2)}`);
  } else if (u.pathname === '/list2.m3u') {
    const ch = (n) => `#EXTINF:-1 tvg-id="ks${n}" group-title="Second list" catchup="shift" catchup-days="3",Second ${n}\n${B}/live${n}.m3u8\n`;
    setTimeout(() => res.end(`#EXTM3U url-tvg="${B}/epg2.xml"\n${ch(1)}${ch(2)}`), +u.searchParams.get('wait') || 0); // ?wait=ms: a slow provider
  } else if (u.pathname === '/epg.xml' || u.pathname === '/epg2.xml') {
    const [id, name] = u.pathname === '/epg2.xml' ? ['ks', 'Second'] : ['kt', 'Kolnoa Test'];
    const half = 30 * 60e3, base = Math.floor(now / half) * half;
    let x = '<?xml version="1.0"?><tv>';
    for (const c of [1, 2]) {
      x += `<channel id="${id}${c}"><display-name>${name} ${c}</display-name></channel>`;
      for (let t = base - 48 * half; t < base + 48 * half; t += half) x += `<programme start="${xt(t)}" stop="${xt(t + half)}" channel="${id}${c}"><title>Show ${c}-${new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</title></programme>`;
    }
    res.end(x + '</tv>');
  } else if (/^\/live[12]?\.m3u8$/.test(u.pathname)) {
    const n = Math.floor(now / 1000 / SEG);
    const utc = +u.searchParams.get('utc');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    if (utc) {
      const lutc = +u.searchParams.get('lutc') || now / 1000;
      console.log(`catchup ${u.pathname} utc=${new Date(utc * 1000).toISOString()}`);
      res.end(playlist(Math.floor(utc / SEG), Math.min(n, Math.floor(lutc / SEG)), true));
    } else res.end(playlist(n - 5, n, false));
  } else if ((m = u.pathname.match(/^\/seg\/(\d+)\.ts$/))) {
    res.setHeader('Content-Type', 'video/mp2t');
    fs.createReadStream(path.join(DIR, `seg${+m[1] % N}.ts`)).pipe(res);
  } else if (u.pathname === '/poster.png' || u.pathname === '/bg.png') {
    sendFile(req, res, path.join(DIR, u.pathname.slice(1)), 'image/png');
  } else if ((m = u.pathname.match(/^\/(addon|slow)\/(.+)\.json$/))) {
    const slow = m[1] === 'slow';
    const [resource, type, id] = m[2].split('/').map(decodeURIComponent);
    if (resource === 'manifest') return json(res, manifest(slow));
    if (resource === 'catalog') return json(res, { metas: type === 'movie' ? [movie(B), movie(B, 'ktm2', 'Subtitle check'), movie(B, 'ktm3', 'Languages')] : [series(B)] });
    if (resource === 'meta') return json(res, { meta: id === 'ktm1' ? movie(B) : id === 'ktm2' ? movie(B, 'ktm2', 'Subtitle check') : id === 'ktm3' ? movie(B, 'ktm3', 'Languages') : id === 'ktf1' ? movie(B, 'ktf1', 'Fargo sync test') : id === 'kts1' ? series(B) : null });
    if (resource === 'stream') return json(res, { streams: streams(B, slow, id) });
    if (resource === 'subtitles' && id === 'ktf1') return json(res, { subtitles: [{ id: 'kt-fargo-he', url: `${B}/subs/fargo-he.srt`, lang: 'heb' }] });
    if (resource === 'subtitles' && id === 'ktm3') return json(res, { subtitles: [{ id: 'kt-en', url: `${B}/subs/en.srt`, lang: 'eng' }, { id: 'kt-he', url: `${B}/subs/he.srt?late=2`, lang: 'Hebrew' }] }); // 2 s late: the player syncs it to the embedded English
    if (resource === 'subtitles') return json(res, { subtitles: [{ id: 'kt-he', url: `${B}/subs/${id === 'ktm2' ? 'he-rtl' : 'he'}.srt`, lang: 'heb' }] });
    res.statusCode = 404; res.end();
  } else if (u.pathname === '/subs/he.srt' || u.pathname === '/subs/he-rtl.srt') {
    res.setHeader('Content-Type', 'application/x-subrip');
    // Test Movie: windows-1255 (old Israeli files); Subtitle check: UTF-8, like OpenSubtitles serves them.
    res.end(u.pathname.endsWith('rtl.srt') ? Buffer.from(SRT_RTL, 'utf8') : cp1255(u.searchParams.get('late') ? srt(REVERSED, +u.searchParams.get('late')) : SRT));
  } else if (u.pathname === '/subs/en.srt') {
    res.setHeader('Content-Type', 'application/x-subrip');
    res.end(ENG_SRT);
  } else if (u.pathname === '/gh/latest') {
    // A fake GitHub "latest release" for the in-app updater (the engine is started with KOLNOA_UPDATE_API pointing here).
    json(res, { tag_name: 'v99.0.0', body: '## Kolnoa 99\n- גרסה מזויפת לבדיקת העדכון.\n- Fake release for the update test.', html_url: `${B}/gh/page`, assets: [
      { name: 'Kolnoa-Setup-99.0.0.exe', size: GH_SETUP.length, browser_download_url: `${B}/gh/setup.exe` },
      // The Android app only offers a release that has its APK (it is never installed by the tests).
      { name: 'Kolnoa-TV-99.0.0.apk', size: GH_SETUP.length, browser_download_url: `${B}/gh/setup.exe` },
      { name: 'Kolnoa-Mobile-99.0.0.apk', size: GH_SETUP.length, browser_download_url: `${B}/gh/setup.exe` },
      { name: 'SHA256SUMS.txt', size: 100, browser_download_url: `${B}/gh/SHA256SUMS.txt` },
    ] });
  } else if (u.pathname === '/gh/setup.exe') {
    res.end(GH_SETUP);
  } else if (u.pathname === '/gh/SHA256SUMS.txt') {
    res.end(`${createHash('sha256').update(GH_SETUP).digest('hex')} *Kolnoa-Setup-99.0.0.exe\n`);
  } else if (u.pathname === '/fargo/build') {
    json(res, fargo());
  } else if (u.pathname === '/fargo.mp4') {
    sendFile(req, res, path.join(DIR, 'fargo.mp4'), 'video/mp4');
  } else if (u.pathname === '/subs/fargo-he.srt') {
    res.setHeader('Content-Type', 'application/x-subrip');
    res.end(fs.readFileSync(path.join(DIR, 'fargo-he.srt')));
  } else if (u.pathname === '/multi.mp4') {
    sendFile(req, res, path.join(DIR, 'multi.mp4'), 'video/mp4');
  } else if (u.pathname === '/hang.mp4') {
    console.log('hang requested'); // never answers
  } else if (u.pathname === '/good.mkv') {
    sendFile(req, res, path.join(DIR, 'good.mkv'), 'video/x-matroska');
  } else if (u.pathname === '/unavailable.mp4') {
    console.log(req.headers.range === 'bytes=0-65535' ? 'clip: preflight' : 'clip: playback');
    sendFile(req, res, path.join(DIR, 'unavailable.mp4'), 'video/mp4');
  } else if (u.pathname === '/good.mp4') {
    sendFile(req, res, path.join(DIR, 'good.mp4'), 'video/mp4');
  } else { res.statusCode = 404; res.end(); }
}).listen(PORT, '127.0.0.1', () => console.log(`fake provider on http://127.0.0.1:${PORT} (${N} segments)`));
