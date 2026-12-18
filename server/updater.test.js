import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';

// A fake GitHub: release feed + installer + SHA256SUMS. Set before the updater is imported (it reads the env once).
const INSTALLER = Buffer.from('not really an installer '.repeat(5000));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
let sums = `${sha(INSTALLER)} *Kolnoa-Setup-9.9.9.exe\n`;
const gh = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${gh.address().port}`;
  if (req.url === '/latest') {
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ tag_name: 'v9.9.9', body: 'Faster.', html_url: `${base}/page`, assets: [
      { name: 'Kolnoa-Setup-9.9.9.exe', size: INSTALLER.length, browser_download_url: `${base}/setup.exe` },
      { name: 'SHA256SUMS.txt', size: sums.length, browser_download_url: `${base}/sums` },
    ] }));
  }
  if (req.url === '/setup.exe') return res.end(INSTALLER);
  if (req.url === '/sums') return res.end(sums);
  res.statusCode = 404; res.end();
});
await new Promise((r) => gh.listen(0, '127.0.0.1', r));
process.env.KOLNOA_UPDATE_API = `http://127.0.0.1:${gh.address().port}/latest`;
process.env.KOLNOA_VERSION = '0.6.4';
const u = await import('./updater.js');
const done = async (m) => { while (m.state().status === 'downloading') await new Promise((r) => setTimeout(r, 20)); return m.state(); };

test('versions compare numerically, ignoring a leading v and suffixes', () => {
  assert.ok(u.isNewer('0.10.0', '0.9.9'));
  assert.ok(u.isNewer('v1.0.0', '0.99.99'));
  assert.ok(!u.isNewer('0.6.4', '0.6.4'));
  assert.ok(!u.isNewer('0.6.3', '0.6.4-tv'));
  assert.ok(!u.isNewer('latest', '0.6.4'));
});

test('SHA256SUMS lines (binary-mode star, CRLF) are read by file name', () => {
  const h = 'a'.repeat(64);
  assert.deepEqual(u.parseSums(`${h} *Kolnoa-Setup-1.0.0.exe\r\n${h.toUpperCase()}  other file.apk\n`), { 'Kolnoa-Setup-1.0.0.exe': h, 'other file.apk': h });
});

test('check finds the newer release, download verifies the checksum', async () => {
  let s = await u.check();
  assert.equal(s.status, 'available');
  assert.equal(s.latest, '9.9.9');
  assert.equal(s.size, INSTALLER.length);
  assert.throws(() => u.install(), /not ready/);
  u.download();
  s = await done(u);
  assert.equal(s.status, 'ready', s.error);
  assert.ok(fs.readFileSync(s.file).equals(INSTALLER));
  assert.throws(() => u.install(), /not ready/); // not the installed app (KOLNOA_INSTALLER unset): never runs anything
});

// Each of these needs its own module instance (state and env are read once): a query string gives a fresh one.
const fresh = (tag, env = {}) => { Object.assign(process.env, env); return import(`./updater.js?${tag}`); };

test('a corrupted download is rejected', async () => {
  const good = sums;
  sums = `${sha(Buffer.from('something else'))} *Kolnoa-Setup-9.9.9.exe\n`;
  const m = await fresh('corrupt');
  await m.check(); m.download();
  const s = await done(m);
  sums = good;
  assert.equal(s.status, 'error');
  assert.match(s.error, /checksum/);
});

test('a release that is not newer means up to date', async () => {
  const m = await fresh('same', { KOLNOA_VERSION: '9.9.9' });
  assert.equal((await m.check()).status, 'uptodate');
  assert.throws(() => m.download(), /no update/);
});

test('an unreachable feed is an error, not a crash', async () => {
  await new Promise((r) => gh.close(r));
  const m = await fresh('down');
  assert.equal((await m.check()).status, 'error');
});
