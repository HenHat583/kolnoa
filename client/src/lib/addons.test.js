// Subtitle addons on free quotas: one request per addon and title, and a limit reply pauses the addon until 00:00 UTC.
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
let calls = [];
let reply = () => new Response(JSON.stringify({ subtitles: [{ id: 1, lang: 'heb', url: 'x' }] }), { status: 200 });
globalThis.fetch = async (url) => { calls.push(url); return reply(url); };
const { fetchResource, nextUtcMidnight, isLimitReply } = await import('./addons.js');
const addon = (n) => ({ transportUrl: `https://subs${n}.example/manifest.json`, manifest: { name: `Subs ${n}` } });

test('subtitles are asked once per title, whatever file / hash the next source brings', async () => {
  calls = [];
  const a = addon(1);
  await fetchResource(a, 'subtitles', 'series', 'tt1:2:4', { filename: 'one.mkv', videoHash: 'aa' });
  await fetchResource(a, 'subtitles', 'series', 'tt1:2:4', { filename: 'two.mkv', videoHash: 'bb' });
  await fetchResource(a, 'subtitles', 'series', 'tt1:2:4');
  assert.equal(calls.length, 1);
  await fetchResource(a, 'subtitles', 'series', 'tt1:2:5');
  assert.equal(calls.length, 2);
});

test('a limit reply pauses that addon until the next 00:00 UTC; others go on', async () => {
  calls = [];
  reply = () => new Response('{"error":"Daily request limit reached"}', { status: 429 });
  const a = addon(2), b = addon(3);
  await assert.rejects(fetchResource(a, 'subtitles', 'movie', 'tt9'));
  await assert.rejects(fetchResource(a, 'subtitles', 'movie', 'tt10'), /daily limit/);
  assert.equal(calls.length, 1); // the second title never went out
  reply = () => new Response('{"subtitles":[]}', { status: 200 });
  await fetchResource(b, 'subtitles', 'movie', 'tt10');
  assert.equal(calls.length, 2);
  const [until] = Object.values(JSON.parse(mem.get('kolnoa:subs-limited')));
  assert.equal(until, nextUtcMidnight());
  assert.equal(new Date(until).getUTCHours(), 0);
  assert.ok(isLimitReply(403, 'quota exceeded') && !isLimitReply(404, 'not found'));
});

test('a quota error returned with HTTP 200 stops retries, including after a reload, until midnight', async (t) => {
  const midnight = Date.UTC(2027, 0, 1);
  let now = midnight - 1000;
  t.mock.method(Date, 'now', () => now);
  const a = addon(4);
  a.transportUrl = 'https://subs4.example/private-setting/manifest.json';
  calls = [];
  reply = () => new Response('{"subtitles":[],"message":"Daily Request Limit Reached"}');
  await assert.rejects(fetchResource(a, 'subtitles', 'series', 's:1:1'), /daily limit/);
  assert.doesNotMatch(mem.get('kolnoa:subs-limited'), /private-setting/);
  const fresh = await import('./addons.js?reload');
  await assert.rejects(fresh.fetchResource(a, 'subtitles', 'series', 's:1:2'), /daily limit/);
  assert.equal(calls.length, 1);
  now = midnight;
  reply = () => new Response('{"subtitles":[]}');
  await fetchResource(a, 'subtitles', 'series', 's:1:1');
  assert.equal(calls.length, 2);
});

test('requests in flight share a result, even when browser storage is unavailable', async (t) => {
  t.mock.method(localStorage, 'setItem', () => { throw new Error('storage disabled'); });
  const a = addon(5);
  calls = [];
  reply = () => new Response('', { status: 429 });
  await Promise.all([1, 2].map(() => assert.rejects(fetchResource(a, 'subtitles', 'movie', 'm'))));
  await assert.rejects(fetchResource(a, 'subtitles', 'movie', 'n'), /daily limit/);
  assert.equal(calls.length, 1);
});

test('subtitle answers survive a restart (localStorage) and the test kill switch keeps real addons out', async () => {
  reply = () => new Response(JSON.stringify({ subtitles: [{ id: 1, lang: 'heb', url: 'x' }] }), { status: 200 });
  const fresh = await import('./addons.js?restart');
  calls = [];
  await fresh.fetchResource(addon(1), 'subtitles', 'series', 'tt1:2:4'); // kept by the first test's module
  assert.equal(calls.length, 0);
  fresh.subsGuard.off = true;
  await assert.rejects(fresh.fetchResource(addon(1), 'subtitles', 'series', 'tt1:2:9'), /off/);
  await fresh.fetchResource({ transportUrl: 'http://127.0.0.1:8901/addon/manifest.json', manifest: { name: 'Fake' } }, 'subtitles', 'movie', 'ktm1');
  assert.equal(calls.length, 1);
});
