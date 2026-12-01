// Hebrew subtitle punctuation, desktop player: plays both test movies and saves one picture per subtitle cue.
//   Test Movie      — a file typed the way most real Hebrew subtitles are (punctuation at the line start)
//   Subtitle check  — a file typed in plain right-to-left order
// Both must show the punctuation on the LEFT end of the Hebrew line (the end of the sentence) and dialogue dashes on
// the RIGHT. → test/.out/subs/desktop-<file>-<n>.png (the subtitle area) and desktop-<file>-full.png
//   node test/subs-shots.mjs
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { OUT, sleep, waitFor, provider, engine, seed, api, assert } from './lib.mjs';

const dir = path.join(OUT, 'subs');
fs.mkdirSync(dir, { recursive: true });
await provider();
const { base } = await engine('subs');
const call = api(base);
const st = await seed(base);
await call('PUT', `/api/p/${st.profiles.find((p) => p.name === 'Tester').id}/settings`, { subtitlesLanguage: 'heb' });
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(base + '/');
await page.locator('.profile-tile', { hasText: 'Tester' }).click({ timeout: 15_000 });
await page.waitForSelector('.nav');

for (const [id, name] of [['ktm1', 'reversed'], ['ktm2', 'typed-rtl']]) {
  await page.goto(`${base}/#/detail/movie/${id}`);
  await page.locator('a.btn.primary.big').first().click({ timeout: 15_000 });
  assert(await waitFor(() => page.evaluate(() => { const v = document.querySelector('.player video'); return v && v.currentTime > 0.5; }), 40_000), `${id} never played`);
  await page.mouse.move(5, 5); // let the controls hide, so the subtitles sit at their normal height
  const seen = new Set();
  const until = Date.now() + 36_000;
  while (seen.size < 6 && Date.now() < until) {
    const t = await page.locator('.subtitles').innerText().catch(() => '');
    if (/[\u0590-\u05FF]/.test(t) && !seen.has(t)) {
      seen.add(t);
      await sleep(250);
      const n = seen.size;
      if (n === 1) await page.screenshot({ path: path.join(dir, `desktop-${name}-full.png`) });
      const box = await page.locator('.subtitles span').boundingBox();
      if (box) await page.screenshot({ path: path.join(dir, `desktop-${name}-${n}.png`), clip: { x: Math.max(0, box.x - 40), y: Math.max(0, box.y - 16), width: Math.min(1280, box.width + 80), height: box.height + 32 } });
      console.log(`  ${name} ${n}: ${t.replace(/\n/g, ' / ')}`);
    }
    await sleep(400);
  }
  assert(seen.size >= 6, `${id}: only ${seen.size} different subtitles seen`);
}
await browser.close();
console.log(`pictures in ${dir}`);
process.exit(0);
