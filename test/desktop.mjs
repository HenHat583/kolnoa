// Desktop end-to-end suite: the web UI against an isolated engine in Chrome (default), or the packaged
// Electron app with its own user-data folder (--electron[=path\to\Kolnoa.exe]). Fake provider only.
//   node test/desktop.mjs            node test/desktop.mjs --electron            add --slow for the 90 s source budget
import { chromium, _electron } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, RUN, args, arg, sleep, waitFor, provider, providerLog, engine, seed, api, testerId, report, assert } from './lib.mjs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ELECTRON = typeof arg('electron') === 'string' ? arg('electron') : [path.join(ROOT, 'build-out', 'win-unpacked', 'Kolnoa.exe'), path.join(ROOT, 'release', 'win-unpacked', 'Kolnoa.exe')].find(fs.existsSync);
const electron = args.has('--electron') || !!arg('electron');
const slow = args.has('--slow');
const r = report(electron ? 'desktop-electron' : 'desktop-web');

await provider();
let page, base, close;
const errors = [];
if (electron) {
  assert(ELECTRON, 'no packaged app: run `npx electron-builder --win --dir --config.directories.output=build-out`');
  const eud = path.join(RUN, 'electron');
  fs.rmSync(eud, { recursive: true, force: true });
  // A state file of its own stops the first-run import of Desktop\kolnoa\data (the user's real profiles and playlists).
  fs.mkdirSync(path.join(eud, 'data'), { recursive: true });
  fs.writeFileSync(path.join(eud, 'data', 'state.json'), '{"addons":[]}');
  const app = await _electron.launch({ executablePath: ELECTRON, args: ['--user-data-dir=' + eud] });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  base = new URL(page.url()).origin;
  close = () => app.close();
  console.log(`electron ${await app.evaluate(({ app }) => app.getVersion())} → ${base}`);
} else {
  const e = await engine('desktop');
  base = e.base;
  const browser = await chromium.launch({ executablePath: CHROME, headless: !args.has('--headed'), args: ['--autoplay-policy=no-user-gesture-required'] });
  page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  close = () => browser.close();
  console.log(`engine → ${base}`);
}
page.on('pageerror', (e) => errors.push(e.message));
const call = api(base);
const shot = (name) => page.screenshot({ path: path.join(r.dir, name + '.png') }).catch(() => {});
const video = (sel) => page.evaluate((sel) => {
  const v = document.querySelector(sel);
  return v && { t: +v.currentTime.toFixed(1), paused: v.paused, w: v.videoWidth, rs: v.readyState, src: v.currentSrc || v.src, err: v.error?.message };
}, sel);
const advancing = async (sel, ms = 30_000) => {
  const a = await waitFor(async () => { const v = await video(sel); return v && v.w > 0 && v.t > 0.5 && v; }, ms);
  if (!a) return null;
  await sleep(2000);
  const b = await video(sel);
  return b.t > a.t ? b : null;
};

await r.step('seed test world', async () => {
  const st = await seed(base, { addon: slow ? 'slow' : 'addon' });
  const pid = st.profiles.find((p) => p.name === 'Tester').id;
  await call('PUT', `/api/p/${pid}/settings`, { subtitlesLanguage: 'heb' });
  return `${st.iptvSources.length} playlist, profile ${pid}`;
});

await r.step('profile picker → home', async () => {
  await page.goto(base + '/');
  await page.locator('.profile-tile', { hasText: 'Tester' }).click({ timeout: 15_000 });
  await page.waitForSelector('.nav', { timeout: 10_000 });
  await page.waitForSelector('text=Test movies', { timeout: 15_000 });
  await shot('01-home');
  return (await page.locator('.nav-item').allInnerTexts()).map((s) => s.trim()).filter(Boolean).join(', ');
});

await r.step('movie: automatic source', async () => {
  await page.goto(base + '/#/detail/movie/ktm1');
  await page.locator('a.btn.primary.big').first().click({ timeout: 15_000 });
  const t0 = Date.now();
  const v = await waitFor(async () => { const v = await video('.player video'); return v?.src.includes('good.mp4') && v.t > 1 && v; }, slow ? 130_000 : 40_000);
  const secs = ((Date.now() - t0) / 1000).toFixed(1); // before the screenshot, which can take a while with video running
  await shot('02-movie');
  assert(v, `good source never played: ${JSON.stringify(await video('.player video'))} status=${await page.locator('.source-status').innerText().catch(() => '-')}`);
  return `good source playing ${secs} s after Play`;
});

await r.step('movie: Hebrew subtitles (windows-1255) shown automatically', async () => {
  const txt = await waitFor(async () => { const t = await page.locator('.subtitles').innerText().catch(() => ''); return /שלום/.test(t) && t; }, 20_000);
  await shot('03-subtitles');
  assert(txt, 'no Hebrew subtitle text on screen');
  return txt.replace(/\n/g, ' / ');
});

await r.step('movie: Source menu lists every source', async () => {
  await page.mouse.move(700, 400); await sleep(300);
  await page.getByRole('button', { name: /Source/ }).click();
  const items = await page.locator('.source-menu .item').allInnerTexts();
  await shot('04-source-menu');
  await page.keyboard.press('Escape');
  assert(items.length >= 2, `menu has ${items.length} items`);
  return items.map((s) => s.split('\n')[0]).join(' | ');
});

