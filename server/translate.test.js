import test from 'node:test';
import assert from 'node:assert/strict';
import { rtl, byLabel } from './translate.js';
import { fixRtlPunctuation } from './subs.js';

test('translated lines are RTL-embedded once, also after the subtitle parser', () => {
  const t = rtl('שלום.\nמה?');
  assert.equal(t, '‫שלום.‬\n‫מה?‬');
  assert.equal(rtl(t), t);
  assert.equal(fixRtlPunctuation([{ start: 0, end: 1, text: t }])[0].text, t);
});

test('the subtitle menu names the engine that translated a file', () => {
  const g = { provider: 'gemini', model: 'gemini-2.5-flash' };
  assert.equal(byLabel({ engines: [g], free: false }), 'עברית · Gemini 2.5 Flash');
  assert.equal(byLabel({ engines: [], free: true }), 'עברית · תרגום חינמי (Google)');
  assert.equal(byLabel({ engines: [g], free: true }), 'עברית · Gemini + חלק בתרגום חינמי');
  assert.equal(byLabel({ engines: [g, { provider: 'gemini', model: 'gemini-2.5-flash-lite' }] }), 'עברית · Gemini 2.5 Flash + Gemini 2.5 Flash Lite');
  assert.equal(byLabel({ engines: [{ provider: 'deepl', model: '' }] }), 'עברית · DeepL');
  assert.equal(byLabel(null), 'עברית · תרגום אוטומטי');
});

test('a busy key is asked again, a refused one is not; broken Hebrew acronyms in JSON still parse', async () => {
  const { isFatal, json } = await import('./translate.js');
  assert.equal(isFatal({ status: 429, msg: 'quotaId GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }), false);
  assert.equal(isFatal({ status: 503, msg: 'high demand' }), false);
  assert.equal(isFatal({ status: 429, msg: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }), true);
  assert.equal(isFatal({ status: 429, msg: 'Quota exceeded for metric: x, limit: 0, model: gemini-3.1-pro' }), true);
  assert.equal(isFatal({ status: 404, msg: 'no longer available' }), true);
  assert.equal(json('```json\n{"texts":[{"index":0,"text":"ביה"ס"}]}\n```').texts[0].text, 'ביה״ס');
});

test('free preview lines fill a chunk at once; a dead free translator leaves the lines, never fails the job', async () => {
  const { preview } = await import('./translate.js');
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async (_u, o) => ({ ok: true, json: async () => o.body.getAll('q').map((t) => [`ה${t}`]) });
    const job = { cues: [{ text: 'a' }, { text: 'b' }, { text: 'c' }], out: [null, 'מוכן', null], src: [] };
    await preview(job, [0, 1, 2]);
    assert.deepEqual([job.src[0], job.src[1], job.src[2]], ['preview', undefined, 'preview']);
    assert.equal(job.out[1], 'מוכן');
    globalThis.fetch = async () => { throw new Error('offline'); };
    const j2 = { cues: [{ text: 'a' }], out: [null], src: [] };
    await preview(j2, [0]); // swallowed
    assert.equal(j2.out[0], null);
  } finally { globalThis.fetch = real; }
});

test('a file left half-way resumes: the key lines stay, fallback lines are asked again only with a key', async () => {
  const { resume } = await import('./translate.js');
  const kept = { out: ['א', 'ב', null], src: ['key', 'free', null], by: { engines: [], free: false } };
  const job = { out: [], src: [], by: null };
  resume(job, kept, true);
  assert.deepEqual([job.src[0], job.src[1], job.src[2], job.done], ['key', 'preview', undefined, false]);
  const nokey = { out: [], src: [] };
  resume(nokey, { out: ['א', 'ב', 'ג'], src: ['key', 'free', 'free'] }, false);
  assert.equal(nokey.done, true);
  const old = { out: [], src: [] };
  resume(old, { out: ['א', 'ב'], by: null }, true); // kept before 1.4.7: finished by the key
  assert.equal(old.done, true);
});
