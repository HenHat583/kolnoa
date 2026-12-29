// Kolnoa's desktop Live TV beside BobTV's desktop look: the channel page, the guide (both ways), the player and its channel list,
// on a fresh engine with the public iptv-org Israeli playlist Hen's desktop app has (read only; never his provider).
//   npm run build && node test/bobtv-desk-shots.mjs [--headed]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { OUT, args, sleep, waitFor, api, assert, engine, HENS_STATE } from './lib.mjs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const dir = path.join(OUT, 'bobtv-match'); fs.mkdirSync(dir, { recursive: true });
const { base, stop } = await engine('bobdesk');
const call = api(base);
const src = JSON.parse(fs.readFileSync(HENS_STATE, 'utf8')).iptv.sources.find((s) => s.type === 'm3u' && s.enabled && new URL(s.url).hostname === 'iptv-org.github.io');
assert(src, 'expected the public iptv-org playlist');
await call('POST', '/api/profiles', { name: 'Main' }).catch(() => {});
await call('POST', '/api/iptv/sources', { type: 'm3u', name: src.name, url: src.url });
await waitFor(async () => { const e = (await call('GET', '/api/state')).server?.epg; return e && !e.loading && e; }, 150_000, 3000);
const ids = (await call('GET', '/api/iptv/channels')).map((c) => c.id);
await call('POST', '/api/iptv/epg', { ids, from: Date.now(), to: Date.now() + 1 }); await sleep(8000);

const browser = await chromium.launch({ executablePath: CHROME, headless: !args.has('--headed'), args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const shot = (n) => page.screenshot({ path: path.join(dir, `k-desk-${n}.png`) });
try {
  await page.goto(base + '/#/tv');
  await page.locator('.profile-tile').first().click({ timeout: 10_000 }).catch(() => {});
  await page.goto(base + '/#/tv'); await page.waitForSelector('.bob-tile', { timeout: 30_000 }); await sleep(4000);
  await shot('live');
  await page.locator('.bob-tile').nth(1).locator('button').first().hover(); await sleep(700); await shot('live-hover');
  await page.locator('a.bob-glass', { hasText: 'TV guide' }).click(); await page.waitForSelector('.bob-grid canvas'); await sleep(5000);
  await page.mouse.move(700, 560); await sleep(1500); await shot('guide');
  await page.locator('.bob-chip', { hasText: 'Vertical' }).click(); await sleep(4000); await page.mouse.move(600, 700); await sleep(1500); await shot('guide-vertical');
  await page.locator('.bob-chip', { hasText: 'Horizontal' }).click(); await sleep(1500);
  await page.goto(base + '/#/tv'); await page.waitForSelector('.bob-tile'); await sleep(1500);
  await page.locator('.bob-tile').first().locator('button').first().click(); await sleep(1200); await shot('player-open');
  const played = await waitFor(async () => (await call('GET', '/api/state')).server.liveSessions > 0 || await page.locator('.bob-opening').count() === 0, 30_000, 1000);
  await sleep(6000); await page.mouse.move(900, 500); await page.mouse.move(960, 540); await sleep(800); await shot('player-panel');
  await page.keyboard.press('c'); await sleep(2000); await shot('player-channels');
  console.log('desk shots done; played', !!played, 'errors', errors.length ? errors : 'none');
} finally { await browser.close(); await stop(); }
