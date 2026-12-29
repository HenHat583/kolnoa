import assert from 'node:assert/strict';
import * as pics from './guidepics.js';

// Kan 11 by its guide id, by its tvg-id and by its name; a channel BobTV doesn't know.
assert.equal(pics.rowOf({ name: 'x' }, 'כאן.11.il')[2], '3370462');
assert.equal(pics.rowOf({ name: 'x', epgId: 'Kan11.il' })[2], '3370462');
assert.equal(pics.rowOf({ name: 'Kan 11' })[2], '3370462');
assert.equal(pics.rowOf({ name: 'CNN' }), undefined);
assert.equal(pics.lineOf(pics.rowOf({ name: 'ynet Live' })), 'News and live broadcasts from ynet');

const H = 3600e3, t0 = Date.UTC(2026, 11, 29, 6);
const answer = [
  { live: { id: '3370462' }, since: new Date(t0).toISOString(), till: new Date(t0 + 2 * H).toISOString(), title: 'Morning', images: { '16x9': [{ url: '//cdn/a.jpg?dsth=1' }] } },
  { live: { id: '3370462' }, since: new Date(t0 + 2 * H).toISOString(), till: new Date(t0 + 3 * H).toISOString(), title: 'News', images: {} },
];
let calls = 0;
await pics.fetchPictures(['3370462'], t0, async () => { calls++; return { ok: true, json: async () => answer }; });
assert.equal(calls, 2); // today and tomorrow, one request each (7 channels a request)
await pics.fetchPictures(['3370462'], t0 + 60e3, async () => { calls++; });
assert.equal(calls, 2, 'asked again within 30 min');
// the guide's times differ by a few minutes: the one running most of the same time gives its picture; same name elsewhere too
const out = pics.withPictures([{ s: t0 + 5 * 60e3, e: t0 + 2 * H, t: 'Morning' }, { s: t0 + 2 * H, e: t0 + 3 * H, t: 'News' }, { s: t0 + 26 * H, e: t0 + 27 * H, t: 'Morning' }], '3370462');
assert.deepEqual(out.map((p) => p.p || ''), ['https://cdn/a.jpg', '', 'https://cdn/a.jpg']);
assert.equal(pics.held('3370462').length, 2);
console.log('guidepics ok');

{ // BobTV's page order for an Israeli list
  const { bobChannels } = await import('./guidepics.js');
  const l = bobChannels([
    { id: 'a', name: '5Gold (1080p)', epgId: 'Sport5Gold.il@SD', group: 'Sports' },
    { id: 'b', name: 'Keshet 12 [Not 24/7]', epgId: 'Keshet12.il@SD', group: 'General' },
    { id: 'c', name: 'Kan 11', epgId: 'Kan11.il@SD', group: 'Undefined' },
    { id: 'd', name: 'Economy Channel', epgId: 'EconomyChannel.il@SD', group: 'Business' },
    { id: 'e', name: "Ma'an TV", epgId: 'MaanTV.il@SD', group: 'News' },
  ]);
  assert.deepEqual(l.map((c) => c.id), ['c', 'b', 'd', 'a']);
  assert.equal(l[1].name, 'Keshet 12'); assert.equal(l[0].group, 'General'); assert.equal(l[3].group, 'Sports');
  assert.equal(bobChannels([{ id: 'x', name: 'CNN (720p)', epgId: 'CNN.us', group: 'News' }])[0].name, 'CNN (720p)');
  console.log('bobChannels ok');
}
