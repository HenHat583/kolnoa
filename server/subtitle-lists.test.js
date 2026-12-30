import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.KOLNOA_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'kolnoa-lists-'));
const { subtitleList } = await import('./translate.js');
const { subtitles } = await import('./media.js');

test('subtitle lists are kept on disk and the kill switch keeps real hosts out', async (t) => {
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ subtitles: [{ lang: 'eng', url: 'x' }] }));
  const a = { transportUrl: 'https://subs.example/manifest.json', manifest: { name: 'Example' } };
  assert.equal((await subtitleList(a, 'series', 'tt1:1:1')).length, 1);
  assert.equal((await subtitleList(a, 'series', 'tt1:1:1')).length, 1);
  assert.equal(calls.mock.callCount(), 1);
  assert.ok(fs.readFileSync(path.join(process.env.KOLNOA_DATA, 'subtitle-lists.json'), 'utf8').includes('tt1:1:1'));
  process.env.KOLNOA_NO_REAL_SUBS = '1';
  await assert.rejects(subtitleList(a, 'series', 'tt1:1:2'), /off/);
  await assert.rejects(subtitles('https://subs.example/file.srt', 'eng'), /off/);
  assert.equal((await subtitleList({ ...a, transportUrl: 'http://10.0.2.2:7000/manifest.json' }, 'series', 'tt1:1:2')).length, 1);
  assert.equal(calls.mock.callCount(), 2);
  delete process.env.KOLNOA_NO_REAL_SUBS;
});

test('a failed subtitle addon (host gone) is kept on disk too: not asked again after a restart', async (t) => {
  const calls = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  const a = { transportUrl: 'https://gone.example/manifest.json', manifest: { name: 'Gone' } };
  await assert.rejects(subtitleList(a, 'movie', 'tt7'));
  const fresh = await import('./translate.js?restart');
  await assert.rejects(fresh.subtitleList(a, 'movie', 'tt7'), /failed recently/);
  assert.equal(calls.mock.callCount(), 1);
});
