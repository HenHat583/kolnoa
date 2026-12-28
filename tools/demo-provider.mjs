// Demo IPTV provider + Stremio addon for README screenshots: invented channels, guide, movies and artwork, all generated
// here (no real brands, nothing from the internet). Same URLs as test/fake-provider.mjs, so test/lib.mjs `seed()` works:
//   FAKE_PORT=9001 node tools/demo-provider.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const PORT = +(process.env.FAKE_PORT || 8901), SEG = 2;
const DIR = path.join(import.meta.dirname, '..', 'test', '.cache', 'demo');
const FF = createRequire(import.meta.url)('ffmpeg-static');
// Run from the app's font folder: drawtext takes a relative font path (a Windows drive letter breaks its option parsing).
const FONTS = path.join(import.meta.dirname, '..', 'android-native', 'app', 'src', 'main', 'res', 'font');
const ff = (...a) => execFileSync(FF, ['-y', '-hide_banner', '-loglevel', 'error', ...a], { cwd: FONTS, stdio: ['ignore', 'ignore', 'inherit'] });
const text = (t, size, y = '(h-th)/2', font = 'google_sans_bold.ttf', color = 'white') => `drawtext=fontfile=${font}:text='${t.replace(/'/g, '’')}':fontsize=${size}:fontcolor=${color}:x=(w-tw)/2:y=${y}`;

const CHANNELS = [
  ['News', 'Kolnoa News', 'KN', '0xb91c1c', ['Morning Briefing', 'World Today', 'Business Hour', 'Live Desk', 'Evening Report', 'Night Edition']],
  ['News', 'World Report 24', 'W24', '0x1d4ed8', ['Headlines', 'Global Markets', 'The Interview', 'Weather Watch', 'Tech Now']],
  ['Sports', 'Arena Sport 1', 'A1', '0x15803d', ['Match Day Live', 'Goals & Highlights', 'Basketball Tonight', 'The Locker Room']],
  ['Sports', 'Arena Sport 2', 'A2', '0x0f766e', ['Tennis: Semifinal', 'Cycling: Mountain Stage', 'Motor Weekly', 'Sports Center']],
  ['Movies', 'Cinema One', 'C1', '0x7c3aed', ['The Glass Coast', 'Neon Rain', 'Low Orbit', 'Saltwater']],
  ['Movies', 'Cinema Classics', 'CC', '0x92400e', ['Paper Moons', 'The Long Summer', 'Quiet Engines', 'Kites Over Jaffa']],
  ['Kids', 'Kids Planet', 'KP', '0xdb2777', ['Space Pups', 'Treehouse Tales', 'Robo & Rita', 'Dino Detectives', 'Bedtime Stories']],
  ['Documentary', 'Wild Earth', 'WE', '0x4d7c0f', ['Planet Oceans', 'Into the Desert', 'Big Cats', 'The Great Migration']],
  ['Documentary', 'Science Lab', 'SL', '0x0369a1', ['How It’s Made Today', 'Cosmos Up Close', 'Inventions', 'The Human Body']],
  ['Music', 'Music Hits', 'MH', '0xc2410c', ['Top 40 Countdown', 'Acoustic Sessions', 'Live at the Arena', 'Throwback Hour']],
];
const MOVIES = [
  ['dm1', 'The Glass Coast', '2025', '1h 52m', ['Drama', 'Mystery'], '7.8', '0x0ea5e9', '0x1e1b4b', 'A lighthouse keeper finds letters that were never sent, and follows them along a coast that keeps changing.'],
  ['dm2', 'Neon Rain', '2024', '2h 04m', ['Sci-Fi', 'Thriller'], '7.4', '0xd946ef', '0x0f172a', 'In a city that never sees the sun, a courier carries the one memory everyone wants.'],
  ['dm3', 'Kites Over Jaffa', '2025', '1h 38m', ['Comedy', 'Family'], '8.1', '0xf59e0b', '0x7c2d12', 'Three generations, one rooftop and the windiest summer Jaffa has seen in fifty years.'],
  ['dm4', 'Low Orbit', '2023', '1h 47m', ['Sci-Fi', 'Adventure'], '7.1', '0x22d3ee', '0x082f49', 'The last crew of a dying space station has ninety minutes to decide who goes home.'],
  ['dm5', 'Paper Moons', '2022', '1h 41m', ['Romance'], '6.9', '0xfb7185', '0x4c0519', 'Two rival illustrators share a studio, a deadline and, eventually, a story.'],
  ['dm6', 'Saltwater', '2024', '1h 55m', ['Drama'], '7.6', '0x34d399', '0x022c22', 'A free-diver returns to the island she left, and to the race that broke her family.'],
];
const SERIES = [
  ['ds1', 'Harbor Street', '2024–', ['Drama', 'Crime'], '8.3', '0x60a5fa', '0x172554', 'Everyone on Harbor Street owes someone. A new detective starts collecting.'],
  ['ds2', 'Signal Lost', '2025–', ['Sci-Fi', 'Mystery'], '7.9', '0xa78bfa', '0x1e1b4b', 'A radio astronomer hears a message from her own future, eight minutes at a time.'],
  ['ds3', 'Kitchen Wars', '2023–', ['Reality'], '7.2', '0xf97316', '0x431407', 'Twelve home cooks, one restaurant kitchen, no recipes.'],
];

