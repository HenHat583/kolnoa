import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, statusOf, mask, validate } from './providers.js';
import { isLastResort, inRounds } from './subtitle-quota.js';

test('the provider is told by the key (dummy keys)', () => {
  const cases = {
    'sk-ant-api03-dummy': 'anthropic', 'sk-or-v1-dummy': 'openrouter', 'sk-proj-dummy': 'openai', 'sk-dummy123': 'openai',
    AIzaSyDUMMYdummy: 'gemini', gsk_dummy: 'groq', 'xai-dummy': 'xai',
    '00000000-1111-2222-3333-444444444444:fx': 'deepl', '00000000-1111-2222-3333-444444444444': 'deepl-pro',
    '  AIzaSyPADDED  ': 'gemini', whatever: null, '': null,
  };
  for (const [k, p] of Object.entries(cases)) assert.equal(detect(k), p, k);
});

test('a failed validation call is read as invalid / quota / network', async (t) => {
  assert.equal(statusOf({ status: 401 }), 'invalid');
  assert.equal(statusOf({ status: 400, msg: '"API key not valid. Please pass a valid API key."' }), 'invalid');
  assert.equal(statusOf({ status: 429, msg: 'RESOURCE_EXHAUSTED' }), 'quota');
  assert.equal(statusOf({ status: 456 }), 'quota');
  assert.equal(statusOf({}), 'network');
  assert.equal(mask('AIzaSyDUMMYabcd'), '••••abcd');
  t.mock.method(globalThis, 'fetch', async () => new Response('{"error":{"message":"invalid x-api-key"}}', { status: 401 }));
  assert.equal((await validate({ provider: 'anthropic', key: 'sk-ant-dummy' })).status, 'invalid');
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  assert.equal((await validate({ provider: 'gemini', key: 'AIzaDummy' })).status, 'network');
});

test('SubSense / wyzie addons are asked only when nobody else had Hebrew', async () => {
  const a = (name, url = `https://${name}.example/manifest.json`) => ({ transportUrl: url, manifest: { id: name, name } });
  const he = a('hebrew'), sense = a('SubSense'), wy = a('other', 'https://x.example/' + btoa('{"provider":"wyzie"}') + '/manifest.json'), en = a('en');
  assert.ok(isLastResort(sense) && isLastResort(wy) && !isLastResort(he));
  const asked = [];
  const ask = (hasHe) => async (x) => { asked.push(x.manifest.name); return { subtitles: [{ lang: x === he && hasHe ? 'heb' : 'eng', url: 'u' }] }; };
  await inRounds([he, sense, en, wy], ask(true));
  assert.deepEqual(asked, ['hebrew', 'en']);
  asked.length = 0;
  await inRounds([he, sense, en, wy], ask(false));
  assert.deepEqual(asked, ['hebrew', 'en', 'SubSense', 'other']);
});
