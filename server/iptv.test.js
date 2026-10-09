import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseM3U } from './iptv.js';
import { xmltvTime, parseChunk, forChannel, resolveId, clear } from './epg.js';

test('m3u parse', () => {
  const { header, entries } = parseM3U(`#EXTM3U url-tvg="http://e/epg.xml"
#EXTINF:-1 tvg-id="kan11.il" tvg-name="Kan 11" tvg-logo="http://l/k.png" group-title="Israel, Main",Kan 11 HD
#EXTVLCOPT:http-user-agent=Foo/1
http://s/live/1.m3u8
#EXTINF:-1,Plain
#EXTGRP:News
http://s/2.ts
#EXTINF:-1 group-title="Movies",Some Movie (2020)
http://s/movie/u/p/77.mkv`);
  assert.equal(header['url-tvg'], 'http://e/epg.xml');
  assert.equal(entries.length, 3);
  assert.deepEqual([entries[0].name, entries[0]['group-title'], entries[0]['tvg-id'], entries[0].ua], ['Kan 11 HD', 'Israel, Main', 'kan11.il', 'Foo/1']);
  assert.equal(entries[1]['group-title'], 'News');
  assert.equal(entries[2].url, 'http://s/movie/u/p/77.mkv');
});

test('xmltv time', () => {
  const t = xmltvTime('20261009120000 +0300');
  assert.equal(new Date(t.ms).toISOString(), '2026-10-09T09:00:00.000Z');
  assert.equal(t.wall, '2026-10-09:12-00');
});

test('xmltv incremental parse', () => {
  clear();
  const now = Date.UTC(2026, 9, 9, 9, 30);
  const xml = `<tv><channel id="kan11.il"><display-name>Kan 11</display-name></channel>
<programme start="20261009120000 +0300" stop="20261009130000 +0300" channel="kan11.il"><title lang="he">חדשות &amp; עוד</title><desc>Desc</desc></programme>
<programme start="20261009130000 +0300" stop="20261009140000 +0300" channel="kan11.il"><title>Next</title></programme></tv>`;
  const cut = xml.indexOf('<programme', xml.indexOf('</programme>'));
  const rest = parseChunk(xml.slice(0, cut + 20), now); // second programme split mid-element
  parseChunk(rest + xml.slice(cut + 20), now);
  const list = forChannel('kan11.il', '', now - 3600e3, now + 4 * 3600e3);
  assert.deepEqual(list.map((p) => p.t), ['חדשות & עוד', 'Next']);
  assert.equal(resolveId('', 'KAN 11 HD'), 'kan11.il');
});