if (!fs.existsSync(path.join(DIR, 'ready'))) {
  fs.mkdirSync(DIR, { recursive: true });
  console.log('rendering demo media (once)…');
  // A calm moving picture for every channel (2 min loop), with a quiet tone.
  ff('-f', 'lavfi', '-i', 'gradients=s=960x540:r=25:n=4:c0=0x312e81:c1=0x0e7490:c2=0x7c3aed:c3=0x0f172a:speed=0.004', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000',
    '-t', '120', '-filter:a', 'volume=0.05', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '50', '-keyint_min', '50', '-sc_threshold', '0', '-c:a', 'aac',
    '-f', 'hls', '-hls_time', String(SEG), '-hls_list_size', '0', '-hls_segment_filename', path.join(DIR, 'seg%d.ts'), path.join(DIR, 'index.m3u8'));
  CHANNELS.forEach(([, , ab, col], i) => ff('-f', 'lavfi', '-i', `color=c=${col}:s=256x256`, '-frames:v', '1', '-vf', text(ab, ab.length > 2 ? 84 : 110), path.join(DIR, `logo${i + 1}.png`)));
  for (const [id, name, year, , genres, , c0, c1] of [...MOVIES, ...SERIES.map(([id, n, y, g, r, a, b, d]) => [id, n, y, '', g, r, a, b, d])]) {
    const words = name.split(' ');
    const [l1, l2] = words.length > 1 ? [words.slice(0, -1).join(' '), words.at(-1)] : [name, ''];
    const sub = text(`${genres[0].toUpperCase()}  ·  ${year}`, 26, 'h*0.86', 'google_sans_medium.ttf', 'white@0.75');
    ff('-f', 'lavfi', '-i', `gradients=s=600x900:c0=${c0}:c1=${c1}:x0=300:y0=0:x1=300:y1=760:n=2`, '-frames:v', '1',
      '-vf', `${l2 ? `${text(l1, 70, 'h*0.60')},${text(l2.toUpperCase(), 96, 'h*0.60+84')}` : text(l1.toUpperCase(), 96, 'h*0.66')},${sub}`, path.join(DIR, `poster-${id}.png`));
    ff('-f', 'lavfi', '-i', `gradients=s=1280x720:c0=${c1}:c1=${c0}:x0=0:y0=720:x1=1280:y1=0:n=2`, '-frames:v', '1', path.join(DIR, `bg-${id}.png`));
  }
  fs.writeFileSync(path.join(DIR, 'ready'), '');
}
const N = fs.readdirSync(DIR).filter((f) => /^seg\d+\.ts$/.test(f)).length;

