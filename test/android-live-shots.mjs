// Live TV on an emulator with Hen's real playlist (read only: the same public M3U link his desktop app has, added to the
// emulator's own engine; his devices, account and data are not touched). Screenshots of the channel wall and the guide.
//   node test/android-live-shots.mjs --tv|--phone --port=5880 [--apk=<file>] [--tag=after]
// Needs the emulator running (e.g. after `android.mjs --keep`); wipes the app's data like android.mjs (emulators only).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, OUT, args, arg, sleep, waitFor, api, assert, HENS_STATE } from './lib.mjs';

const TV = !args.has('--phone');
const FLAVOR = TV ? 'tv' : 'mobile', PKG = TV ? 'com.kolnoa.app.tv' : 'com.kolnoa.app';
const SERIAL = `emulator-${arg('port', TV ? '5880' : '5882')}`, FWD = TV ? 18787 : 18788;
const APK = arg('apk') || path.join(ROOT, 'android-native', 'app', 'build', 'outputs', 'apk', FLAVOR, 'debug', `app-${FLAVOR}-debug.apk`);
const tag = arg('tag', 'after');
const ADB = path.join(process.env.ANDROID_HOME || path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk'), 'platform-tools', 'adb.exe');
const dir = path.join(OUT, 'live-shots'); fs.mkdirSync(dir, { recursive: true });
const adb = (...a) => execFileSync(ADB, ['-s', SERIAL, ...a], { maxBuffer: 64 << 20, timeout: 120_000 });
const sh = (c) => adb('shell', c).toString().trim();
assert(/^emulator-/.test(SERIAL) && sh('getprop ro.kernel.qemu') === '1', 'emulators only');
const key = async (...k) => { for (const x of k) { sh(`input keyevent KEYCODE_${x}`); await sleep(500); } };
const shot = (name) => fs.writeFileSync(path.join(dir, `${tag}-${FLAVOR}-${name}.png`), adb('exec-out', 'screencap', '-p'));
const nodes = () => { sh('uiautomator dump /sdcard/k.xml'); return [...adb('exec-out', 'cat', '/sdcard/k.xml').toString().matchAll(/<node ([^>]*?)\/?>/g)].map(([, a]) => ({ t: (/ text="([^"]*)"/.exec(a) || [])[1] || '', d: (/ content-desc="([^"]*)"/.exec(a) || [])[1] || '', b: a.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number) })); };
const tapText = async (re) => { const n = await waitFor(async () => nodes().find((x) => re.test(x.t) || re.test(x.d)), 20_000, 1000); assert(n, `nothing matches ${re}`); sh(`input tap ${(n.b[0] + n.b[2]) >> 1} ${(n.b[1] + n.b[3]) >> 1}`); await sleep(800); };

try { adb('install', '-r', '-d', APK); } catch { try { adb('uninstall', PKG); } catch {} adb('install', APK); }
sh(`pm clear ${PKG}`);
sh(`am start -n ${PKG}/com.kolnoa.app.MainActivity`);
execFileSync(ADB, ['-s', SERIAL, 'forward', `tcp:${FWD}`, 'tcp:8787']);
assert(await waitFor(async () => (await fetch(`http://127.0.0.1:${FWD}/api/state`).catch(() => ({}))).ok, 60_000), 'engine never answered');
const call = api(`http://127.0.0.1:${FWD}`);
const state = await call('GET', '/api/state');
assert(!state.account && !state.iptvSources.length, 'expected a clean, signed-out emulator');
const src = JSON.parse(fs.readFileSync(HENS_STATE, 'utf8')).iptv.sources.find((s) => s.type === 'm3u' && s.enabled && new URL(s.url).hostname === 'iptv-org.github.io');
assert(src, 'expected the public iptv-org playlist');
await call('POST', '/api/iptv/sources', { type: 'm3u', name: src.name, url: src.url });
const epg = await waitFor(async () => { const e = (await call('GET', '/api/state')).server?.epg; return e && !e.loading && e.channels >= 0 && e; }, 150_000, 3000);
console.log(tag, FLAVOR, 'guide', JSON.stringify(epg));
sh(`am force-stop ${PKG}`); sh(`am start -n ${PKG}/com.kolnoa.app.MainActivity`); await sleep(6000);
await tapText(/^Main$/).catch(() => {}); await sleep(3000); // the profile picker, when it shows
if (TV) { await key('DPAD_LEFT', 'DPAD_LEFT'); for (let i = 0; i < 3; i++) await key('DPAD_DOWN'); await tapText(/^Live TV$/); }
else await tapText(/^Live TV$/);
await sleep(8000); shot('live');
await tapText(/^TV guide$/); await sleep(8000); shot('guide');
const shown = nodes().filter((n) => /[֐-׿]/.test(n.t)).length;
console.log(tag, FLAVOR, 'Hebrew programme titles on the guide screen:', shown);
const ids = (await call('GET', '/api/iptv/channels')).map((c) => c.id);
const now = Date.now();
const schedule = await call('POST', '/api/iptv/epg', { ids, from: now, to: now + 1 });
const live = (await call('GET', '/api/state')).server.liveSessions;
const current = Object.values(schedule).filter((list) => list.length).length;
console.log(tag, FLAVOR, 'channels with current programmes', current, '/', ids.length, 'live sessions', live);
assert(!live, 'guide test opened a live session');
if (tag !== 'before') assert(current && shown, 'no real programmes on the guide');

// --watch: the full-screen live player on a public iptv-org channel (never Hen's provider): info card, browsing another
// channel, the channel list, the controls.
if (args.has('--watch')) {
  sh('input keyevent KEYCODE_BACK'); await sleep(2500); // the guide → the wall
  let opened = false;
  // The wall opens on the first channels: Kan 11 & co. if they are in view, else the first tiles with something on now.
  const tiles = nodes().filter((x) => /, now: /.test(x.d)).map((x) => new RegExp('^' + x.d.split(',')[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  for (const re of [/^Kan 11/, /^Keshet 12/, ...tiles.slice(0, 4)]) {
    const n = nodes().find((x) => re.test(x.d) || re.test(x.t));
    if (!n) continue;
    sh(`input tap ${(n.b[0] + n.b[2]) >> 1} ${(n.b[1] + n.b[3]) >> 1}`); await sleep(1500);
    if (nodes().some((x) => /Watch|other channels/.test(x.t))) { await tapText(/^Watch$/).catch(() => {}); }
    opened = await waitFor(async () => (await call('GET', '/api/state')).server.liveSessions > 0 || nodes().some((x) => /other channels|Channel list/.test(x.t + x.d)), 30_000, 1500);
    if (opened) { console.log(tag, FLAVOR, 'watching', re.source); break; }
  }
  assert(opened, 'no public channel opened');
  await sleep(6000); // the stream starts; the info card shows on opening
  await key('CHANNEL_DOWN'); await key('CHANNEL_UP'); await sleep(2500); shot('watch-info');
  if (TV) {
    await key('DPAD_RIGHT'); await sleep(2000); shot('watch-browse'); await key('BACK'); await sleep(1500);
    await key('DPAD_CENTER'); await sleep(3500); shot('watch-list'); await key('BACK'); await sleep(1500);
    await key('DPAD_UP'); await sleep(200); await key('MEDIA_PLAY_PAUSE'); await sleep(200); await key('MEDIA_PLAY_PAUSE'); await sleep(1500); shot('watch-controls');
  } else {
    sh('input tap 1700 540'); await sleep(1500); shot('watch-controls');
    await tapText(/^Channel list$/).catch(() => {}); await sleep(3500); shot('watch-list');
  }
  await key('BACK'); await key('BACK');
}
