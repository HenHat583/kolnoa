// Screenshots of the main desktop screens against the design environment (node test/design-env.mjs first).
//   node test/design-shots.mjs [base=http://127.0.0.1:8790] [prefix=shot]  → test/.out/design/<prefix>-*.png
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { OUT, sleep } from './lib.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8790';
const prefix = process.argv[3] || 'shot';
const dir = path.join(OUT, 'design');
fs.mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = async (name, wait = 2500) => { await sleep(wait); await page.screenshot({ path: path.join(dir, `${prefix}-${name}.png`) }); };

await page.goto(base + '/');
await page.waitForSelector('.profile-tile', { timeout: 30_000 });
await shot('profiles', 800);
await page.locator('.profile-tile', { hasText: 'Noa' }).hover(); await shot('profiles-hover', 1200);
await page.locator('.profile-tile', { hasText: 'Noa' }).click();
await page.waitForSelector('.nav');
await shot('board', 5000);
await page.locator('.row .poster').nth(2).hover(); await shot('board-hover', 1400);
await page.mouse.move(5, 450);
await page.mouse.wheel(0, 900); await shot('board-scrolled', 1500);
for (const [name, hash] of [['movie', '#/detail/movie/tt1375666'], ['series', '#/detail/series/tt0903747'], ['discover', '#/discover'], ['live', '#/tv'], ['settings', '#/settings']]) {
  await page.goto(base + '/' + hash);
  await shot(name, 4000);
}
await page.setViewportSize({ width: 412, height: 915 });
await page.goto(base + '/#/');
await shot('board-narrow', 4000);
console.log(`shots in ${dir}`, errors.length ? `page errors: ${errors.join(' | ')}` : '');
await browser.close();
