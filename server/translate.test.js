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
