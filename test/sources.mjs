// Engine suite: removing one of two IPTV playlists removes everything it brought to Live TV and nothing of the other's,
// at once and after a restart, also when its cache file can't be deleted. Fake provider only.
//   node test/sources.mjs
import fs from 'node:fs';
import path from 'node:path';
import { PROVIDER, provider, engine, seed, addSecond, savedFor, api, testerId, waitFor, report, assert } from './lib.mjs';

const r = report('sources');
await provider();
let e = await engine('sources'), call = api(e.base), pid, first, second, secondId;
const tvOf = async () => (await call('GET', '/api/state?profile=' + pid)).profileData.tv;
const epgIds = async () => (await call('GET', '/api/iptv/epg-channels')).map((c) => c.id).sort().join();
const guideOf = async (ids) => Object.values(await call('POST', '/api/iptv/epg', { ids })).flat().length;

await r.step('two playlists, both customised', async () => {
  await seed(e.base);
  pid = await testerId(call);
  ({ first, second, id: secondId } = await addSecond(call));
  await call('PUT', `/api/p/${pid}/tv`, savedFor(first, second));
  await call('PUT', '/api/iptv/epg-map', { [first[1].id]: 'kt1', [second[0].id]: 'ks2' });
  assert(await waitFor(async () => (await epgIds()) === 'ks1,ks2,kt1,kt2', 15_000), 'guides: ' + await epgIds());
  assert(await waitFor(async () => (await guideOf([second[0].id])) > 0, 15_000), 'no guide for the second playlist');
});

const onlyFirst = async () => {
  const chs = await call('GET', '/api/iptv/channels');
  assert(chs.map((c) => c.name).join() === 'Kolnoa Test 1,Kolnoa Test 2', 'channels: ' + chs.map((c) => c.name));
  assert(chs[1].epgMapped, "the other playlist's guide match is gone");
  const tv = await tvOf(), ids = first.map((c) => c.id);
  assert(!JSON.stringify(tv).includes(secondId), 'left over: ' + JSON.stringify(tv));
  const want = savedFor(first, []);
  for (const k of ['favorites', 'recent', 'hidden', 'numbers', 'channelOrder']) assert(JSON.stringify(tv[k]) === JSON.stringify(want[k]), `${k} of the other playlist changed: ${JSON.stringify(tv[k])}`);
  assert(!(await guideOf(second.map((c) => c.id))), 'the removed channels still have a guide');
  assert(await waitFor(async () => (await epgIds()) === 'kt1,kt2', 15_000), 'guides: ' + await epgIds());
  assert(await waitFor(async () => (await guideOf(ids)) > 0, 15_000), "the other playlist's guide is gone");
};

await r.step('remove one, with its cache file undeletable: only the other is left', async () => {
  const f = path.join(e.data, 'iptv', secondId + '.json');
  fs.rmSync(f); fs.mkdirSync(path.join(f, 'x'), { recursive: true }); fs.writeFileSync(path.join(f, 'x', 'y'), '');
  const lock = process.platform === 'win32' ? fs.opendirSync(path.join(f, 'x')) : null; // an open handle: Windows can't delete it
  try {
    await call('DELETE', '/api/iptv/sources/' + secondId);
    await onlyFirst();
  } finally { lock?.closeSync(); }
});

await r.step('the same after a restart', async () => {
  await e.stop();
  e = await engine('sources', { keep: true }); call = api(e.base);
  await onlyFirst();
});

await r.step('removed while it is being refreshed: does not come back', async () => {
  const st = await call('POST', '/api/iptv/sources', { type: 'm3u', name: 'Second', url: PROVIDER + '/list2.m3u?wait=1500' });
  const id = st.iptvSources.find((s) => s.name === 'Second').id;
  const refresh = call('POST', `/api/iptv/sources/${id}/refresh`).then(() => 'refreshed', (x) => x.message);
  await new Promise((res) => setTimeout(res, 300));
  await call('DELETE', '/api/iptv/sources/' + id);
  const out = await refresh;
  assert(/removed/.test(out), 'refresh said: ' + out);
  assert(!fs.existsSync(path.join(e.data, 'iptv', id + '.json')), 'its cache file came back');
  await onlyFirst();
});
await e.stop();
r.done();
