// Opening on Live TV was on by default (and saved) before state v3: existing installs open on Home once, a later choice stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kolnoa-store-'));
process.env.KOLNOA_DATA = dir;
const file = path.join(dir, 'state.json');
const store = await import('./store.js');

test('v2 state with startOnLive saved as true opens on Home once; turning it back on sticks', async () => {
  fs.writeFileSync(file, JSON.stringify({
    version: 2, account: null, addons: [], iptv: { sources: [] }, server: { encoder: 'auto' },
    profiles: [{ id: 'a' }, { id: 'b' }],
    data: { a: { library: {}, settings: { startOnLive: true, seekStep: 30 } }, b: { library: {}, settings: { startOnLive: true } } },
  }));
  let st = await store.load();
  assert.equal(st.version, 3);
  assert.equal(st.data.a.settings.startOnLive, false);
  assert.equal(st.data.b.settings.startOnLive, false);
  assert.equal(st.data.a.settings.seekStep, 30); // other settings kept
  st.data.a.settings.startOnLive = true;
  store.save();
  st = await store.load();
  assert.equal(st.data.a.settings.startOnLive, true);
  assert.equal(store.createProfile({ name: 'New' }) && store.data(st.profiles.at(-1).id).settings.startOnLive, false);
  fs.rmSync(dir, { recursive: true, force: true });
});
