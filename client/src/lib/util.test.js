import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameLang } from './util.js';

test('sameLang matches every spelling of a language', () => {
  for (const x of ['he', 'heb', 'iw', 'he-IL', 'Hebrew', 'HEB']) assert.ok(sameLang(x, 'heb'), x);
  assert.ok(sameLang('fre', 'fr') && sameLang('pob', 'por'));
  assert.ok(!sameLang('eng', 'heb') && !sameLang('und', 'und') && !sameLang(null, 'heb'));
});
