// Desktop end-to-end suite: the web UI against an isolated engine in Chrome (default), or the packaged
// Electron app with its own user-data folder (--electron[=path\to\Kolnoa.exe]). --real uses a read-only copy of the addons.
//   node test/desktop.mjs            node test/desktop.mjs --electron            add --slow for a first source that never answers (10 s budget, then the race)
import { chromium, _electron } from 'playwright-core';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { ROOT, RUN, args, arg, sleep, waitFor, provider, providerLog, engine, seed, addSecond, savedFor, api, testerId, report, assert, REAL_SERIES, REAL_MOVIE, REAL_ANIME, realAddons, realLibrary, PROVIDER } from './lib.mjs';
import { execFileSync } from 'node:child_process';
import { alignPiecewise, retime } from '../server/subsync.js';
import { cueAt } from './cues.mjs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ELECTRON = typeof arg('electron') === 'string' ? arg('electron') : [path.join(ROOT, 'build-out', 'win-unpacked', 'Kolnoa.exe'), path.join(ROOT, 'release', 'win-unpacked', 'Kolnoa.exe')].find(fs.existsSync);
const electron = args.has('--electron') || !!arg('electron');
const slow = args.has('--slow');
const REAL = args.has('--real'); // Hen's real addons and current titles instead of the fake world
const r = report((electron ? 'desktop-electron' : 'desktop-web') + (REAL ? '-real' : ''));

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
  close = async () => {
    await app.close();
    if (REAL) fs.rmSync(eud, { recursive: true, force: true, maxRetries: 4 });
  };
  console.log(`electron ${await app.evaluate(({ app }) => app.getVersion())} → ${base}`);
} else {
  const e = await engine('desktop');
  base = e.base;
  const browser = await chromium.launch({ executablePath: CHROME, headless: !args.has('--headed'), args: ['--autoplay-policy=no-user-gesture-required', '--enable-blink-features=AudioVideoTracks'] /* like the Electron app */ });
  page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  close = async () => {
    await browser.close();
    if (REAL) {
      await e.stop();
      fs.rmSync(e.data, { recursive: true, force: true, maxRetries: 4 });
    }
  };
  console.log(`engine → ${base}`);
}
page.on('pageerror', (e) => errors.push(`${new URL(page.url()).hash.split('?')[0]} ${e.message}`));
const call = api(base);
// Screenshots straight from the browser (CDP): Playwright's page.screenshot can wait out its whole 30 s timeout while a
// video plays, even after the picture is saved.
let cdp;
const shot = async (name) => {
  const file = path.join(r.dir, name + '.png');
  try { cdp ??= await page.context().newCDPSession(page); fs.writeFileSync(file, Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
  catch { await page.screenshot({ path: file, timeout: 5000 }).catch(() => {}); }
};
const video = (sel) => page.evaluate((sel) => {
  const v = document.querySelector(sel);
  return v && { t: +v.currentTime.toFixed(1), paused: v.paused, w: v.videoWidth, rs: v.readyState, src: v.currentSrc || v.src, err: v.error?.message };
}, sel);
// Playing: a picture, and the clock moves on (it was read again after a fixed 2 s; now as soon as it has moved, within 2.5 s).
const advancing = async (sel, ms = 30_000) => {
  const a = await waitFor(async () => { const v = await video(sel); return v && v.w > 0 && v.t > 0.5 && v; }, ms, 100);
  if (!a) return null;
  return waitFor(async () => { const b = await video(sel); return b && b.t > a.t && b; }, 2500, 100);
};

// A subtitle can already have text behind the full-screen loading artwork.
const visibleSubtitle = () => page.evaluate(() => {
  const player = document.querySelector('.player:not(.preview)[data-frame="yes"]');
  const video = player?.querySelector('video');
  if (!video || video.paused || video.readyState < 2 || player.querySelector('.loading-hero')) return '';
  return player.querySelector('.subtitles')?.innerText || '';
});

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

if (REAL) {
  // Every request this run makes to a subtitle addon (Hen's are on daily quotas): counted, reported at the end.
  const subCalls = new Map();
  // keyed per addon (host + a hash of its path: the config in it is never printed)
  page.on('request', (q) => { const u = new URL(q.url()); if (/\/subtitles\/(movie|series)\//.test(u.pathname)) { const k = u.host + '#' + crypto.createHash('sha1').update(u.pathname.split('/subtitles/')[0]).digest('hex').slice(0, 6); subCalls.set(k, (subCalls.get(k) || 0) + 1); } });
  await r.step("real: Hen's addons in place of the fake one; Continue watching has a current series and movie", async () => {
    const n = await realAddons(call);
    await realLibrary(call, await testerId(call));
    await page.goto(base + '/#/'); await page.reload();
    await page.waitForSelector(`.poster:has-text("${REAL_SERIES.name}")`, { timeout: 60_000 });
    await page.locator('.update-card button', { hasText: 'Remind me later' }).click({ timeout: 30_000 }).catch(() => {}); // the fake v99 release
    await sleep(2000); await shot('r1-home');
    return `${n} addons`;
  });
  // Hen's card: the title plays in the card's top (muted, from the resume point), over its backdrop until the first
  // frame, never a black box; Watch grows it into the player on the same <video> (no reload), position carried on.
  const card = async (t) => {
    // From search, like a catalog row (Continue watching goes straight to the details page).
    await page.goto(base + '/#/search?q=' + encodeURIComponent(t.name)); await page.waitForSelector(`.poster[href$="/${t.id}"]`, { timeout: 30_000 });
    const poster = page.locator(`.poster[href$="/${t.id}"]`).first(); // by id: "Jujutsu Kaisen 0" (the film) is found too
    await poster.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await poster.hover(); await sleep(500);
    const t0 = Date.now();
    await poster.click();
    await page.waitForSelector('.pv-body .meta-line', { timeout: 30_000 });
    const bg = await page.waitForFunction(() => { const i = document.querySelector('.pv-media .pv-bg'); return i?.complete && i.naturalWidth > 0; }, null, { timeout: 15_000 }).then(() => true, () => false);
    const kind = t.addon ? 'anime' : t.type;
    await shot(`r2-card-${kind}-start`);
    assert(bg, 'no backdrop in the card while the source loads');
    const v1 = await waitFor(() => page.evaluate(() => {
      const v = document.querySelector('.pv-media .player.preview video');
      if (!v || v.paused || !v.videoWidth || v.currentTime <= 1 || v.closest('.player')?.dataset.frame !== 'yes') return null;
      const url = new URL(v.currentSrc);
      const offset = url.pathname === '/transcode' ? Number(url.searchParams.get('t')) : 0;
      window.__card = v;
      window.__reloads = [];
      for (const event of ['loadstart', 'emptied', 'seeking', 'ended']) v.addEventListener(event, () => window.__reloads.push(event));
      return { t: offset + v.currentTime, offset, muted: v.muted, src: decodeURIComponent(v.currentSrc) };
    }), 120_000, 500);
    assert(v1, 'the title never played in the card');
    if (t.src) assert(t.src.test(v1.src), `not the ${t.addon} stream: ${v1.src.slice(0, 160)}`);
    const first = (Date.now() - t0) / 1000;
    await sleep(3000);
    await shot(`r2-card-${kind}-playing`);
    assert(v1.muted, 'the card plays with sound');
    assert(Math.abs(v1.t - t.at) <= 12, `wrong start or placeholder: ${v1.t.toFixed(1)} s, expected near ${t.at} s`);
    const label = await page.locator('.pv-body .btn.primary').innerText();
    if (t.ep) assert(label.includes('Resume') && label.includes(t.ep), `button says ${label}`);
    const before = await page.evaluate((offset) => [performance.now(), offset + window.__card.currentTime], v1.offset);
    assert(before[1] - v1.t >= 1, 'the preview did not advance before Resume');
    await page.click('.pv-body .btn.primary');
    await page.waitForSelector('.pv.full', { timeout: 5_000 });
    await sleep(3000);
    const v2 = await page.evaluate((offset) => {
      const v = document.querySelector('.player video');
      return { same: v === window.__card, events: window.__reloads, t: offset + v.currentTime, muted: v.muted, paused: v.paused, now: performance.now(), w: v.getBoundingClientRect().width };
    }, v1.offset);
    await shot(`r3-full-${kind}`);
    const wall = (v2.now - before[0]) / 1000, moved = v2.t - before[1];
    assert(v2.same && !v2.events.length, 'Watch changed playback: ' + v2.events.join(', '));
    assert(!v2.paused && !v2.muted, `full screen: paused ${v2.paused}, muted ${v2.muted}`);
    assert(Math.abs(moved - wall) <= 1, `position jumped or stalled: ${before[1].toFixed(1)} → ${v2.t.toFixed(1)} s in ${wall.toFixed(1)} s`);
    assert(v2.w >= 1300, `player is ${v2.w} px wide`);
    const after = await advancing('.player:not(.preview) video', 20_000);
    assert(after, 'stopped after Watch');
    await page.goBack(); await page.waitForSelector('.pv-card', { state: 'detached', timeout: 8_000 });
    // Where it was saved on the way out: the resume point plus what played, not the file's start.
    await sleep(1500);
    const pid = await testerId(call);
    const saved = (await call('GET', `/api/state?profile=${pid}`)).profileData.library[t.id].state.timeOffset;
    assert(Math.abs(saved - (v1.offset + after.t)) <= 1, `saved at ${saved.toFixed(1)} s, left at ${(v1.offset + after.t).toFixed(1)} s`);
    return `saved at ${saved.toFixed(0)} s (resumed from ${t.at}); first frame in the card ${first.toFixed(1)} s after the tap; Watch: same <video>, ${before[1].toFixed(1)} → ${v2.t.toFixed(1)} s in ${wall.toFixed(1)} s`;
  };
  await r.step(`real: ${REAL_SERIES.name} ${REAL_SERIES.ep} plays in the card; Resume continues it full screen`, () => card(REAL_SERIES));
  await r.step(`real: ${REAL_MOVIE.name} plays in the card; Resume continues it full screen`, () => card(REAL_MOVIE));
  await r.step(`real: anime ${REAL_ANIME.name} ${REAL_ANIME.ep}: the automatic source is ${REAL_ANIME.addon}`, () => card(REAL_ANIME));
  await r.step('real: Hebrew subtitles from the subtitle addons, shown automatically', async () => {
    assert(subCalls.size === 0, 'a playback-only step requested addon subtitles');
    const n = await realAddons(call, { subs: true }); // only now: one request per subtitle addon for this run
    await page.goto(base + '/#/search?q=' + encodeURIComponent(REAL_SERIES.name)); await page.reload();
    await page.locator('.poster', { hasText: REAL_SERIES.name }).first().click({ timeout: 30_000 });
    await page.waitForSelector('.pv-body .meta-line', { timeout: 30_000 });
    await page.click('.pv-body .btn.primary', { timeout: 15_000 });
    const txt = await waitFor(async () => { const t = await visibleSubtitle(); return /[\u0590-\u05FF]/.test(t) && t; }, 120_000);
    await shot('r4-subtitles');
    assert(txt, 'no Hebrew subtitle on screen');
    return `${n} addons; ` + txt.split('\n')[0].slice(0, 60);
  });
  await r.step('real: subtitle addons asked once per title (daily quotas)', async () => {
    await sleep(3000);
    const all = [...subCalls].map(([h, n]) => `${h} ${n}`).join(', ');
    const sense = [...subCalls].filter(([h]) => /subsense/.test(h)).reduce((n, [, c]) => n + c, 0);
    assert([...subCalls.values()].every((n) => n <= 1), `repeated: ${all}`);
    return `SubSense addon requests ${sense} (upstream Wyzie requests not visible); all: ${all || 'none'}`;
  });
  await r.step('no uncaught page errors', async () => { assert(!errors.length, errors.slice(0, 5).join(' | ')); });
  await close();
  r.done();
}

// The engine looks for updates a few seconds after start and the app offers what it found in a pop-up.
if (!electron) await r.step('updates: pop-up on start with the notes; "Remind me later" hides it, also after a reload', async () => {
  await page.waitForSelector('.update-popup', { timeout: 25_000 });
  const text = await page.locator('.update-card').innerText();
  assert(/Kolnoa 99\.0\.0/.test(text) && /Fake release/.test(text), text);
  for (const b of ['Update', 'Remind me later', 'Close']) assert(await page.locator('.update-card button', { hasText: b }).count(), `no ${b} button`);
  await shot('01b-update-popup');
  await page.click('.update-card button:has-text("Remind me later")');
  await page.waitForSelector('.update-popup', { state: 'detached', timeout: 5_000 });
  await page.reload(); await page.waitForSelector('.nav', { timeout: 15_000 }); await page.waitForTimeout(1500);
  assert(!(await page.locator('.update-popup').count()), 'the pop-up came back after "Remind me later"');
});

// A poster opens the preview card: the movie plays in it, muted; Watch grows the card into the player and the same
// <video> plays on (no reload); Back closes it; Browse opens the details page.
await r.step('preview card: plays the movie muted; Watch continues it full screen without reloading; Browse opens details', async () => {
  await page.goto(base + '/#/'); await page.waitForSelector('text=Test movies', { timeout: 15_000 });
  await page.locator('.poster', { hasText: 'Test Movie' }).first().hover(); await sleep(900);
  await shot('01a-poster-glow'); // the bloom round the picked-up tile, not cut off at the row's edges
  await page.locator('.poster', { hasText: 'Test Movie' }).first().click();
  await page.waitForSelector('.pv-card', { timeout: 5_000 });
  await page.waitForSelector('.pv-body .meta-line', { timeout: 10_000 });
  const body = await page.locator('.pv-body').innerText();
  assert(/two-minute test pattern/.test(body) && /Starring/.test(body) && /Kolnoa Tester/.test(body) && /Browse/.test(body), body);
  // The moment the picture comes: backdrop -> black -> video (frames a few hundred ms apart).
  await page.waitForFunction(() => { const v = document.querySelector('.pv-media .player.preview video'); return v && v.readyState >= 2 && (v.closest('.player').dataset.frame === 'yes' || (v.style.visibility !== 'hidden' && v.currentTime > 0)); }, null, { timeout: 40_000, polling: 'raf' }).catch(() => {});
  for (const k of ['a', 'b', 'c']) { await page.locator('.pv-media').screenshot({ path: path.join(r.dir, `01b-fade-${k}.png`) }); await sleep(120); }
  const v1 = await waitFor(() => page.evaluate(() => { const v = document.querySelector('.pv-media .player.preview video'); return v && v.currentTime > 1 && { src: v.currentSrc, t: v.currentTime, muted: v.muted }; }), 40_000);
  assert(v1, 'the movie did not play in the card');
  assert(v1.src.endsWith('/good.mp4'), 'the card played the unavailable clip instead of the movie');
  assert(v1.muted, 'the card plays with sound');
  await shot('01c-preview-card');
  await page.evaluate(() => { window.__card = document.querySelector('.pv-media video'); });
  await page.click('.pv-body button:has-text("Watch")');
  for (const k of ['a', 'b', 'c', 'd']) { await page.screenshot({ path: path.join(r.dir, `01d-portal-${k}.png`) }); await sleep(60); } // the portal, mid-way
  await page.waitForSelector('.pv.full', { timeout: 5_000 });
  await sleep(1500);
  const v2 = await page.evaluate(() => { const v = document.querySelector('.player video'); return { same: v === window.__card, src: v.currentSrc, t: v.currentTime, muted: v.muted, paused: v.paused, hash: location.hash }; });
  assert(v2.same && v2.src === v1.src, 'Watch reloaded the movie');
  assert(v2.t >= v1.t && !v2.paused, `not playing on: ${v1.t} → ${v2.t}, paused ${v2.paused}`);
  assert(!v2.muted, 'still muted after Watch');
  assert(/^#\/player\?/.test(v2.hash), `address is ${v2.hash}`);
  await shot('01d-preview-watch');
  await page.goBack();
  await page.waitForSelector('.pv-card', { state: 'detached', timeout: 5_000 });
  await page.waitForSelector('text=Test movies', { timeout: 10_000 });
  await page.locator('.poster', { hasText: 'Test Movie' }).first().click();
  await page.click('.pv-body button:has-text("Browse")', { timeout: 5_000 });
  await page.waitForFunction(() => location.hash.startsWith('#/detail/movie/ktm1') && document.querySelector('.detail') && !document.querySelector('.pv-card'), null, { timeout: 8_000 });
  return `card at ${v1.t.toFixed(1)} s → full screen at ${v2.t.toFixed(1)} s on the same <video>`;
});

await r.step('details page: fits the window, only the episode list scrolls', async () => {
  await page.goto(base + '/#/detail/series/kts1');
  await page.waitForSelector('.detail-side', { timeout: 15_000 });
  await sleep(800);
  // The episode panel at its tallest (a long season) must still end inside the window, with the page's bottom padding.
  const m = await page.evaluate(() => {
    const side = document.querySelector('.detail-side'), detail = document.querySelector('.detail');
    const bottom = side.getBoundingClientRect().top + window.scrollY + parseFloat(getComputedStyle(side).maxHeight) + parseFloat(getComputedStyle(detail).paddingBottom);
    return { bottom: Math.round(bottom), h: innerHeight, scroll: document.scrollingElement.scrollHeight - innerHeight };
  });
  await shot('01b-series-detail');
  assert(m.bottom <= m.h && m.scroll <= 1, `the page would scroll: panel ends at ${m.bottom}px of ${m.h}, page overflows by ${m.scroll}px`);
  return `panel ends at ${m.bottom}px of ${m.h}px, no page scroll`;
});

await r.step('movie: automatic source', async () => {
  const before = providerLog().length;
  await page.goto(base + '/#/detail/movie/ktm1');
  await page.locator('a.btn.primary.big').first().click({ timeout: 15_000 });
  const t0 = Date.now();
  // --slow: the first source never answers; the warmed-up good one takes over after 10 s (it used to be 90 s).
  const v = await waitFor(async () => { const v = await video('.player video'); return v?.src.includes('good.mp4') && v.t > 1 && v; }, 40_000);
  const secs = ((Date.now() - t0) / 1000).toFixed(1); // before the screenshot, which can take a while with video running
  await shot('02-movie');
  // (the message only when it failed: its innerText would wait 30 s for a status line that is not there once playing)
  if (!v) assert(false, `good source never played: ${JSON.stringify(await video('.player video'))} status=${await page.locator('.source-status').innerText({ timeout: 2000 }).catch(() => '-')}`);
  const requests = providerLog().slice(before);
  assert(requests.includes('clip: preflight') && !requests.includes('clip: playback'), 'debrid clip must only reach the engine range check');
  return `good source playing ${secs} s after Play`;
});

await r.step('movie: Hebrew subtitles (windows-1255) shown automatically', async () => {
  const txt = await waitFor(async () => { const t = await visibleSubtitle(); return /שלום/.test(t) && t; }, 20_000);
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

await r.step('movie: Fit / Fill / Stretch buttons in the controls; Z cycles', async () => {
  await page.mouse.move(700, 400); await sleep(300);
  const of = () => page.evaluate(() => getComputedStyle(document.querySelector('.player video')).objectFit);
  await page.locator('.fit-group button', { hasText: 'Fill' }).click(); const fill = await of();
  await page.locator('.fit-group button', { hasText: 'Stretch' }).click(); const stretch = await of();
  await shot('05c-stretch');
  await page.keyboard.press('z'); const back = await of(); // Stretch → Fit
  const on = await page.locator('.fit-group button.on').innerText();
  assert(fill === 'cover' && stretch === 'fill' && back === 'contain' && on === 'Fit', `object-fit ${fill} → ${stretch} → ${back}, button on: ${on}`);
  return 'Fill → cover, Stretch → fill, Z → contain (Fit lit)';
});

await r.step('movie: progress saved to continue watching', async () => {
  await page.evaluate(() => { const v = document.querySelector('.player video'); v.currentTime = 40; });
  // Playing on from 40 s, then leave: the player saves when it closes (and every 10 s while playing). It was: 12 s more.
  await waitFor(async () => (await video('.player video'))?.t > 40.5, 15_000, 100);
  await page.goto(base + '/#/');
  const it = (await waitFor(async () => { const x = (await call('GET', '/api/state?profile=' + await testerId(call))).profileData?.library?.ktm1; return x?.state?.timeOffset > 30 && x; }, 5000))
    || (await call('GET', '/api/state?profile=' + await testerId(call))).profileData?.library?.ktm1;
  assert(it?.state?.timeOffset > 30, `library state: ${JSON.stringify(it?.state)}`);
  return `timeOffset ${Math.round(it.state.timeOffset)} s`;
});

// A transcoded file (MKV) reloads on a seek: the last picture stays, with a ring over it, not the loading screen.
await r.step('movie: a seek in a transcoded file keeps the last picture with a ring, no loading screen', async () => {
  const s = Buffer.from(JSON.stringify({ name: 'Test\nMKV', title: 'Good.Test.mkv', url: `${PROVIDER}/good.mkv` })).toString('base64url');
  await page.goto(base + `/#/player?type=movie&id=ktm1&t=0&s=${s}`);
  assert(await advancing('.player video', 40_000), 'the MKV did not play');
  assert((await video('.player video')).src.includes('/transcode'), 'the MKV was not transcoded');
  await page.evaluate(() => {
    const w = (window.__seek = { hero: 0, ring: 0, poster: 0, n: 0 });
    w.iv = setInterval(() => {
      w.n++;
      if (document.querySelector('.loading-hero')) w.hero++;
      if (document.querySelector('.player-center.stall .ring')) w.ring++;
      if (document.querySelector('.player video').getAttribute('poster')) w.poster++;
    }, 40);
  });
  await page.mouse.move(700, 400); await sleep(300);
  const bar = await page.locator('.seek input').boundingBox();
  await page.mouse.click(bar.x + bar.width * 0.7, bar.y + bar.height / 2); // a click on the bar: what a drag ends with
  await sleep(400);
  await shot('04b-seek-frozen-frame');
  const back = await waitFor(async () => { const v = await video('.player video'); return v && !v.paused && v.rs >= 3 && v.t > 1 && v; }, 30_000);
  const w = await page.evaluate(() => { clearInterval(window.__seek.iv); return window.__seek; });
  assert(back, 'did not play on after the seek');
  assert(!w.hero, `the loading screen showed for ${w.hero * 40} ms`);
  assert(w.poster && w.ring, `frozen frame ${w.poster * 40} ms, ring ${w.ring * 40} ms`);
  return `frozen frame with a ring for ~${w.poster * 40} ms, no loading screen`;
});

// ---- Languages (ktm3): embedded English subtitle flagged default, addon English first, Hebrew tagged 'Hebrew'; two audio tracks.
// A switch must happen in place: same source, no 'waiting' / reload events, the clock keeps running.
const watch = () => page.evaluate(() => {
  const v = document.querySelector('.player video');
  const w = (window.__w = { ev: [], t: [], src: v.currentSrc });
  for (const k of ['waiting', 'emptied', 'loadstart', 'seeking']) v.addEventListener(k, () => w.ev.push(k));
  w.iv = setInterval(() => w.t.push([performance.now(), v.currentTime]), 200);
});
const watched = () => page.evaluate(() => {
  const w = window.__w, v = document.querySelector('.player video');
  clearInterval(w.iv);
  let back = 0;
  for (let i = 1; i < w.t.length; i++) back = Math.max(back, w.t[i - 1][1] - w.t[i][1]);
  const wall = (w.t.at(-1)[0] - w.t[0][0]) / 1000, moved = w.t.at(-1)[1] - w.t[0][1];
  return { ev: w.ev, sameSrc: v.currentSrc === w.src, back, wall: +wall.toFixed(1), moved: +moved.toFixed(1) };
});
const inPlace = (x, what) => {
  assert(x.sameSrc, `${what} reloaded the media`);
  assert(!x.ev.length, `${what} fired ${x.ev.join(', ')}`);
  assert(x.back < 0.3 && x.moved > x.wall * 0.8, `${what}: clock ${x.moved} s in ${x.wall} s (jumped back ${x.back} s)`);
  return `clock ${x.moved} s in ${x.wall} s, no reload / waiting`;
};
const menuPick = async (button, ...items) => {
  await page.mouse.move(700, 400); await sleep(300);
  await page.getByRole('button', { name: button }).click();
  for (const it of items) { await page.locator('.menu .item', { hasText: it }).first().click(); await sleep(300); }
};

await r.step('languages: Hebrew (tagged "Hebrew") chosen over the default-flagged English', async () => {
  await page.goto(base + '/#/player?type=movie&id=ktm3');
  assert(await advancing('.player video', 40_000), 'Languages did not play');
  const txt = await waitFor(async () => { const t = await page.locator('.subtitles').innerText().catch(() => ''); return t.trim() && t; }, 20_000);
  await shot('05a-languages-hebrew');
  assert(/שלום/.test(txt || '') && !/English/.test(txt), `subtitles on screen: ${JSON.stringify(txt)}`);
  return txt.replace(/\n/g, ' / ');
});

// The Hebrew file runs 2 s late; the embedded English track is right (cue n from 5(n-1) s to 5(n-1)+4 s).
await r.step('subtitle sync: the late Hebrew file is lined up with the embedded English track', async () => {
  const toast = await waitFor(async () => { const t = await page.locator('.toast').innerText().catch(() => ''); return /Subtitles synced/.test(t) && t; }, 30_000);
  assert(toast, 'no "Subtitles synced" message');
  assert(/-2\.0 s/.test(toast), `synced by the wrong amount: ${toast}`);
  // Sample a moment where the synced file shows a cue and the late one (2 s behind) would not show that same cue.
  const hit = await waitFor(async () => {
    const t = await page.evaluate(() => document.querySelector('.player video').currentTime);
    if (cueAt(t) < 0 || cueAt(t - 2) === cueAt(t) || cueAt(t + 0.4) !== cueAt(t)) return false;
    const txt = await page.locator('.subtitles').innerText().catch(() => '');
    return { t, txt };
  }, 30_000, 150);
  assert(hit, 'never sampled a cue');
  const want = cueAt(hit.t) + 1;
  assert(new RegExp(`subtitle ${want}\\b`).test(hit.txt), `at ${hit.t.toFixed(1)} s shows ${JSON.stringify(hit.txt)}, want cue ${want}`);
  await shot('05b-subtitles-synced');
  return `${toast.split('\n')[0]}; cue ${want} at ${hit.t.toFixed(1)} s`;
});

await r.step('languages: switching subtitles keeps playing in place', async () => {
  await watch();
  await menuPick('Subtitles', /^English/, 'Kolnoa Test');
  await page.keyboard.press('Escape');
  const txt = await waitFor(async () => { const t = await page.locator('.subtitles').innerText().catch(() => ''); return /English test subtitle/.test(t) && t; }, 12_000);
  await sleep(3000);
  const x = await watched();
  assert(txt, 'English subtitles never showed');
  return inPlace(x, 'subtitle switch');
});

await r.step('languages: switching audio keeps playing in place', async () => {
  await watch();
  await menuPick('Audio track', 'Hebrew');
  await sleep(4000);
  const x = await watched();
  const on = await page.evaluate(() => { const a = document.querySelector('.player video').audioTracks; return a ? [...a].map((t) => t.enabled) : null; });
  assert(on?.[1] && !on[0], `audio tracks enabled: ${JSON.stringify(on)}`);
  return inPlace(x, 'audio switch');
});

// Fargo 1x01 with real subtitle files: the video's own track is a BluRay English file, the addon's Hebrew file was timed to
// the HDTV broadcast, whose ad breaks were cut elsewhere, so the Hebrew is off by a different amount after each break.
// What should show at any moment is the Hebrew line the full English says belongs there (lined up offline, all at once).
await r.step('subtitle sync, Fargo 1x01: the HDTV Hebrew file follows the BluRay English through the ad breaks, from a resume and after a seek', async () => {
  try { execFileSync(process.execPath, [path.join(ROOT, 'test', 'subsync-real.mjs'), '--fetch'], { stdio: 'pipe', timeout: 300_000 }); }
  catch (e) { throw new Error(`could not fetch the Fargo subtitle files: ${String(e.stderr || e.message).slice(0, 200)}`); }
  const built = await (await fetch(`${PROVIDER}/fargo/build`)).json();
  const parse = (srt) => srt.replace(/\r/g, '').split(/\n\n+/).map((b) => b.split('\n')).filter((l) => l.length >= 3).map((l) => {
    const [a, z] = l[1].split(' --> ').map((x) => { const [h, m, rest] = x.split(':'); return +h * 3600 + +m * 60 + +rest.replace(',', '.'); });
    return { start: a, end: z, text: l.slice(2).join('\n') };
  });
  const he = parse(fs.readFileSync(path.join(ROOT, 'test', '.cache', 'fake', 'fargo-he.srt'), 'utf8'));
  const en = parse(fs.readFileSync(path.join(ROOT, 'test', '.cache', 'fake', 'fargo-en.srt'), 'utf8'));
  const full = alignPiecewise(en, he), truth = retime(he, full);
  assert(full.confident && full.segments.length >= 3, `offline: ${JSON.stringify(full.segments)}`);
  const strip = (x) => x.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  // On screen at t: the lines the full answer has there (an exact moment can sit between two lines; skip those).
  const shownRight = async (n) => {
    let ok = 0, seen = 0;
    for (let i = 0; i < 60 && seen < n; i++) {
      const { t, txt } = await page.evaluate(() => ({ t: document.querySelector('.player video').currentTime, txt: document.querySelector('.subtitles')?.innerText || '' }));
      const want = truth.filter((c) => t >= c.start + 0.25 && t <= c.end - 0.25);
      if (want.length === 1 && strip(txt)) { seen++; if (strip(txt).includes(strip(want[0].text).slice(0, 12))) ok++; }
      await sleep(700);
    }
    return { ok, seen };
  };
  // 1. Resume at 25:00: synced during the start, before or just after the picture.
  await page.evaluate(() => { window.kolnoaSync = null; });
  await page.goto(base + '/#/player?type=movie&id=ktf1&t=1500');
  assert(await advancing('.player video', 60_000), 'the Fargo test video did not play');
  const first = await waitFor(() => page.evaluate(() => window.kolnoaSync?.segments?.length && window.kolnoaSync), 60_000, 500);
  assert(first, 'never synced');
  await page.locator('.player video').evaluate((v) => v.play());
  const a = await shownRight(8);
  await shot('05d-fargo-resume');
  assert(a.seen >= 5 && a.ok >= a.seen - 1, `after the resume ${a.ok}/${a.seen} lines on screen were the right ones`);
  // 2. Seek to 52:30: the shift changes at the break near 53:20; the stretch after it must be right too.
  const brk = full.segments.map((g) => full.scale * g.from + g.offset).filter((x) => x > 3000 && x < 3400)[0];
  await page.locator('.player video').evaluate((v) => { v.currentTime = 3150; return v.play(); });
  const covered = await waitFor(() => page.evaluate((b) => window.kolnoaSync?.spans?.some(([a, z]) => a <= b - 60 && z >= b + 120) && window.kolnoaSync, brk), 90_000, 1000);
  assert(covered, `the stretch round the break at ${(brk / 60).toFixed(1)} min was never read`);
  const near = covered.segments.map((g) => covered.scale * g.from + g.offset).some((x) => Math.abs(x - brk) < 40);
  await page.locator('.player video').evaluate((v, b) => { v.currentTime = b + 30; return v.play(); }, brk);
  await sleep(1500);
  const b2 = await shownRight(8);
  await shot('05e-fargo-after-break');
  assert(near, `no change of shift found near the break at ${(brk / 60).toFixed(1)} min: ${JSON.stringify(covered.segments)}`);
  assert(b2.seen >= 5 && b2.ok >= b2.seen - 1, `after the break ${b2.ok}/${b2.seen} lines on screen were the right ones`);
  // 3. A re-watch lines up at once: what was read is remembered.
  await page.evaluate(() => { window.kolnoaSync = null; });
  await page.goto(base + '/#/player?type=movie&id=ktf1&t=2000');
  const t0 = Date.now();
  const again = await waitFor(() => page.evaluate(() => window.kolnoaSync?.segments?.length && window.kolnoaSync), 30_000, 250);
  const quick = (Date.now() - t0) / 1000;
  assert(again && quick < 15, `re-watch synced after ${quick.toFixed(1)} s`);
  return `${built.hebrew.replace('[WIZDOM]', '')} vs English ${built.english}: ${full.segments.length} stretches offline (${full.segments.map((g) => (g.offset > 0 ? '+' : '') + g.offset.toFixed(1)).join(', ')} s); resume ${a.ok}/${a.seen} right, after the ${(brk / 60).toFixed(1)}-min break ${b2.ok}/${b2.seen}; re-watch synced in ${quick.toFixed(1)} s`;
});

await r.step('series: episode ends → next episode starts', async () => {
  await page.goto(base + '/#/player?type=series&id=kts1&video=' + encodeURIComponent('kts1:1:1'));
  const v = await advancing('.player video', 40_000);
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
// Netflix-style side panel: the season's episodes next to the video (opened here by the address, as from the card).
await r.step('player: the episodes panel at the side lists the season and switches episode', async () => {
  await page.goto(base + '/#/player?type=series&id=kts1&video=' + encodeURIComponent('kts1:1:1') + '&panel=episodes');
  await page.waitForSelector('.side-panel .ep', { timeout: 15_000 });
  const n = await page.locator('.side-panel .ep').count();
  assert(n === 3, `${n} episodes listed`);
  assert(await page.locator('.side-panel .ep.on', { hasText: 'Episode 1' }).count(), 'the playing episode is not marked');
  await shot('05c-episodes-panel');
  await page.locator('.side-panel .ep', { hasText: 'Episode 2' }).click();
  await page.waitForFunction(() => decodeURIComponent(location.hash).includes('kts1:1:2'), null, { timeout: 5_000 });
  assert(await advancing('.player video', 40_000), 'episode 2 did not play');
  return `${n} episodes; picked Episode 2`;
});

await r.step('live: channel list and first frame', async () => {
  ch1 = (await call('GET', '/api/iptv/channels'))[0].id;
  await page.goto(base + '/#/tv?g=__all');
  await page.waitForSelector('.bob-tile', { timeout: 20_000 });
  const rows = await page.locator('.bob-tile').count();
  await shot('06a-live-tv');
  await page.goto(base + '/#/tv/watch?g=__all&ch=' + encodeURIComponent(ch1));
  const t0 = Date.now();
  const v = await advancing('.live-player video', 30_000);
  await shot('06-live');
  assert(v && v.w === 640, `live video: ${JSON.stringify(await video('.live-player video'))}`);
  return `${rows} channels, first frame + advancing after ${((Date.now() - t0) / 1000).toFixed(1)} s`;
});

await r.step('live: pause, resume behind live, back to live', async () => {
  await page.mouse.move(700, 400);
  // Paused until the picture is 12 s behind live, where the label shows (LivePlayer.jsx); it was a fixed 8 s pause and 2.5 s.
  await page.keyboard.press('Space');
  await waitFor(async () => page.locator('.behind-label').count(), 15_000, 100);
  await page.keyboard.press('Space');
  const behind = await page.locator('.behind-label').innerText().catch(() => '');
  await shot('07-behind');
  assert(behind, 'no "behind live" label after a pause'); 
  await page.mouse.move(650, 420); await sleep(300);
  await page.getByRole('button', { name: 'Jump to live' }).click();
  const live = await waitFor(async () => !(await page.locator('.bob-livetag.behind').count()), 15_000);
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
    used = await waitFor(async () => (providerLog().match(/catchup/g) || []).length > before, 15_000, 100);
  }
  const v = await advancing('.live-player video', 30_000);
  await shot('08-catchup');
  assert(used, 'provider never got a catch-up request');
  assert(v, 'catch-up did not play');
  return 'catch-up playing';
});

const chOf = () => page.evaluate(() => new URLSearchParams(location.hash.split('?')[1]).get('ch'));
let ch2;
await r.step('live: Enter opens the channel list over the video; picking switches', async () => {
  await page.goto(base + '/#/tv/watch?g=__all&ch=' + encodeURIComponent(ch1));
  await advancing('.live-player video', 30_000);
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Enter');
  await page.waitForSelector('.bob-chl', { timeout: 5000 });
  const rows = await page.locator('.bob-chl button').count();
  assert(await advancing('.live-player video', 10_000), 'the video stopped behind the list');
  await shot('08b-channel-list');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  ch2 = await waitFor(async () => { const c = await chOf(); return c !== ch1 && c; }, 5000);
  assert(ch2, 'channel did not change');
  assert(!(await page.locator('.bob-chl').count()), 'the list stayed open');
  return `${rows} channels listed, picked ${ch2}`;
});

await r.step('live: 0 = last channel', async () => {
  await sleep(1000);
  await page.keyboard.press('0');
  const c = await waitFor(async () => (await chOf()) === ch1, 5000);
  if (!c) assert(false, `still on ${await chOf()}`);
  return `${ch2} → ${ch1}`;
});

await r.step('live: ↓ zaps and the panel shows the channel, LIVE, what is on and next (BobTV)', async () => {
  const names = Object.fromEntries((await call('GET', '/api/iptv/channels')).map((c) => [c.id, c.name]));
  await page.keyboard.press('ArrowDown');
  const c = await waitFor(async () => { const x = await chOf(); return x !== ch1 && x; }, 5000);
  assert(c, 'did not zap');
  await page.waitForFunction((n) => document.querySelector('.bob-osd .bob-name b')?.textContent === n, names[c], { timeout: 5000 });
  const live = await page.locator('.bob-osd .bob-livetag').count();
  await shot('08c-panel');
  assert(live, 'no LIVE badge');
  await page.keyboard.press('ArrowUp');
  assert(await waitFor(async () => (await chOf()) === ch1, 5000), 'up did not come back');
  return `${names[c]} on the panel, ↑ back to ${names[ch1]}`;
});

await r.step('live: own channel number (12) wins and the number keys reach it', async () => {
  await page.goto(base + '/#/tv?g=__all');
  const names = Object.fromEntries((await call('GET', '/api/iptv/channels')).map((c) => [c.id, c.name]));
  await page.locator('.bob-tile').filter({ has: page.getByText(names[ch2], { exact: true }) }).first().locator('button').first().click({ button: 'right', timeout: 15_000 });
  await page.locator('.bob-menu button', { hasText: 'Programmes' }).click();
  const input = page.locator('.bob-chinfo .num-edit input');
  await input.fill('12'); await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('.bob-chinfo .preview-title .ch-num')?.textContent === '12', null, { timeout: 5000 });
  await shot('08d-number');
  await page.goto(base + '/#/tv/watch?g=__all&ch=' + encodeURIComponent(ch1));
  await page.waitForSelector('.live-player');
  await page.keyboard.press('1'); await page.keyboard.press('2');
  const c = await waitFor(async () => (await chOf()) === ch2, 6000);
  const pid = await testerId(call);
  const nums = (await call('GET', '/api/state?profile=' + pid)).profileData.tv.numbers;
  assert(nums[ch2] === 12, 'saved numbers: ' + JSON.stringify(nums));
  if (!c) assert(false, `1 2 went to ${await chOf()}`);
  return `${ch2} = 12`;
});

await r.step('start: the app opens on Home, not Live TV, by default', async () => {
  const pid = await testerId(call);
  // Recent is saved once zapping settles: wait for it (it was a fixed 4 s); the next step needs it.
  assert(await waitFor(async () => (await call('GET', '/api/state?profile=' + pid)).profileData.tv.recent?.[0] === ch2, 10_000), 'the last channel watched was not saved');
  assert((await call('GET', '/api/state?profile=' + pid)).profileData.settings.startOnLive === false, 'startOnLive is on by default');
  await page.goto('about:blank'); await page.goto(base + '/');
  await page.waitForSelector('text=Test movies', { timeout: 15_000 }); await page.waitForTimeout(3000);
  const h = await page.evaluate(() => location.hash);
  assert(!h.includes('tv'), 'opened on ' + h);
  await shot('start-home');
  return 'Home (' + (h || '#/') + ')';
});

await r.step('live: with "Start on the last TV channel watched" on, the app starts on the last channel watched', async () => {
  const pid = await testerId(call);
  await call('PUT', `/api/p/${pid}/settings`, { startOnLive: true });
  await page.goto('about:blank'); await page.goto(base + '/');
  const h = await waitFor(async () => { const x = await page.evaluate(() => location.hash); return x.includes('tv/watch') && x; }, 15_000);
  assert(h, 'opened on ' + await page.evaluate(() => location.hash));
  assert(decodeURIComponent(h).includes(ch2), 'not the last channel: ' + decodeURIComponent(h));
  await call('PUT', `/api/p/${pid}/settings`, { startOnLive: false });
  return decodeURIComponent(h);
});

await r.step('recording: record a live channel, stop', async () => {
  const now = Date.now();
  const rec = await call('POST', '/api/recordings', { ch: ch1, title: 'Test recording', start: now, end: now + 600_000 });
  // The recorder counts bytes as it writes (recorder.js): stop once three 2 s segments are on disk (it was: 20 s).
  await waitFor(async () => (await call('GET', '/api/recordings')).find((x) => x.id === rec.id && x.status === 'recording' && x.bytes > 300_000), 30_000, 250);
  await call('POST', `/api/recordings/${rec.id}/stop`); // recordings keep 3 min of padding unless stopped
  const done = await waitFor(async () => (await call('GET', '/api/recordings')).find((x) => x.id === rec.id && x.status === 'done'), 30_000, 250);
  assert(done, 'recording not done: ' + JSON.stringify((await call('GET', '/api/recordings')).find((x) => x.id === rec.id)));
  assert(done.bytes > 100_000, `only ${done.bytes} bytes`);
  return `${(done.bytes / 1e6).toFixed(1)} MB`;
});

await r.step('live: the TV guide is one click from Live TV, filled, with the programme pointed at shown large', async () => {
  await page.goto(base + '/#/tv?g=__all');
  await page.locator('a.bob-glass', { hasText: 'TV guide' }).click({ timeout: 15_000 });
  const cv = page.locator('.bob-grid canvas');
  await cv.waitFor({ timeout: 20_000 });
  const ids = (await call('GET', '/api/iptv/channels')).map((c) => c.id);
  const n = Object.entries(await call('POST', '/api/iptv/epg', { ids, from: Date.now(), to: Date.now() + 6 * 3600e3 })).filter(([k]) => k !== '_lines').reduce((a, [, l]) => a + l.length, 0);
  await sleep(1500);
  const b = await cv.boundingBox();
  // (the horizontal guide: channels from y = 42, 75.6 px each; the line at x = 381; later programmes to its right)
  await page.mouse.move(b.x + 381, b.y + 42 + 38); await sleep(500);
  const hero = await page.locator('.bob-ghead h1').innerText();
  await shot('08g-guide');
  assert(n >= 4 && hero.trim(), `guide: ${n} programmes, head "${hero}"`);
  await page.mouse.click(b.x + Math.min(b.width - 40, 1100), b.y + 42 + 38); await sleep(400);
  const title = await page.locator('.bob-ghead h1').innerText();
  assert(await page.locator('.bob-glass', { hasText: /^Record/ }).count(), 'no Record for a later programme');
  await page.mouse.move(b.x + 900, b.y + 42 + 38 + 75.6 * 2); await sleep(300);
  assert(await page.locator('.bob-ghead h1').innerText() === title, 'crossing another row changed the recording target');
  return `${n} programmes; head: ${hero}; later: ${title}`;
});

await r.step('playlists: removing one takes its channels, favourites and numbers out of Live TV at once', async () => {
  const pid = await testerId(call), before = (await call('GET', '/api/state?profile=' + pid)).profileData.tv;
  const { first, second, id } = await addSecond(call);
  await call('PUT', `/api/p/${pid}/tv`, { ...savedFor(first, second), hidden: [] });
  await page.goto('about:blank'); await page.goto(base + '/#/tv?g=__all');
  const rows = async () => (await page.locator('.bob-tile').evaluateAll((l) => l.map((x) => `${x.dataset.num} ${x.querySelector('b').textContent}`))).sort().join(', ');
  const go = (h) => page.evaluate((h) => { location.hash = h; }, h); // inside the running app: no reload
  const both = '40 Kolnoa Test 1, 41 Kolnoa Test 2, 50 Second 1, 51 Second 2', one = '40 Kolnoa Test 1, 41 Kolnoa Test 2';
  assert(await waitFor(async () => (await rows()) === both, 15_000), 'before: ' + await rows());
  await shot('08e-two-playlists');
  await go('#/settings');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Remove Second' }).click({ timeout: 10_000 });
  await page.waitForFunction(() => document.querySelectorAll('.source-list li').length === 1, null, { timeout: 10_000 });
  const check = async (when) => {
    for (const g of ['__all', '__fav']) {
      await go('#/tv?g=' + g);
      if (!(await waitFor(async () => (await rows()) === one, 8000))) assert(false, `${when}, ${g}: ${await rows()}`);
    }
    assert(!(await page.locator('.bob-chips').innerText()).includes('Second list'), `${when}: its group is still listed`);
  };
  await check('after removing');
  await shot('08f-one-playlist');
  // A change made now saves whole lists: it must not bring the removed channels back.
  await page.locator('.bob-tile').first().hover(); await page.locator('.bob-tile .bob-fav').first().click();
  await waitFor(async () => (await call('GET', '/api/state?profile=' + pid)).profileData.tv.favorites.length === 1, 3000);
  const tv = (await call('GET', '/api/state?profile=' + pid)).profileData.tv;
  assert(!JSON.stringify(tv).includes(id) && tv.favorites.length === 1, 'saved: ' + JSON.stringify(tv));
  await page.locator('.bob-chips .bob-chip').first().waitFor();
  await call('PUT', `/api/p/${pid}/tv`, savedFor(first, []));
  await page.reload();
  await check('after a reload');
  await call('PUT', `/api/p/${pid}/tv`, before);
  return both + ' → ' + one;
});

await r.step('settings page', async () => {
  await page.goto(base + '/#/settings');
  await page.waitForSelector('text=Stremio', { timeout: 10_000 });
  await page.waitForSelector('text=Start on the last TV channel watched', { timeout: 5000 });
  await shot('09-settings');
});

// The web engine runs with a fake GitHub release (v99) and KOLNOA_INSTALLER=1; the packaged app talks to the real GitHub, so skip it there.
if (!electron) await r.step('updates: check, download, verified, ready (installer is not run)', async () => {
  await page.goto(base + '/#/settings');
  await page.waitForSelector('h2:has-text("Updates")', { timeout: 10_000 });
  await page.click('button:has-text("Check for updates")');
  await page.waitForSelector('text=Version 99.0.0 is available', { timeout: 15_000 });
  await shot('10-update-available');
  assert(await page.locator('.nav-item .dot').count(), 'no update dot on the Settings nav item');
  await page.click('button:has-text("Download and install")');
  await page.waitForSelector('button:has-text("Restart and update")', { timeout: 30_000 });
  await shot('11-update-ready');
  const u = await call('GET', '/api/update');
  assert(u.status === 'ready' && u.current === '0.0.1' && u.latest === '99.0.0', JSON.stringify(u));
  // Installing needs the X-Kolnoa header: a plain cross-origin-style POST is refused.
  const plain = await fetch(base + '/api/update/install', { method: 'POST' });
  assert(plain.status === 403, `install without header answered ${plain.status}`);
  return `v${u.latest} ready`;
});

await r.step('no uncaught page errors', async () => { assert(!errors.length, errors.slice(0, 5).join(' | ')); });
await close();
r.done();
