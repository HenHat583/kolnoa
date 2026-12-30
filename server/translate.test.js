import test from 'node:test';
import assert from 'node:assert/strict';
import { rtl } from './translate.js';
import { fixRtlPunctuation } from './subs.js';

test('translated lines are RTL-embedded once, also after the subtitle parser', () => {
  const t = rtl('שלום.\nמה?');
  assert.equal(t, '‫שלום.‬\n‫מה?‬');
  assert.equal(rtl(t), t);
  assert.equal(fixRtlPunctuation([{ start: 0, end: 1, text: t }])[0].text, t);
});
