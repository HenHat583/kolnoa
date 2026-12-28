import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subtitles } from './media.js';

test('subtitle file retries and alignment respect an upstream daily limit', async (t) => {
  const midnight = Date.UTC(2027, 0, 1);
  let now = midnight - 1000;
  t.mock.method(Date, 'now', () => now);
  const requests = t.mock.method(globalThis, 'fetch', async () =>
    new Response('Daily request limit reached', { status: 429 }));
  const get = (id) => subtitles('https://quota.example/' + id, 'heb');
  await assert.rejects(get('one'));
  await assert.rejects(get('one'));
  await assert.rejects(get('two'));
  assert.equal(requests.mock.callCount(), 1);
  now = midnight;
  await assert.rejects(get('one'));
  assert.equal(requests.mock.callCount(), 2);
});