const playlist = (from, to, vod) => {
  let out = `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:${SEG}\n#EXT-X-MEDIA-SEQUENCE:${from}\n${vod ? '#EXT-X-PLAYLIST-TYPE:VOD\n' : ''}`;
  for (let k = from; k <= to; k++) out += `${k % N === 0 && k !== from ? '#EXT-X-DISCONTINUITY\n' : ''}#EXTINF:${SEG}.000,\nseg/${k}.ts\n`;
  return out + (vod ? '#EXT-X-ENDLIST\n' : '');
};
const pad = (n) => String(n).padStart(2, '0');
const xt = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00 +0000`; };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const json = (res, o) => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
const movie = (B, [id, name, year, runtime, genres, rating, , , description]) => ({ id, type: 'movie', name, poster: `${B}/img/poster-${id}.png`, background: `${B}/img/bg-${id}.png`, description, releaseInfo: year, runtime, genres, imdbRating: rating });
const series = (B, [id, name, year, genres, rating, , , description]) => ({ id, type: 'series', name, poster: `${B}/img/poster-${id}.png`, background: `${B}/img/bg-${id}.png`, description, releaseInfo: year, genres, imdbRating: rating,
  videos: [1, 2, 3, 4, 5, 6].map((e) => ({ id: `${id}:1:${e}`, title: `Episode ${e}`, season: 1, episode: e, released: `2025-0${e}-01T00:00:00.000Z` })) });

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const B = `http://${req.headers.host || `127.0.0.1:${PORT}`}`;
  const now = Date.now();
  let m;
  if (u.pathname === '/list.m3u') {
    res.end(`#EXTM3U url-tvg="${B}/epg.xml"\n` + CHANNELS.map(([g, name], i) =>
      `#EXTINF:-1 tvg-id="dc${i + 1}" tvg-name="${name}" tvg-logo="${B}/img/logo${i + 1}.png" group-title="${g}" catchup="shift" catchup-days="3",${name}\n${B}/live${i + 1}.m3u8\n`).join(''));
  } else if (u.pathname === '/epg.xml') {
    const half = 30 * 60e3, base = Math.floor(now / half) * half;
    let x = '<?xml version="1.0"?><tv>';
    CHANNELS.forEach(([g, name, , , shows], i) => {
      x += `<channel id="dc${i + 1}"><display-name>${esc(name)}</display-name></channel>`;
      // 30, 60 or 90 minutes per programme, the same every day, so the guide looks like a real schedule
      for (let t = base - 24 * 2 * half, k = 0; t < base + 24 * 2 * half; k++) {
        const len = half * (1 + ((k + i) % 3)), title = shows[(k + i) % shows.length];
        x += `<programme start="${xt(t)}" stop="${xt(t + len)}" channel="dc${i + 1}"><title>${esc(title)}</title><desc>${esc(`${g} on ${name}.`)}</desc></programme>`;
        t += len;
      }
    });
    res.end(x + '</tv>');
  } else if (/^\/live\d+\.m3u8$/.test(u.pathname)) {
    const n = Math.floor(now / 1000 / SEG), utc = +u.searchParams.get('utc');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.end(utc ? playlist(Math.floor(utc / SEG), Math.min(n, Math.floor((+u.searchParams.get('lutc') || now / 1000) / SEG)), true) : playlist(n - 5, n, false));
  } else if (u.pathname === '/vod.m3u8') {
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.end(playlist(0, N - 1, true));
  } else if ((m = u.pathname.match(/^\/seg\/(\d+)\.ts$/))) {
    res.setHeader('Content-Type', 'video/mp2t');
    fs.createReadStream(path.join(DIR, `seg${+m[1] % N}.ts`)).pipe(res);
  } else if ((m = u.pathname.match(/^\/img\/([\w-]+\.png)$/)) && fs.existsSync(path.join(DIR, m[1]))) {
    res.setHeader('Content-Type', 'image/png');
    fs.createReadStream(path.join(DIR, m[1])).pipe(res);
  } else if ((m = u.pathname.match(/^\/addon\/(.+)\.json$/))) {
    const [resource, type, id] = m[1].split('/').map(decodeURIComponent);
    if (resource === 'manifest') return json(res, { id: 'kolnoa.demo', version: '1.0.0', name: 'Kolnoa Demo', description: 'Invented titles for screenshots.',
      resources: ['catalog', 'meta', 'stream'], types: ['movie', 'series'], idPrefixes: ['d'],
      catalogs: [{ type: 'movie', id: 'demo-movies', name: 'New movies' }, { type: 'series', id: 'demo-series', name: 'Popular series' }] });
    if (resource === 'catalog') return json(res, { metas: type === 'movie' ? MOVIES.map((x) => movie(B, x)) : SERIES.map((x) => series(B, x)) });
    if (resource === 'meta') { const mv = MOVIES.find((x) => x[0] === id), sr = SERIES.find((x) => x[0] === id); return json(res, { meta: mv ? movie(B, mv) : sr ? series(B, sr) : null }); }
    if (resource === 'stream') return json(res, { streams: [{ name: 'Demo\n1080p', title: 'Demo stream', url: `${B}/vod.m3u8` }] });
    json(res, {});
  } else { res.statusCode = 404; res.end(); }
}).listen(PORT, () => console.log(`demo provider on http://127.0.0.1:${PORT}`));
