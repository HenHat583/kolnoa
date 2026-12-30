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

test("the video's own track: lines read in windows, nothing-to-say and repeated lines skipped, song lyrics by the free translator", async () => {
  const { translation, translatedCues, jobLabel } = await import('./translate.js');
  const { lineText } = await import('./mkvsubs.js');
  assert.equal(lineText('S_TEXT/ASS', Buffer.from('3,0,Default,,0,0,0,,{\\i1}Run, {\\pos(1,2)}until\\Nwe reach{\\i0}')), 'Run, until\nwe reach');
  assert.equal(lineText('S_TEXT/ASS', Buffer.from('1,0,On Top,,0,0,0,,{\\i1}kimi ni todoku made{\\i0}')), null);
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async (_u, o) => ({ ok: true, json: async () => o.body.getAll('q').map((t) => [`ה${t}`]) });
    const src = [{ text: 'Hello there' }, null, { text: 'Hello there' }, { lyric: true }, { text: 'Run until we reach', song: false }, { text: 'You', song: true }, { text: 'Bye' }];
    const times = [1, 2, 1.05, 5, 5.1, 7, 9];
    const reads = [];
    const lines = async (idx) => { reads.push(idx); return idx.map((k) => (src[k] ? { start: times[k], end: times[k] + 1, ...src[k] } : null)); };
    const cues = times.map((s) => ({ start: s, end: s + 3, text: null }));
    const job = translation(cues, { keys: [], key: `test-${Date.now()}-${Math.random()}`, lines });
    await job.promise;
    assert.equal(job.done, true);
    assert.equal(job.fromVideo, true);
    assert.deepEqual(translatedCues(job), [{ start: 1, end: 2, text: '‫הHello there‬' }, { start: 5.1, end: 6.1, text: '‫הRun until we reach‬' }, { start: 7, end: 8, text: '‫הYou‬' }, { start: 9, end: 10, text: '‫הBye‬' }]);
    assert.deepEqual([job.src[4], job.src[5], job.src[6]], ['song', 'song', 'free']); // (the romaji twin at 5 s makes the 5.1 s line a lyric; 7 s: a song style)
    assert.match(jobLabel(job), /^עברית \(תרגום אוטומטי · from the video's English\)/);
  } finally { globalThis.fetch = real; }
});
