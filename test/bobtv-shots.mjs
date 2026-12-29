// Kolnoa's Live TV next to BobTV's, screen by screen (test/.out/bobtv-match: b-* = BobTV, k-* = Kolnoa, side-* = both).
// The emulator's own engine gets the public iptv-org Israeli playlist Hen's desktop app has (read only; never his provider).
//   node test/bobtv-shots.mjs --tv|--phone [--port=5880] [--apk=<file>] [--keep]   (needs the emulator running)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, OUT, args, arg, sleep, waitFor, api, assert, HENS_STATE } from './lib.mjs';

const TV = !args.has('--phone');
const FLAVOR = TV ? 'tv' : 'mobile', PKG = TV ? 'com.kolnoa.app.tv' : 'com.kolnoa.app', K = TV ? 'tv' : 'phone';
const SERIAL = `emulator-${arg('port', TV ? '5880' : '5882')}`, FWD = TV ? 18787 : 18788;
const APK = arg('apk') || path.join(ROOT, 'android-native', 'app', 'build', 'outputs', 'apk', FLAVOR, 'debug', `app-${FLAVOR}-debug.apk`);
const ADB = path.join(process.env.ANDROID_HOME || path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk'), 'platform-tools', 'adb.exe');
const dir = path.join(OUT, 'bobtv-match'); fs.mkdirSync(dir, { recursive: true });
const adb = (...a) => execFileSync(ADB, ['-s', SERIAL, ...a], { maxBuffer: 64 << 20, timeout: 120_000 });
const sh = (c) => adb('shell', c).toString().trim();
assert(/^emulator-/.test(SERIAL) && sh('getprop ro.kernel.qemu') === '1', 'emulators only');
const key = async (...k) => { for (const x of k) { sh(`input keyevent KEYCODE_${x}`); await sleep(450); } };
const shot = (name) => { const f = path.join(dir, `k-${K}-${name}.png`); fs.writeFileSync(f, adb('exec-out', 'screencap', '-p')); return f; };
const nodes = () => { sh('uiautomator dump /sdcard/k.xml'); return [...adb('exec-out', 'cat', '/sdcard/k.xml').toString().matchAll(/<node ([^>]*?)\/?>/g)].map(([, a]) => ({ t: (/ text="([^"]*)"/.exec(a) || [])[1] || '', d: (/ content-desc="([^"]*)"/.exec(a) || [])[1] || '', f: / focused="true"/.test(a), b: a.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number) })); };
const find = async (re, ms = 20_000) => waitFor(async () => nodes().find((x) => re.test(x.t) || re.test(x.d)), ms, 1000);
const tap = async (re) => { const n = await find(re); assert(n, `nothing matches ${re}`); sh(`input tap ${(n.b[0] + n.b[2]) >> 1} ${(n.b[1] + n.b[3]) >> 1}`); await sleep(800); };

// The reference picture of the same state next to Kolnoa's (scaled to one height), when there is one.
function side(name, ref) {
  const b = path.join(dir, `b-${K}-${ref || name}.png`), k = path.join(dir, `k-${K}-${name}.png`);
  if (!fs.existsSync(b) || !fs.existsSync(k)) return;
  const h = TV ? 540 : 1200;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', b, '-i', k, '-filter_complex', `[0]scale=-2:${h}[a];[1]scale=-2:${h}[b];[a][b]hstack`, path.join(dir, `side-${K}-${name}.png`)]);
}

try { adb('install', '-r', '-d', APK); } catch { try { adb('uninstall', PKG); } catch {} adb('install', APK); }
sh(`pm clear ${PKG}`);
sh(`am start -n ${PKG}/com.kolnoa.app.MainActivity`);
execFileSync(ADB, ['-s', SERIAL, 'forward', `tcp:${FWD}`, 'tcp:8787']);
assert(await waitFor(async () => (await fetch(`http://127.0.0.1:${FWD}/api/state`).catch(() => ({}))).ok, 60_000), 'engine never answered');
const call = api(`http://127.0.0.1:${FWD}`);
const src = JSON.parse(fs.readFileSync(HENS_STATE, 'utf8')).iptv.sources.find((s) => s.type === 'm3u' && s.enabled && new URL(s.url).hostname === 'iptv-org.github.io');
assert(src, 'expected the public iptv-org playlist');
await call('POST', '/api/iptv/sources', { type: 'm3u', name: src.name, url: src.url });
await waitFor(async () => { const e = (await call('GET', '/api/state')).server?.epg; return e && !e.loading && e; }, 150_000, 3000);
// the programme pictures (FreeTV) come with the first guide request
const ids = (await call('GET', '/api/iptv/channels')).map((c) => c.id);
await call('POST', '/api/iptv/epg', { ids, from: Date.now(), to: Date.now() + 1 });
await sleep(8000);
const sched = await call('POST', '/api/iptv/epg', { ids, from: Date.now(), to: Date.now() + 1 });
const withPic = Object.entries(sched).filter(([k, l]) => k !== '_lines' && l.some((p) => p.p)).length;
console.log(K, 'channels', ids.length, 'with a programme now', Object.values(sched).filter((l) => Array.isArray(l) && l.length).length, 'with a picture', withPic);

