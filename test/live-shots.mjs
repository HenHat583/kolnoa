// Live TV with Hen's real playlist (read only: the same public M3U link his desktop app uses, added to an isolated test
// engine; his own app, account and data are not touched). Screenshots of the channel wall and the TV guide.
//   node test/live-shots.mjs [--root=<checkout>] [--tag=after] [--phone] [--watch] (adds the full-screen player: info card,
//   controls, channel list, browsing; a public iptv-org stream is opened, never Hen's paid provider)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
import { arg, sleep, waitFor, HENS_STATE } from './lib.mjs';

const root = path.resolve(arg('root') || path.join(import.meta.dirname, '..'));
const tag = arg('tag') || 'after';
const phone = process.argv.includes('--phone');
const out = path.join(import.meta.dirname, '.out', 'live-shots'); fs.mkdirSync(out, { recursive: true });
const data = path.join(import.meta.dirname, '.run', 'live-shots-' + tag); fs.rmSync(data, { recursive: true, force: true }); fs.mkdirSync(data, { recursive: true });
const req = createRequire(import.meta.url);
const eng = spawn(process.execPath, [path.join(root, 'server', 'index.js')], { env: { ...process.env, KOLNOA_DATA: data, PORT: '0', HOST: '127.0.0.1', KOLNOA_DIST: path.join(root, 'dist'), KOLNOA_FFMPEG: req('ffmpeg-static'), KOLNOA_FFPROBE: req('ffprobe-static').path, KOLNOA_UPDATE_API: 'http://127.0.0.1:9/none' }, stdio: ['ignore', 'pipe', 'pipe'] });
const base = await new Promise((res) => eng.stdout.on('data', (d) => { const m = /Kolnoa on (http:\/\/localhost:\d+)/.exec(d); if (m) res(m[1].replace('localhost', '127.0.0.1')); }));
const call = async (m, p, b) => (await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) })).json();
try {
  const src = JSON.parse(fs.readFileSync(HENS_STATE, 'utf8')).iptv.sources.find((s) => s.type === 'm3u' && s.enabled && new URL(s.url).hostname === 'iptv-org.github.io');
  if (!src) throw new Error('expected the public iptv-org playlist');
  await call('POST', '/api/iptv/sources', { type: 'm3u', name: src.name, url: src.url });
  const epg = await waitFor(async () => { const e = (await call('GET', '/api/state')).server?.epg; return e && !e.loading && e; }, 120_000, 2000);
  const chans = await call('GET', '/api/iptv/channels');
  console.log(tag, 'channels', chans.length, 'guide', JSON.stringify(epg));
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: phone ? { width: 412, height: 900 } : { width: 1600, height: 900 }, deviceScaleFactor: phone ? 2 : 1 });
  await page.goto(base + '/'); await page.waitForSelector('.profile-tile', { timeout: 15_000 }).then((t) => t.click()).catch(() => {});
  await page.waitForSelector('.nav', { timeout: 15_000 }); await sleep(1500);
  const kan = chans.find((c) => /^Kan 11/.test(c.name)) || chans[0];
  await page.evaluate((h) => { location.hash = h; }, '#/tv?g=__all&ch=' + encodeURIComponent(kan.id)); await page.waitForSelector('.ch-row', { timeout: 20_000 });
  await sleep(9000);
  await page.screenshot({ path: path.join(out, `${tag}-live${phone ? '-phone' : ''}.png`) });
  if (process.argv.includes('--debug')) console.log(await page.evaluate(() => ['.lt-stage', '.lt-stage .preview', '.lt-stage .schedule', '.lt-stage .live-player', '.lt-grid'].map((s) => { const e = document.querySelector(s); if (!e) return s + ' none'; const r = e.getBoundingClientRect(), c = getComputedStyle(e); return `${s} y=${r.y|0} h=${r.height|0} disp=${c.display} gtr=${c.gridTemplateRows}`; }).join('\n') + ' scrollY=' + scrollY));
  await page.screenshot({ path: path.join(out, `${tag}-live-full${phone ? '-phone' : ''}.png`), fullPage: true });
  if (process.argv.includes('--watch')) {
    const sfx = phone ? '-phone' : '';
    // A channel that plays: the first of these whose stream answers (public iptv-org links come and go).
    let watched = null;
    for (const c of [kan, ...chans.filter((x) => x !== kan)].slice(0, 12)) {
      await page.goto(base + '/#/tv/watch?g=__all&ch=' + encodeURIComponent(c.id));
      const ok = await waitFor(() => page.evaluate(() => { const v = document.querySelector('.live-player video'); return v && v.currentTime > 1 && !v.paused; }), 25_000, 500);
      if (ok) { watched = c; break; }
    }
    if (!watched) throw new Error('no public channel played');
    console.log(tag, 'watching', watched.name);
    await page.mouse.move(5, 5); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowDown'); // zap away and back: the info card shows
    await waitFor(() => page.evaluate(() => { const v = document.querySelector('.live-player video'); return v && v.currentTime > 1; }), 25_000, 500);
    await page.waitForSelector('.mini-guide', { timeout: 8000 }).catch(() => {}); await sleep(1200);
    await page.screenshot({ path: path.join(out, `${tag}-watch-info${sfx}.png`) });
    await page.keyboard.press('ArrowRight'); await sleep(1500);
    await page.screenshot({ path: path.join(out, `${tag}-watch-browse${sfx}.png`) });
    await page.keyboard.press('Escape'); await sleep(800);
    await page.mouse.move(700, 420); await sleep(200); await page.mouse.move(720, 430); await sleep(900);
    await page.screenshot({ path: path.join(out, `${tag}-watch-controls${sfx}.png`) });
    await page.mouse.move(5, 5); await sleep(4800);
    await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Enter'); await sleep(2500);
    await page.screenshot({ path: path.join(out, `${tag}-watch-list${sfx}.png`) });
    await page.keyboard.press('Escape'); await sleep(500);
    const live = (await call('GET', '/api/state')).server?.liveSessions;
    console.log(tag, 'live sessions while watching', live);
  }
  await page.goto(base + '/#/tv/guide?g=__all'); await sleep(5000);
  await page.screenshot({ path: path.join(out, `${tag}-guide${phone ? '-phone' : ''}.png`) });
  const progs = await page.locator('.guide-prog:not(.none)').count();
  console.log(tag, 'guide blocks on screen', progs);
  await browser.close();
} finally { eng.kill(); }