await r.step('movie: picture mode (Fill) applies to the video', async () => {
  await page.mouse.move(700, 400); await sleep(300);
  await page.getByRole('button', { name: 'Speed and picture' }).click();
  await page.locator('.menu .item', { hasText: 'Fill (crop)' }).click();
  const fit = await page.evaluate(() => getComputedStyle(document.querySelector('.player video')).objectFit);
  await page.keyboard.press('z'); await page.keyboard.press('z'); // cycles back to Fit
  const back = await page.evaluate(() => getComputedStyle(document.querySelector('.player video')).objectFit);
  assert(fit === 'cover' && back === 'contain', `object-fit ${fit} → ${back}`);
  return 'Fill → cover, Z Z → contain';
});

await r.step('movie: progress saved to continue watching', async () => {
  await page.evaluate(() => { const v = document.querySelector('.player video'); v.currentTime = 40; });
  await sleep(12_000);
  await page.goto(base + '/#/');
  const st = await call('GET', '/api/state?profile=' + await testerId(call));
  const it = st.profileData?.library?.ktm1;
  assert(it?.state?.timeOffset > 30, `library state: ${JSON.stringify(it?.state)}`);
  return `timeOffset ${Math.round(it.state.timeOffset)} s`;
});

await r.step('series: episode ends → next episode starts', async () => {
  await page.goto(base + '/#/player?type=series&id=kts1&video=' + encodeURIComponent('kts1:1:1'));
  const v = await advancing('.player video', slow ? 130_000 : 40_000);
  assert(v, 'episode 1 did not play');
  await page.evaluate(() => { const v = document.querySelector('.player video'); v.currentTime = v.duration - 3; });
  const hash = await waitFor(async () => { const h = decodeURIComponent(await page.evaluate(() => location.hash)); return h.includes('kts1:1:2') && h; }, 20_000);
  assert(hash, 'still on episode 1: ' + decodeURIComponent(await page.evaluate(() => location.hash)));
  const v2 = await advancing('.player video', 40_000);
  await shot('05-next-episode');
  assert(v2, 'episode 2 did not play');
  return 'S1E2 playing';
});

let ch1;
await r.step('live: channel list and first frame', async () => {
  ch1 = (await call('GET', '/api/iptv/channels'))[0].id;
  await page.goto(base + '/#/tv?g=__all');
  await page.waitForSelector('.ch-row', { timeout: 20_000 });
  const rows = await page.locator('.ch-row').count();
  await page.goto(base + '/#/tv/watch?g=__all&ch=' + encodeURIComponent(ch1));
  const t0 = Date.now();
  const v = await advancing('.live-player video', 30_000);
  await shot('06-live');
  assert(v && v.w === 640, `live video: ${JSON.stringify(await video('.live-player video'))}`);
  return `${rows} channels, first frame + advancing after ${((Date.now() - t0) / 1000).toFixed(1)} s`;
});

await r.step('live: pause, resume behind live, back to live', async () => {
  await page.mouse.move(700, 400);
  await page.keyboard.press('Space'); await sleep(8000); await page.keyboard.press('Space'); await sleep(2500);
  const behind = await page.locator('.behind-label').innerText().catch(() => '');
  await shot('07-behind');
  assert(behind, 'no "behind live" label after an 8 s pause');
  await page.mouse.move(650, 420); await sleep(300);
  await page.getByRole('button', { name: 'Jump to live' }).click();
  const live = await waitFor(async () => !(await page.locator('.live-badge.behind').count()), 15_000);
  assert(live, 'did not return to live');
  return `paused → ${behind} → live`;
});

await r.step('live: seek to programme start uses provider catch-up', async () => {
  const before = (providerLog().match(/catchup/g) || []).length;
  // Seek back to the programme start; a seek made while the player is still settling can be dropped, so try twice.
  let used = false;
  for (let i = 0; i < 2 && !used; i++) {
    await page.mouse.move(700, 400 + i * 10); await sleep(300);
    await page.evaluate(() => {
      const r = document.querySelector('.seek.dvr input');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(r, +r.min + 60); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    used = await waitFor(async () => (providerLog().match(/catchup/g) || []).length > before, 15_000);
  }
  const v = await advancing('.live-player video', 30_000);
  await shot('08-catchup');
  assert(used, 'provider never got a catch-up request');
  assert(v, 'catch-up did not play');
  return 'catch-up playing';
});

await r.step('recording: record 20 s of a live channel, stop', async () => {
  const now = Date.now();
  const rec = await call('POST', '/api/recordings', { ch: ch1, title: 'Test recording', start: now, end: now + 600_000 });
  await sleep(20_000);
  await call('POST', `/api/recordings/${rec.id}/stop`); // recordings keep 3 min of padding unless stopped
  const done = await waitFor(async () => (await call('GET', '/api/recordings')).find((x) => x.id === rec.id && x.status === 'done'), 30_000, 2000);
  assert(done, 'recording not done: ' + JSON.stringify((await call('GET', '/api/recordings')).find((x) => x.id === rec.id)));
  assert(done.bytes > 100_000, `only ${done.bytes} bytes`);
  return `${(done.bytes / 1e6).toFixed(1)} MB`;
});

await r.step('settings page', async () => {
  await page.goto(base + '/#/settings');
  await page.waitForSelector('text=Stremio', { timeout: 10_000 });
  await shot('09-settings');
});

await r.step('no uncaught page errors', async () => { assert(!errors.length, errors.slice(0, 5).join(' | ')); });
await close();
r.done();