sh(`am force-stop ${PKG}`); sh(`am start -n ${PKG}/com.kolnoa.app.MainActivity`); await sleep(6000);
await tap(/^Main$/).catch(() => {}); await sleep(2500); // the profile picker, when it shows
if (TV) { // by the remote, as on a TV: the side menu, down to Live TV, OK
  await key('DPAD_LEFT', 'DPAD_LEFT');
  const on = () => { const ns = nodes(), t = ns.find((n) => n.t === 'Live TV'), f = ns.find((n) => n.f); return t && f && f.b[1] <= t.b[1] && f.b[3] >= t.b[3]; };
  for (let i = 0; i < 6 && !on(); i++) await key('DPAD_DOWN');
  await key('DPAD_CENTER');
}
else await tap(/^Live TV$/);
await sleep(9000); shot('live'); side('live');
if (TV) {
  await key('DPAD_RIGHT'); await sleep(1500); shot('live-focus2'); side('live-focus2');
  await key('DPAD_UP'); await sleep(1200); shot('live-chip'); side('live-chip');
  await key('DPAD_UP'); await sleep(1200); shot('live-guidebtn'); side('live-guidebtn');
  await key('DPAD_CENTER'); await sleep(9000); shot('guide'); side('guide');
  await key('DPAD_RIGHT', 'DPAD_RIGHT'); await sleep(2500); shot('guide-later'); side('guide-later');
  await key('BACK'); await sleep(2500);
} else {
  await tap(/^TV guide$/); await sleep(9000); shot('guide'); side('guide');
  await tap(/Horizontal guide, tap/); await sleep(4000); shot('guide-vertical'); side('guide-vertical');
  await tap(/Vertical guide, tap/); await sleep(1500);
  await key('BACK'); await sleep(2500);
}

// the live player on a public channel (iptv-org), never Hen's provider
{
  const n = await find(/^(Kan 11|Keshet 12|Channel 13)\b/, 10_000);
  assert(n, 'no Israeli channel tile');
  sh(`input tap ${(n.b[0] + n.b[2]) >> 1} ${(n.b[1] + n.b[3]) >> 1}`);
  const opened = await waitFor(async () => (await call('GET', '/api/state')).server.liveSessions > 0, 30_000, 1000);
  console.log(K, 'live session opened:', !!opened);
  await sleep(2500); shot('player-open'); side('player-open');
  await sleep(9000); shot('player-playing'); side('player-playing');
  if (TV) {
    await key('DPAD_CENTER'); await sleep(1500); shot('player-panel'); side('player-panel');
    await key('DPAD_RIGHT'); await sleep(1200); shot('player-panel-next'); side('player-panel-next');
    await key('DPAD_LEFT'); await sleep(600); await key('DPAD_CENTER'); await sleep(3500); shot('player-guide'); side('player-guide');
    await key('DPAD_DOWN', 'DPAD_DOWN'); await sleep(1500); shot('player-guide-down'); side('player-guide-down');
    await key('BACK'); await sleep(800);
  } else {
    sh('input tap 1200 300'); await sleep(1200); shot('player-panel'); side('player-panel');
    await tap(/^TV guide$/); await sleep(4000); shot('player-guide'); side('player-guide');
    await key('BACK');
  }
  if (!args.has('--keep')) { await key('BACK'); await key('BACK'); }
}
console.log(K, 'done:', fs.readdirSync(dir).filter((f) => f.startsWith(`side-${K}`)).join(' '));
