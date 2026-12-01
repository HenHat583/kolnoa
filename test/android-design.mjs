// Design screenshots of the native app on an emulator, with real artwork (public Cinemeta catalog) plus the fake playlist.
//   node test/android-design.mjs --tv|--phone [prefix]   → test/.out/design/<prefix>-<flavor>-*.png
// Like android.mjs it wipes the app's data, so it only runs on emulators.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, OUT, PROVIDER, args, sleep, waitFor, provider, api, assert } from './lib.mjs';

const TV = !args.has('--phone');
const FLAVOR = TV ? 'tv' : 'mobile';
const prefix = process.argv.slice(2).find((a) => !a.startsWith('--')) || 'shot';
const SDK = process.env.ANDROID_HOME || path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk');
const ADB = path.join(SDK, 'platform-tools', 'adb.exe');
const PORT = TV ? 6400 : 6402, SERIAL = `emulator-${PORT}`, AVD = TV ? 'kolnoa_tv' : 'kolnoa_phone';
const PKG = TV ? 'com.kolnoa.app.tv' : 'com.kolnoa.app';
const FWD = TV ? 18787 : 18788;
const APK = path.join(ROOT, 'android-native', 'app', 'build', 'outputs', 'apk', FLAVOR, 'debug', `app-${FLAVOR}-debug.apk`);
const dir = path.join(OUT, 'design');
fs.mkdirSync(dir, { recursive: true });

const adb = (...a) => execFileSync(ADB, ['-s', SERIAL, ...a], { maxBuffer: 64 << 20, timeout: 120_000 });
const sh = (c) => adb('shell', c).toString().trim();
const key = async (...k) => { for (const x of k) { sh(`input keyevent KEYCODE_${x}`); await sleep(450); } };
const shot = async (name, wait = 1500) => { await sleep(wait); fs.writeFileSync(path.join(dir, `${prefix}-${FLAVOR}-${name}.png`), adb('exec-out', 'screencap', '-p')); console.log('  ' + name); };
const tap = (x, y) => sh(`input tap ${x} ${y}`);
/** Taps the centre of the first element whose text or description matches. */
const tapText = (re) => {
  sh('uiautomator dump /sdcard/k.xml');
  const xml = adb('exec-out', 'cat', '/sdcard/k.xml').toString();
  for (const [, a] of xml.matchAll(/<node ([^>]*?)\/?>/g)) {
    const t = (/ text="([^"]*)"/.exec(a) || [])[1], d = (/ content-desc="([^"]*)"/.exec(a) || [])[1];
    if (re.test(t || '') || re.test(d || '')) { const [x1, y1, x2, y2] = a.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number); return tap((x1 + x2) >> 1, (y1 + y2) >> 1); }
  }
  throw new Error(`nothing matches ${re}`);
};

await provider();
if (!execFileSync(ADB, ['devices']).toString().includes(SERIAL)) {
  fs.rmSync(path.join(os.tmpdir(), 'AndroidEmulator'), { recursive: true, force: true });
  spawn(path.join(SDK, 'emulator', 'emulator.exe'), ['-avd', AVD, '-ports', `${PORT},${PORT + 1}`, '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-no-metrics', '-gpu', 'swiftshader_indirect'], { detached: true, stdio: 'ignore' }).unref();
  assert(await waitFor(async () => { try { return sh('getprop sys.boot_completed') === '1'; } catch { return false; } }, 300_000, 3000), 'emulator did not boot');
  await sleep(5000);
}
adb('install', '-r', '-d', APK);
sh(`pm clear ${PKG}`);
const launch = async () => {
  sh(`am force-stop ${PKG}`); sh(`am start -n ${PKG}/com.kolnoa.app.MainActivity`);
  execFileSync(ADB, ['-s', SERIAL, 'forward', `tcp:${FWD}`, 'tcp:8787']);
  assert(await waitFor(async () => (await fetch(`http://127.0.0.1:${FWD}/api/state`)).ok, 60_000), 'engine did not start');
};
await launch();
const call = api(`http://127.0.0.1:${FWD}`);
const cinemeta = 'https://v3-cinemeta.strem.io/manifest.json';
const cm = await (await fetch(cinemeta)).json();
const kt = await (await fetch(`${PROVIDER}/addon/manifest.json`)).json();
await call('POST', '/api/profiles', { name: 'Noa', avatar: '🦊', color: '#F59E0B' });
await call('POST', '/api/profiles', { name: 'Kids', avatar: '🐼', color: '#10B981', kids: true });
await call('PUT', '/api/addons', [{ transportUrl: cinemeta, manifest: cm, flags: {} }, { transportUrl: 'http://10.0.2.2:8901/addon/manifest.json', manifest: kt, flags: {} }]);
await call('POST', '/api/iptv/sources', { type: 'm3u', name: 'Fake', url: 'http://10.0.2.2:8901/list.m3u' });
await waitFor(async () => (await call('GET', '/api/iptv/channels')).length, 30_000);
await launch();
await shot('profiles', 6000);
const { w, h } = (() => { const m = /(\d+)x(\d+)/.exec(sh('wm size')); return { w: +m[1], h: +m[2] }; })();
if (TV) {
  await key('DPAD_CENTER'); await shot('home', 9000);
  await key('DPAD_RIGHT'); await key('DPAD_RIGHT'); await shot('home-focus', 3000);
  await key('DPAD_DOWN'); await shot('home-row2', 3000);
  await key('DPAD_LEFT', 'DPAD_LEFT', 'DPAD_LEFT', 'DPAD_LEFT'); await shot('rail-open', 1500);
  await key('DPAD_RIGHT'); await key('DPAD_CENTER'); await shot('detail', 6000);
  await key('BACK'); await key('DPAD_LEFT', 'DPAD_LEFT', 'DPAD_LEFT', 'DPAD_LEFT', 'DPAD_UP', 'DPAD_UP', 'DPAD_UP', 'DPAD_UP', 'DPAD_DOWN', 'DPAD_CENTER'); await shot('live', 5000);
} else {
  tapText(/^Noa$/); await shot('home', 9000);
  sh(`input swipe ${w / 2} ${h * 0.8} ${w / 2} ${h * 0.25} 400`); await shot('home-scrolled', 2500);
  tap(w / 2, h * 0.3); await shot('detail', 6000);
}
console.log(`shots in ${dir}`);
