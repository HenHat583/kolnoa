import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseM3U, fillCatchup } from './iptv.js';

test('catch-up template placeholders', () => {
  const s = Date.UTC(2026, 9, 9, 18, 30), e = s + 3600e3, now = s + 7200e3;
  assert.equal(fillCatchup('?utc={utc}&lutc={lutc}&dur={duration}&t=${start}&day={Y}-{m}-{d}T{H}:{M}&x={unknown}&fmt={utc:Y-m-d}', s, e, now),
    `?utc=${s / 1000}&lutc=${now / 1000}&dur=3600&t=${s / 1000}&day=2026-10-09T18:30&x={unknown}&fmt=${s / 1000}`);
});

test('m3u catch-up header attributes', () => {
  const { header, entries } = parseM3U('#EXTM3U max-conn="2" url-tvg="http://e/x.xml" catchup-type="shift"\n#EXTINF:0 group-title="Israel" tvg-id="k" tvg-rec="7" catchup-days="7",9 Канал HD\n#EXTGRP:I\nhttp://s/1.m3u8');
  assert.deepEqual([header['max-conn'], header['catchup-type'], entries[0]['catchup-days'], entries[0].name, entries[0]['group-title']], ['2', 'shift', '7', '9 Канал HD', 'Israel']);
});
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

test('guide names: playlist notes dropped, English iptv-org names find the Hebrew guide channel', async () => {
  const epg = await import('./epg.js');
  assert.equal(epg.norm('5Gold (1080p)'), epg.norm('5GOLD'));
  assert.equal(epg.norm('JimJam Europe (720p) [Geo-blocked]'), epg.norm('JimJam Europe'));
  assert.ok(epg.keysOf('Kan 11 (1080p)').includes(epg.norm('כאן 11')));
  assert.ok(epg.keysOf('Keshet 12').includes(epg.norm('קשת')));
  assert.deepEqual(epg.keysOf('Some Channel'), [epg.norm('Some Channel')]);
});
