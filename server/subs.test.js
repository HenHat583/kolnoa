import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, decode, osHash } from './subs.js';

test('srt', () => {
  const c = parse('1\r\n00:00:01,500 --> 00:00:03,000\r\nHello <font color="red">there</font>\r\n\r\n2\r\n00:01:00,000 --> 00:01:02,250\r\n<i>Bye</i>\r\n');
  assert.deepEqual(c, [{ start: 1.5, end: 3, text: 'Hello there' }, { start: 60, end: 62.25, text: '<i>Bye</i>' }]);
});

test('vtt with short timestamps + settings', () => {
  const c = parse('WEBVTT\n\n00:05.000 --> 00:06.000 align:start\nHi');
  assert.deepEqual(c, [{ start: 5, end: 6, text: 'Hi' }]);
});

test('ass', () => {
  const c = parse('[Script Info]\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.00,0:00:04.50,Default,,0,0,0,,{\\an8}Line one\\NLine, two');
  assert.deepEqual(c, [{ start: 2, end: 4.5, text: 'Line one\nLine, two' }]);
});

test('hebrew windows-1255 fallback', () => {
  assert.equal(decode(Buffer.from([0xf9, 0xec, 0xe5, 0xed]), 'heb'), 'שלום');
});

test('opensubtitles hash', () => {
  const z = Buffer.alloc(65536);
  assert.equal(osHash(131072, z, z), '0000000000020000');
});

const srt = (lines) => lines.map((t, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},900\n${t}\n`).join('\n');

test('hebrew typed for left-to-right players gets a left-to-right mark on its Hebrew lines', () => {
  const c = parse(srt(['.שלום עולם', '?מה שלומך', '...רגע\nEnglish line', '!<i>יופי</i>']));
  assert.deepEqual(c.map((x) => x.text), ['\u200E.שלום עולם', '\u200E?מה שלומך', '\u200E...רגע\nEnglish line', '\u200E!<i>יופי</i>']);
});

test('hebrew typed right to left is wrapped in a right-to-left embedding (Android lays lines out left to right)', () => {
  const lines = ['שלום עולם.', 'מה שלומך?', '...ואז הוא הלך', '- כן, אני בא.', 'English stays'];
  assert.deepEqual(parse(srt(lines)).map((x) => x.text), [...lines.slice(0, 4).map((l) => '\u202B' + l + '\u202C'), 'English stays']);
});

test('latin subtitles are left alone', () => {
  const lines = ['...and then', '...he left', '...again', 'ok'];
  assert.deepEqual(parse(srt(lines)).map((x) => x.text), lines);
});

test('utf-8 hebrew is read as utf-8 even where TextDecoder has no ICU (Node on Android)', () => {
  const Real = globalThis.TextDecoder;
  globalThis.TextDecoder = class extends Real { constructor(enc, opt) { if (opt?.fatal) throw new Error('ERR_NO_ICU'); super(enc, opt); } };
  try {
    assert.equal(decode(Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nשלום, עולם!\n'), 'heb').split('\n')[2], 'שלום, עולם!');
    assert.equal(decode(Buffer.from([0xf9, 0xec, 0xe5, 0xed]), 'heb'), 'שלום'); // windows-1255 still detected
  } finally { globalThis.TextDecoder = Real; }
});
