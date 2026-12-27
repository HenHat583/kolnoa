// Android end-to-end suite on an emulator: installs the native app, seeds its on-device engine through
// `adb forward`, then drives the real UI — D-pad keys on TV, taps on the phone — and checks playback by
// comparing screen frames. Fake provider by default. --real adds current titles from a read-only copy of the addons.
//   node test/android.mjs --tv [--build] [--apk=path] [--keep]       node test/android.mjs --phone …
// Wipes app data before the run, so it refuses anything but an emulator (emulator-NNNN).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, PROVIDER, args, arg, sleep, waitFor, provider, providerLog, seed, addSecond, savedFor, api, testerId, report, assert, REAL_SERIES, REAL_MOVIE, REAL_ANIME, realAddons, realLibrary } from './lib.mjs';

const TV = !args.has('--phone');
const FLAVOR = TV ? 'tv' : 'mobile';
const SDK = process.env.ANDROID_HOME || path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk');
const ADB = path.join(SDK, 'platform-tools', 'adb.exe');
const AVD = TV ? 'kolnoa_tv' : 'kolnoa_phone';
const PORT = +arg('port', TV ? 5570 : 5572); // not 64xx: Windows reserves 6360-7270 on some machines (netsh int ipv4 show excludedportrange protocol=tcp)
const SERIAL = arg('serial', `emulator-${PORT}`);
const PKG = TV ? 'com.kolnoa.app.tv' : 'com.kolnoa.app';
const FWD = TV ? 18787 : 18788;
const APK = arg('apk', path.join(ROOT, 'android-native', 'app', 'build', 'outputs', 'apk', FLAVOR, 'debug', `app-${FLAVOR}-debug.apk`));
const REAL = args.has('--real'); // Hen's real addons and current titles instead of the fake world
const r = report(`android-${FLAVOR}${REAL ? '-real' : ''}`);
assert(/^emulator-\d+$/.test(SERIAL), `refusing to wipe app data on ${SERIAL}: this suite only runs on emulators`);

const adb = (...a) => execFileSync(ADB, ['-s', SERIAL, ...a], { maxBuffer: 64 << 20, timeout: 120_000 });
const sh = (cmd) => adb('shell', cmd).toString().trim();
const key = async (...names) => { for (const k of names) { sh(`input keyevent KEYCODE_${k}`); await sleep(350); } };
const shot = (name) => { try { fs.writeFileSync(path.join(r.dir, name + '.png'), adb('exec-out', 'screencap', '-p')); } catch {} };

// ---- UI tree (Compose exposes text / content-desc / focus to uiautomator). Can fail while video animates.
function dump() {
  try {
    sh('uiautomator dump /sdcard/k.xml');
    const xml = adb('exec-out', 'cat', '/sdcard/k.xml').toString();
    return [...xml.matchAll(/<node ([^>]*?)\/?>/g)].map(([, a]) => {
      const at = (n) => (a.match(new RegExp(` ${n}="([^"]*)"`)) || [])[1] || '';
      const [x1, y1, x2, y2] = (at('bounds').match(/\d+/g) || [0, 0, 0, 0]).map(Number);
      const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#10;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
      return { text: unesc(at('text')), desc: unesc(at('content-desc')), focused: at('focused') === 'true', x: (x1 + x2) >> 1, y: (y1 + y2) >> 1, w: x2 - x1, h: y2 - y1, b: [x1, y1, x2, y2] };
    });
  } catch { return null; }
}
const label = (n) => `${n.text} ${n.desc}`.trim();
const find = (re, nodes = dump()) => nodes?.find((n) => re.test(n.text) || re.test(n.desc));
const waitText = (re, ms = 20_000) => waitFor(async () => find(re), ms, 800);
const tap = async (re, ms = 15_000) => {
  const n = await waitText(re, ms);
  assert(n, `nothing on screen matches ${re}`);
  sh(`input tap ${n.x} ${n.y}`); await sleep(600);
  return label(n);
};
/** The focused element's label. uiautomator reports the focused clickable with an empty text and its Text children as separate nodes,
 *  so the label is the clickable's own text plus the text of every node inside its bounds. */
const focusedLabel = () => {
  const nodes = dump(); if (!nodes) return null;
  return nodes.filter((n) => n.focused).map((f) => [label(f), ...nodes.filter((n) => n !== f && !n.focused && n.b[0] >= f.b[0] && n.b[1] >= f.b[1] && n.b[2] <= f.b[2] && n.b[3] <= f.b[3]).map(label)].filter(Boolean).join(' ')).join(' | ');
};
const OPPOSITE = { DPAD_UP: 'DPAD_DOWN', DPAD_DOWN: 'DPAD_UP', DPAD_LEFT: 'DPAD_RIGHT', DPAD_RIGHT: 'DPAD_LEFT' };
/** Presses `dir` until the focused element matches (D-pad navigation, like a remote); if it runs out, tries the opposite way
 *  (focus can enter a list at either end — e.g. the side menu lands on the profile avatar at the bottom). */
async function focus(re, dir, max = 14, batch = 1) {
  for (const d of [dir, OPPOSITE[dir]]) {
    for (let i = 0; i <= max; i++) {
      const f = focusedLabel();
      if (f && re.test(f)) return f;
      sh(`input keyevent ${Array(batch).fill('KEYCODE_' + d).join(' ')}`); await sleep(350 * batch);
    }
  }
  throw new Error(`focus never reached ${re} pressing ${dir} (focused: ${focusedLabel()})`);
}

/** Shows the player controls without toggling them: a tap would hide them if they were up; Down only ever shows them. */
async function showControls(re) {
  // On a phone the first D-pad press only takes the window out of touch mode, so press until the controls are up.
  for (let i = 0; i < 3; i++) { await key('DPAD_DOWN'); if (await waitText(re, 3000)) return; }
  throw new Error(`controls never showed ${re}`);
}
/** Phone: swipe the page up until `re` is on screen. */
async function scrollTo(re, tries = 14) {
  for (let i = 0; i < tries && !find(re); i++) { const { w, h } = frame(); sh(`input swipe ${w >> 1} ${Math.round(h * 0.75)} ${w >> 1} ${Math.round(h * 0.3)} 300`); await sleep(700); }
  return find(re);
}

// ---- playback check: raw frames 2.5 s apart; a region clear of the spinner and control bars must change.
function frame() {
  const b = adb('exec-out', 'screencap');
  const w = b.readUInt32LE(0), h = b.readUInt32LE(4);
  const hdr = b.length - w * h * 4; // 12 or 16 bytes depending on the Android version
  return { w, h, px: b.subarray(hdr) };
}
function changed(a, b, [x0, y0, x1, y1] = [0.06, 0.22, 0.38, 0.62]) {
  let diff = 0, n = 0;
  for (let y = Math.floor(a.h * y0); y < a.h * y1; y += 7) for (let x = Math.floor(a.w * x0); x < a.w * x1; x += 7) {
    const i = (y * a.w + x) * 4; n++;
    if (Math.abs(a.px[i] - b.px[i]) + Math.abs(a.px[i + 1] - b.px[i + 1]) + Math.abs(a.px[i + 2] - b.px[i + 2]) > 30) diff++;
  }
  return diff / n;
}
async function playing(ms = 40_000, reg) {
  return waitFor(async () => { const a = frame(); await sleep(2500); const c = changed(a, frame(), reg); return c > 0.02 && c; }, ms, 1000);
}
// The player logs to logcat (tag KolnoaPlayer): state=2 is buffering, "discontinuity" a seek / reload.
const plog = () => sh('logcat -d -s KolnoaPlayer:I').split('\n').filter((l) => l.includes('KolnoaPlayer'));
// Logcat time "12-03 20:20:08.245" → ms of the day.
const at = (l) => { const m = / (\d\d):(\d\d):(\d\d)\.(\d{3}) /.exec(l); return m ? ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4] : 0; };
/** Mean brightness (0-255) of a region (fractions of the screen): an empty black box reads ~0. */
function brightness(f, [x0, y0, x1, y1]) {
  let sum = 0, n = 0;
  for (let y = Math.floor(f.h * y0); y < f.h * y1; y += 5) for (let x = Math.floor(f.w * x0); x < f.w * x1; x += 5) { const i = (y * f.w + x) * 4; sum += (f.px[i] + f.px[i + 1] + f.px[i + 2]) / 3; n++; }
  return sum / n;
}

// ---- emulator + app
async function emulator() {
  if (execFileSync(ADB, ['devices']).toString().includes(SERIAL)) return;
  fs.rmSync(path.join(os.tmpdir(), 'AndroidEmulator'), { recursive: true, force: true }); // stale crash-report prompts block boot
  spawn(path.join(SDK, 'emulator', 'emulator.exe'), ['-avd', AVD, '-ports', `${PORT},${PORT + 1}`, '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot', '-no-metrics', '-gpu', arg('gpu', 'host')], // emulator 37 dropped the swiftshader GLES backend on this machine
    { detached: true, stdio: 'ignore' }).unref();
  const up = await waitFor(async () => { try { return sh('getprop sys.boot_completed') === '1'; } catch { return false; } }, 300_000, 3000);
  assert(up, `${AVD} did not boot`);
  await sleep(5000);
}
async function launch() {
  sh(`am force-stop ${PKG}`);
  sh(`am start -n ${PKG}/com.kolnoa.app.MainActivity`);
  execFileSync(ADB, ['-s', SERIAL, 'forward', `tcp:${FWD}`, 'tcp:8787']);
  assert(await waitFor(async () => (await fetch(`http://127.0.0.1:${FWD}/api/state`)).ok, 60_000), 'engine on the device never answered');
}

await provider();
await r.step('emulator boots', async () => { await emulator(); return `${SERIAL} Android ${sh('getprop ro.build.version.release')}`; });
await r.step('install app', async () => {
  if (args.has('--build')) execFileSync(path.join(ROOT, 'android-native', 'gradlew.bat'), [`assemble${TV ? 'Tv' : 'Mobile'}Debug`, '-PwithX86'], { cwd: path.join(ROOT, 'android-native'), stdio: 'inherit', shell: true });
  assert(fs.existsSync(APK), `no APK at ${APK} (use --build)`);
  // A release build (other signing key, e.g. left by an update test) blocks installing the debug one over it; the data is wiped anyway.
  try { adb('install', '-r', '-d', APK); } catch { try { adb('uninstall', PKG); } catch {} adb('install', APK); }
  sh(`pm clear ${PKG}`);
  return path.relative(ROOT, APK);
});
const call = api(`http://127.0.0.1:${FWD}`);
await r.step('engine starts on the device and accepts the test world', async () => {
  const t0 = Date.now();
  await launch();
  const st = await seed(`http://127.0.0.1:${FWD}`, { host: `10.0.2.2:${new URL(PROVIDER).port}` });
  await call('PUT', `/api/p/${await testerId(call)}/settings`, { subtitlesLanguage: 'heb' });
  const ch = await waitFor(async () => (await call('GET', '/api/iptv/channels')).length, 30_000);
  assert(ch === 2, `channels: ${ch}`);
  await launch(); // the UI reads state at start
  return `engine up in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${ch} channels`;
});

if (REAL) {
  await r.step("real: Hen's addons in place of the fake one; a current series and movie half watched", async () => {
    const n = await realAddons(call);
    await realLibrary(call, await testerId(call));
    await launch();
    await waitText(/Tester/, 40_000);
    if (TV) { await focus(/Tester/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); } else await tap(/^Tester$/);
    assert(await waitText(/Continue watching/, 60_000), 'Home has no Continue watching row');
    await sleep(3000); shot('r1-home');
    return `${n} addons`;
  });
  // Hen's card (from search, like a catalog row: Continue watching goes straight to the player): the title plays in the
  // card's top, muted, over its backdrop until the first frame — never a black box; Resume hands the same player on.
  const card = async (t) => {
    if (find(/^Browse$/)) { await key('BACK'); await sleep(1000); } // a card left open by a failed step
    const name = new RegExp(t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (t.addon ? '$' : '')); // anime: not "Jujutsu Kaisen 0" (the film)
    if (TV) {
      await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/^Search$/, 'DPAD_DOWN'); await key('DPAD_CENTER'); await sleep(1500);
      await key('DPAD_RIGHT'); await focus(/Search movies/, 'DPAD_UP', 4); await key('DPAD_CENTER'); await sleep(800);
    } else { await tap(/^Search$/); await tap(/Search movies/); }
    sh('input keyevent KEYCODE_MOVE_END'); for (let i = 0; i < 40; i++) sh('input keyevent KEYCODE_DEL');
    sh(`input text ${t.name.replace(/[^A-Za-z ]/g, '').replace(/ /g, '%s')}`);
    await sleep(1000); await key('BACK'); // the keyboard away
    // The poster picture (its description is the name), not the search field or the label under it.
    const hit = await waitFor(async () => (dump() || []).find((n) => name.test(n.desc)), 40_000, 800);
    assert(hit, `no ${t.name} in the search results`);
    sh('logcat -c');
    if (TV) { // results start at the left; a series can be in the row under the films
      let ok = false;
      for (let row = 0; row < 3 && !ok; row++) { await key('DPAD_DOWN'); ok = await focus(new RegExp('(?<!\\w )' + name.source), 'DPAD_LEFT', 8).then(() => true, () => false); }
      assert(ok, `no ${t.name} poster to focus`);
      await key('DPAD_CENTER');
    } else sh(`input tap ${hit.x} ${hit.y}`); // Down first: the field holds the same words
    const t0 = Date.now();
    const btn = await waitText(/^(Watch|Resume)/, 30_000);
    assert(btn, 'no preview card');
    await sleep(1200);
    const nodes = dump(), f0 = frame();
    // The media box: the card's top, above the logo / title (16:9 of the card's width).
    const logo = find(name, nodes) || btn;
    const top = Math.max(0.02, (logo.b[1] - f0.w * (TV ? 0.32 : 0.5)) / f0.h), bot = (logo.b[1] - 8) / f0.h;
    const reg = TV ? [0.25, top, 0.75, bot] : [0.12, top, 0.88, bot];
    const early = brightness(f0, reg);
    shot(`r2-card-${t.type}-start`);
    assert(early > 12, `the card's top is black (brightness ${early.toFixed(1)}) while the source loads`);
    // A disappearing backdrop or a source change can also change pixels. Compare only after a decoded frame.
    const decoded = await waitFor(async () => plog().find((l) => /preview frame pos=\d+ muted=true/.test(l)), 150_000);
    assert(decoded, 'no muted video frame rendered in the card');
    if (t.addon) assert(decoded.includes(`source=${t.addon} `), `the card picked another source: ${decoded}`);
    const moving = await playing(30_000, reg);
    const first = (Date.now() - t0) / 1000;
    shot(`r2-card-${t.type}-playing`);
    assert(moving, "the title never played in the card's top");
    assert(label(btn).includes('Resume') && (!t.ep || label(btn).includes(t.ep)), `button says ${label(btn)}`);
    if (TV) await key('DPAD_CENTER'); else await tap(/^Resume/);
    await sleep(4500); // wait out rotation and the controls before comparing two landscape frames
    const full = await playing(30_000);
    shot(`r3-full-${t.type}`);
    const log = plog();
    const h = log.findIndex((l) => / handoff pos=/.test(l)), a = log.findIndex((l) => / adopted pos=/.test(l));
    assert(h >= 0 && a > h, `the player was not handed over: ${log.slice(-8).join(' / ')}`);
    const hp = +/handoff pos=(\d+)/.exec(log[h])[1], ap = +/adopted pos=(\d+)/.exec(log[a])[1];
    const picture = log.slice(0, h).findLast((l) => l.includes('preview frame pos='));
    assert(picture && picture.includes('muted=true') && log[h].includes('playing=true') && log[a].includes('muted=false'), 'expected muted preview playing at handoff and sound enabled after Resume');
    const fp = +/frame pos=(\d+)/.exec(picture)[1];
    assert(Math.abs(fp - t.at * 1000) <= 5000 && hp - fp >= 1000, `preview position: ${fp} → ${hp} ms (expected playback from ${t.at} s)`);
    const jumps = log.slice(h).filter((l) => /discontinuity| state=1 /.test(l));
    assert(!jumps.length, `reloaded or jumped after Resume: ${jumps.join(' / ')}`);
    assert(ap >= hp && ap - hp <= at(log[a]) - at(log[h]) + 1000, `position jumped: ${hp} → ${ap} ms`);
    assert(hp >= t.at * 1000 - 5000, `the card did not start at the resume point: ${hp} ms`);
    assert(full, 'not playing full screen after Resume');
    await key('BACK'); await sleep(1500);
    return `backdrop ${early.toFixed(0)}/255 at once; picture moving in the card ${first.toFixed(1)} s after the tap; Resume: same player, ${(hp / 1000).toFixed(1)} → ${(ap / 1000).toFixed(1)} s, no reload/seek`;
  };
  await r.step(`real: ${REAL_SERIES.name} ${REAL_SERIES.ep} plays in the card; Resume continues it full screen`, () => card(REAL_SERIES));
  await r.step(`real: ${REAL_MOVIE.name} plays in the card; Resume continues it full screen`, () => card(REAL_MOVIE));
  await r.step(`real: anime ${REAL_ANIME.name} ${REAL_ANIME.ep}: the automatic source is ${REAL_ANIME.addon}`, () => card(REAL_ANIME));
  await finish();
}

await r.step('profile picker → home with the test catalogs', async () => {
  await waitText(/Tester/, 40_000);
  shot('01-profiles');
  if (TV) { await focus(/Tester/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); } else await tap(/^Tester$/); // focus starts on "Main"
  assert(await waitText(/Test movies/, 30_000), 'home never showed the "Test movies" row');
  shot('02-home');
});

await r.step('live TV: open a channel', async () => {
  if (TV) { await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/Live TV/, 'DPAD_DOWN'); await key('DPAD_CENTER'); }
  else await tap(/^Live TV$/);
  assert(await waitText(/Kolnoa Test 1/, 30_000), 'channel list empty');
  shot('03-channels');
  if (TV) { await key('DPAD_RIGHT', 'DPAD_RIGHT'); await focus(/Kolnoa Test 1/, 'DPAD_DOWN'); await key('DPAD_CENTER'); } else await tap(/Kolnoa Test 1/); // side menu → group list → channel list
  const t0 = Date.now();
  const c = await playing();
  shot('04-live');
  assert(c, 'live video never moved');
  return `picture moving after ${((Date.now() - t0) / 1000).toFixed(1)} s`;
});

await r.step('live TV: pause → behind live → resume', async () => {
  // OK opens the channel list now: Right shows the controls (focus on Pause) once the mini-guide that follows a zap is gone.
  if (TV) { await waitFor(async () => !find(/other channels/), 10_000); await key('DPAD_RIGHT'); await sleep(500); await key('DPAD_CENTER'); }
  else { sh('input tap 500 300'); await sleep(500); await tap(/^Pause$/); }
  await sleep(7000);
  const paused = await waitText(/Paused · .* behind live/, 8000);
  shot('05-paused');
  assert(paused, 'no "Paused · … behind live" note');
  if (TV) await key('DPAD_CENTER'); else await tap(/^Play$/);
  assert(await playing(20_000), 'did not resume');
  return label(paused);
});

await r.step('live TV: zap to the next channel', async () => {
  if (TV) await sleep(6000); // the controls hide by themselves while playing (Back would leave the player once they have)
  await key('CHANNEL_DOWN');
  const on2 = await waitText(/Kolnoa Test 2/, 10_000);
  assert(await playing(30_000), 'channel 2 did not play');
  shot('06-zap');
  assert(on2, 'channel name never changed to Kolnoa Test 2');
});

await r.step('live TV: the mini-guide shows another channel without switching; OK / Watch switches to it', async () => {
  // The mini-guide after the zap is gone by now: Info brings it back for 5 s, Right browses at once (the phone's › does the same;
  // a UI dump to find › can take longer than 5 s on the emulator). One dump checks both, browsing lasts 8 s.
  await sleep(6000); await key('INFO', 'DPAD_RIGHT');
  const browsing = await waitFor(async () => { const d = dump() || []; return d.some((x) => /OK: watch this channel|Tap Watch to switch/.test(x.text)) && d.some((x) => x.text === 'Kolnoa Test 1'); }, 6000);
  assert(browsing, 'not browsing channel 1 in the mini-guide');
  shot('06a-mini-guide'); // (no playing() check here: it takes seconds, and browsing ends by itself after 8 s)
  if (TV) await key('DPAD_CENTER'); else await tap(/^Watch$/);
  assert(await waitFor(async () => find(/^Kolnoa Test 1$/) && !find(/OK: watch|Tap Watch/), 8000), 'did not switch to channel 1');
  assert(await playing(30_000), 'channel 1 did not play');
});

await r.step('live TV: 0 = last channel', async () => {
  await key('0');
  assert(await waitText(/^Kolnoa Test 2$/, 8000), 'did not go back to channel 2');
  assert(await playing(30_000), 'channel 2 did not play');
});

await r.step('live TV: the channel list over the video; picking switches', async () => {
  if (TV) sh('input keyevent --duration 150 KEYCODE_DPAD_CENTER'); // held like a real remote: the release must not pick a channel
  else { await waitFor(async () => !find(/other channels/), 10_000); sh('input tap 600 300'); await tap(/^Channel list$/); }
  await sleep(1200); shot('06c0-after-ok');
  const open = await waitText(/^All channels$/, 15_000); // the UI dump can stall while video plays
  shot('06c-channel-list');
  assert(open, `no channel list (focus: ${focusedLabel()})`);
  if (TV) assert(/Kolnoa Test 2/.test(focusedLabel() || ''), `the remote is on ${focusedLabel()}, not the playing channel`);
  assert(await playing(15_000), 'the video stopped behind the list');
  if (TV) { await key('DPAD_UP'); await sleep(300); assert(/Kolnoa Test 1/.test(focusedLabel() || ''), `focus on ${focusedLabel()}`); await key('DPAD_CENTER'); }
  else await tap(/^Kolnoa Test 1$/);
  assert(await waitFor(async () => { const d = dump(); return d && !d.some((x) => x.desc === 'Playing now'); }, 5000), 'the list stayed open'); // (not "All channels": the mini-guide shows the group too)
  assert(await playing(30_000), 'channel 1 did not play');
  // What plays is saved as watched after 3 s (the mini-guide with the name is gone too fast for slow UI dumps)
  const ch1 = (await call('GET', '/api/iptv/channels')).find((c) => c.name === 'Kolnoa Test 1').id;
  assert(await waitFor(async () => (await call('GET', '/api/state?profile=' + await testerId(call))).profileData.tv.recent?.[0] === ch1, 10_000), 'not on channel 1');
});

await r.step('live TV: Back leaves the player', async () => {
  for (let i = 0; i < 3 && !find(/Kolnoa Test 1/); i++) await key('BACK');
  assert(await waitText(/Kolnoa Test 1/, 8000), 'still in the player after Back');
});

if (TV) await r.step('live TV (TV): the Guide button of a channel row is reachable with the D-pad', async () => {
  // Back from the player leaves focus in the side menu (the avatar) or nowhere
  if (!/Kolnoa Test/.test(focusedLabel() || '')) { await focus(/^Live TV/, 'DPAD_UP', 8); await key('DPAD_RIGHT', 'DPAD_RIGHT'); }
  await focus(/Kolnoa Test 1/, 'DPAD_UP');
  await key('DPAD_RIGHT');
  const f = focusedLabel() || '';
  shot('06b-row-right');
  assert(/^Guide$/.test(f), `Right from the channel row leaves focus on "${f.slice(0, 60)}": the row's Guide / Favourite buttons cannot be reached with a remote`);
});

await r.step('live TV: guide → an earlier programme plays from the archive', async () => {
  const before = (providerLog().match(/catchup/g) || []).length;
  // Touch on both flavours: the D-pad cannot reach the button on TV (previous step)
  const n = await waitText(/Kolnoa Test 1/, 10_000); const g = dump().filter((x) => x.desc === 'Guide').sort((a, b) => Math.abs(a.y - n.y) - Math.abs(b.y - n.y))[0]; sh(`input tap ${g.x} ${g.y}`);
  assert(await waitText(/On now · watch live/, 15_000), 'guide dialog never showed the current programme');
  shot('07-guide');
  if (TV) { await key('DPAD_UP', 'DPAD_UP'); await sleep(400); assert(/⏪/.test(focusedLabel() || ''), `focus on ${focusedLabel()}`); await key('DPAD_CENTER'); }
  else await tap(/⏪/);
  const used = await waitFor(async () => (providerLog().match(/catchup/g) || []).length > before, 20_000);
  const c = await playing(40_000);
  shot('07b-archive');
  assert(used, 'the provider never got a catch-up request');
  assert(c, 'the archive did not play');
  for (let i = 0; i < 3 && !find(/Kolnoa Test 1/); i++) await key('BACK');
  return 'catch-up playing';
});

let ch2Id;
await r.step('live TV: own channel number 12; the number keys reach it', async () => {
  for (let i = 0; i < 3 && !find(/Kolnoa Test 1/); i++) await key('BACK');
  const n = await waitText(/^Kolnoa Test 2$/, 10_000);
  if (TV) { // the remote only: a tap would put the TV in touch mode for the steps after
    if (!/Kolnoa Test/.test(focusedLabel() || '')) { await focus(/^Live TV/, 'DPAD_UP', 8); await key('DPAD_RIGHT', 'DPAD_RIGHT'); }
    await focus(/Kolnoa Test 2/, 'DPAD_DOWN', 4);
    await focus(/^Channel number$/, 'DPAD_RIGHT', 3);
    await key('DPAD_CENTER');
  } else {
    const b = dump().filter((x) => x.desc === 'Channel number').sort((a, c) => Math.abs(a.y - n.y) - Math.abs(c.y - n.y))[0];
    assert(b, 'no Channel number button on the row');
    sh(`input tap ${b.x} ${b.y}`);
  }
  assert(await waitText(/Number for Kolnoa Test 2/, 6000), 'no number dialog');
  await sleep(500); sh('input text 12'); await sleep(500);
  shot('07c-number');
  await key('ENTER'); // single-line field: Enter = Done = Save
  if (await waitText(/Number for Kolnoa Test 2/, 1500)) await tap(/^Save$/);
  const chs = await call('GET', '/api/iptv/channels');
  ch2Id = chs.find((c) => c.name === 'Kolnoa Test 2').id;
  const nums = await waitFor(async () => { const x = (await call('GET', '/api/state?profile=' + await testerId(call))).profileData.tv.numbers; return x[ch2Id] === 12 && x; }, 6000);
  assert(nums, 'number not saved');
  assert(await waitText(/^12$/, 5000), 'the row does not show 12');
  if (TV) { await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/Kolnoa Test 1/, 'DPAD_UP', 4); await key('DPAD_CENTER'); } else await tap(/^Kolnoa Test 1$/);
  assert(await playing(30_000), 'channel 1 did not play');
  await key('1', '2');
  assert(await waitText(/^Kolnoa Test 2$/, 8000), '1 2 did not reach channel 2');
  assert(await playing(30_000), 'channel 2 did not play');
  await sleep(3000); // watched long enough to count: the app reopens on it
  for (let i = 0; i < 3 && !find(/Kolnoa Test 1/); i++) await key('BACK');
  return 'Kolnoa Test 2 = 12';
});

await r.step('live TV: TV guide grid — pages in time; a future programme is set to record', async () => {
  if (TV) { // Back from the player can leave focus in the side menu: from there Right goes to the groups, Up from them to the button
    if (!/Kolnoa Test|channels|watched|Kolnoa test/.test(focusedLabel() || '')) { await focus(/^Live TV/, 'DPAD_UP', 8); await key('DPAD_RIGHT'); }
    else await key('DPAD_LEFT');
    await focus(/^TV guide$/, 'DPAD_UP', 10); await key('DPAD_CENTER');
  } else await tap(/^TV guide$/);
  assert(await waitText(/^Show 1-/, 15_000), 'the guide shows no programmes');
  const titles = () => new Set((dump() || []).map((x) => x.text).filter((t) => /^(● )?Show 1-/.test(t)));
  const first = titles();
  shot('07d-guide');
  if (TV) { assert(/Show 1-/.test(focusedLabel() || ''), `focus on ${focusedLabel()}`); for (let i = 0; i < 8; i++) await key('DPAD_RIGHT'); }
  else { await tap(/^Later$/); await tap(/^Later$/); }
  await sleep(800);
  const later = [...titles()].filter((t) => !first.has(t));
  assert(later.length, 'the window did not move');
  shot('07e-guide-later');
  const before = (await call('GET', '/api/recordings')).length;
  const title = TV ? (focusedLabel() || '').match(/Show 1-\d\d:\d\d/)?.[0] : later.at(-1);
  if (TV) await key('DPAD_CENTER'); else await tap(new RegExp('^' + title + '$'));
  const rec = await waitFor(async () => { const l = await call('GET', '/api/recordings'); return l.length > before && l.at(-1); }, 8000);
  assert(rec, 'no recording set from the guide');
  await call('POST', `/api/recordings/${rec.id}/stop`).catch(() => {});
  await call('DELETE', `/api/recordings/${rec.id}`).catch(() => {});
  await key('BACK');
  if (TV) await key('DPAD_LEFT'); // the remote back on the side menu, where the next step starts
  return `${later.length} later programmes; set “${rec.title}”`;
});

await r.step('movie: preview card → Watch → automatic source (404 skipped)', async () => {
  if (TV) { await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/^Home$/, 'DPAD_UP'); await key('DPAD_CENTER'); await waitText(/Test movies/, 15_000); await focus(/Test Movie/, 'DPAD_RIGHT', 3); await sleep(1200); shot('06d-poster-focus'); await key('DPAD_CENTER'); } // Right from the rail lands on the first poster once the rows are there
  else { // tap the poster picture (its label under it is not part of the tile), not the featured banner's title
    await tap(/^Home$/); await waitText(/Test movies/, 15_000);
    const n = (dump() || []).filter((x) => /^Test Movie$/.test(x.desc)).sort((p, q) => q.y - p.y)[0];
    assert(n, 'no Test Movie poster'); sh(`input tap ${n.x} ${n.y}`); await sleep(600);
  }
  // The poster opens its card: synopsis, cast, Watch (focused on TV) / Browse; the movie starts muted on top.
  if (!await waitText(/^Watch$|^Resume$/, 20_000)) {
    shot('07-no-card');
    let out; try { out = sh('uiautomator dump /sdcard/k.xml'); } catch (e) { out = String(e.stderr || e.message); }
    assert(false, `no preview card with Watch (picture 07-no-card; uiautomator: ${String(out).trim().slice(0, 200)})`);
  }
  assert(await waitText(/Starring/, 5000), 'card has no cast line');
  await sleep(4000);
  shot('07-card');
  await openWatch();
  const t0 = Date.now();
  const c = await playing(60_000);
  await sleep(3000); // let the first subtitle cue (Hebrew, drawn by the player — not in the UI tree) come up before the screenshot
  shot('08-movie');
  assert(c, 'movie never played');
  return `playing after ${((Date.now() - t0) / 1000).toFixed(1)} s (screenshot 08 should show Hebrew subtitles)`;
});

// Subtitle cues change every 5 s (test/fake-provider.mjs); a picture every ~2.5 s catches each of the six Hebrew lines.
/** Back until Home shows: the card opens the player from Home, so one Back (two when the controls are up). One more leaves the app. */
async function toHome() { for (let i = 0; i < 3 && !find(/Test movies/); i++) { await key('BACK'); await sleep(1500); } }
// Card → Watch. The card's player is handed to the full-screen one (same stream, no new load).
async function openWatch() {
  assert(await waitText(/^Watch$|^Resume$/, 20_000), 'no preview card with Watch');
  if (TV) await key('DPAD_CENTER'); else await tap(/^Watch$|^Resume$/);
}
const subShots = async (name) => { for (let i = 1; i <= 13; i++) { shot(`08s-${name}-${String(i).padStart(2, '0')}`); await sleep(1800); } };

await r.step('movie: Hebrew punctuation, file typed like most real Hebrew subtitles', async () => {
  await subShots('reversed');
  return 'pictures 08s-reversed-*: punctuation on the left end of each Hebrew line, dialogue dashes on the right';
});

await r.step('movie: Source picker lists the sources', async () => {
  if (TV) { await key('DPAD_DOWN'); await focus(/Source \d\/\d/, 'DPAD_RIGHT'); await key('DPAD_CENTER'); } // Down shows hidden controls and does nothing when they are up (Center would pause; Left/Right seek)
  else { await key('MEDIA_PAUSE'); await showControls(/Source \d\/\d/); await tap(/Source \d\/\d/); } // paused, the controls stay up and the screen can be read
  const ok = await waitText(/broken link/, 8000);
  shot('09-sources');
  assert(ok, 'source list does not show the broken-link source');
  await key('BACK');
});

await r.step('movie: "Picture and speed" menu', async () => {
  if (TV) { await key('DPAD_DOWN'); await focus(/Picture and speed/, 'DPAD_RIGHT', 8); await key('DPAD_CENTER'); } // (with the controls hidden, Left/Right would seek the video)
  else { await showControls(/Picture and speed/); await tap(/Picture and speed/); }
  const ok = await waitText(/Fill the screen/, 8000);
  shot('09b-picture-speed');
  assert(ok, 'the menu does not offer "Fill the screen (crop)"');
  const seen = ['Fit', 'Stretch', 'Normal', '1.5×'].filter((t) => find(new RegExp('^' + t + '$')));
  await key('BACK');
  if (!TV) await key('MEDIA_PLAY'); // resume (paused for the Source step)
  return `choices on screen: ${seen.join(', ')}`;
});

await r.step('movie: Fit / Fill / Stretch button in the controls cycles the picture', async () => {
  const seen = [];
  if (TV) { // paused meanwhile: the 2-minute test movie must not run out before the progress step
    await key('MEDIA_PAUSE'); await key('DPAD_DOWN'); await focus(/^Fit$/, 'DPAD_RIGHT', 10);
    for (const want of [/^Fill$/, /^Stretch$/, /^Fit$/]) { await key('DPAD_CENTER'); await sleep(600); if (want.test(focusedLabel() || '')) seen.push(want.source.slice(1, -1)); if (seen.length === 1) shot('09c-fill'); }
    await key('MEDIA_PLAY');
  } else {
    await key('MEDIA_PAUSE'); await showControls(/^Fit$/);
    for (const [from, want] of [[/^Fit$/, /^Fill$/], [/^Fill$/, /^Stretch$/], [/^Stretch$/, /^Fit$/]]) { await tap(from); if (await waitText(want, 4000)) seen.push(want.source.slice(1, -1)); if (seen.length === 1) shot('09c-fill'); }
    await key('MEDIA_PLAY');
  }
  assert(seen.join() === 'Fill,Stretch,Fit', `the button showed ${seen.join(' → ') || 'nothing'} (want Fill → Stretch → Fit)`);
  return 'Fit → Fill → Stretch → Fit (picture 09c: filled)';
});

if (!TV) await r.step('phone: swipe down on the right half → volume overlay, left half → brightness overlay', async () => {
  await showControls(/Source \d\/\d/); // the player must be in front
  const { w, h } = frame();
  const vol = () => +/volume is (\d+)/.exec(sh('cmd media_session volume --stream 3 --get'))[1];
  const out = [];
  for (let i = 0; i < 6; i++) sh('input keyevent KEYCODE_VOLUME_UP'); // start above 0: an earlier run can leave the emulator silent
  await sleep(1500); // let the system volume panel close
  for (const [kind, x] of [['volume', 0.8], ['brightness', 0.2]]) {
    const v0 = vol();
    // Swipe down (quieter / darker).
    const sw = spawn(ADB, ['-s', SERIAL, 'shell', `input swipe ${Math.round(w * x)} ${Math.round(h * 0.25)} ${Math.round(w * x)} ${Math.round(h * 0.6)} 6000`], { stdio: 'ignore' });
    await sleep(1500);
    let seen = null;
    for (let i = 0; i < 4 && !seen; i++) seen = find(new RegExp('^' + kind + '$'));
    shot(`09c-swipe-${kind}`);
    await new Promise((res) => sw.on('exit', res));
    const v1 = vol();
    assert(seen, `no "${kind}" overlay while dragging`);
    if (kind === 'volume') assert(v1 < v0, `volume stayed ${v0} → ${v1}`);
    out.push(kind === 'volume' ? `volume ${v0}→${v1}` : 'brightness overlay');
    await sleep(800);
  }
  return out.join(', ');
});

await r.step('movie: progress saved', async () => {
  await sleep(11_000);
  await toHome();
  const st = await call('GET', '/api/state?profile=' + await testerId(call));
  const s = st.profileData?.library?.ktm1?.state;
  assert(s?.timeOffset > 5, 'no saved position: ' + JSON.stringify(s));
  return `timeOffset ${Math.round(s.timeOffset)} s`;
});

await r.step('movie: Hebrew punctuation, file typed right to left (Subtitle check)', async () => {
  if (TV) {
    await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/^Home$/, 'DPAD_UP'); await key('DPAD_CENTER'); await waitText(/Test movies/, 15_000);
    // Continue watching (one tile) sits above Test movies now: Right until a row ends, then Down a row, then Right again.
    for (let i = 0, last = '', prev = ''; i < 10; i++) {
      const l = focusedLabel() || '';
      if (/Subtitle check/.test(l)) break;
      prev = prev === 'DPAD_RIGHT' && l === last ? 'DPAD_DOWN' : 'DPAD_RIGHT';
      await key(prev); last = l;
    }
    assert(/Subtitle check/.test(focusedLabel() || ''), 'could not reach the Subtitle check poster');
    await key('DPAD_CENTER');
  } else {
    await tap(/^Home$/);
    const { w, h } = frame();
    sh(`input swipe ${w >> 1} ${Math.round(h * 0.8)} ${w >> 1} ${Math.round(h * 0.35)} 400`); await sleep(1200);
    await tap(/Subtitle check/);
  }
  await openWatch();
  assert(await playing(60_000), 'Subtitle check never played');
  await subShots('typed-rtl');
  await toHome();
  return 'pictures 08s-typed-rtl-*: same layout as the reversed file';
});

// ---- Languages (ktm3): embedded English flagged default, addon Hebrew tagged "Hebrew", two audio tracks.
async function pickIn(button, item) {
  if (TV) { await key('DPAD_DOWN'); await focus(new RegExp(button), 'DPAD_RIGHT', 10); await key('DPAD_CENTER'); await sleep(800); await focus(item, 'DPAD_DOWN', 12); await key('DPAD_CENTER'); }
  else { await key('MEDIA_PAUSE'); await showControls(new RegExp(button)); await tap(new RegExp(button)); await sleep(800); await tap(item); await key('MEDIA_PLAY'); } // paused, uiautomator can read the screen
}
const switched = async (what, since, ok) => {
  const got = await waitFor(async () => plog().slice(since).find(ok), 10_000, 700);
  await sleep(4000);
  const after = plog().slice(since);
  assert(got, `${what}: the player never reported the new track (${after.join(' / ')})`);
  const jumps = after.filter((l) => /discontinuity| state=1 /.test(l));
  assert(!jumps.length, `${what} reloaded or jumped: ${jumps.join(' / ')}`);
  // Media3 re-enables the renderer of a newly chosen track: a stall of a few frames shows as state=2. Same position, no reload.
  let stall = 0;
  after.forEach((l, i) => { if (/ state=2 /.test(l)) { const end = after.slice(i + 1).find((x) => / state=3 /.test(x)); stall = Math.max(stall, end ? at(end) - at(l) : 99_999); } });
  assert(stall < 1000, `${what} buffered for ${stall} ms: ${after.join(' / ')}`);
  return `${what}: no reload, no seek${stall ? `, renderer re-enabled in ${stall} ms` : ', no buffering'}`;
};

await r.step('languages: Hebrew addon subtitles start over the default-flagged English', async () => {
  sh('logcat -c');
  if (TV) {
    await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/^Home$/, 'DPAD_UP'); await key('DPAD_CENTER'); await waitText(/Test movies/, 15_000);
    for (let i = 0, last = '', prev = ''; i < 12; i++) {
      const l = focusedLabel() || '';
      if (/Languages/.test(l)) break;
      prev = prev === 'DPAD_RIGHT' && l === last ? 'DPAD_DOWN' : 'DPAD_RIGHT';
      await key(prev); last = l;
    }
    assert(/Languages/.test(focusedLabel() || ''), 'could not reach the Languages poster');
    await key('DPAD_CENTER');
  } else {
    await tap(/^Home$/);
    const { w, h } = frame();
    sh(`input swipe ${w >> 1} ${Math.round(h * 0.8)} ${w >> 1} ${Math.round(h * 0.35)} 400`); await sleep(1200);
    if (!find(/Languages/)) { sh(`input swipe ${Math.round(w * 0.8)} ${Math.round(h * 0.5)} ${Math.round(w * 0.2)} ${Math.round(h * 0.5)} 400`); await sleep(1000); }
    await tap(/Languages/);
  }
  await openWatch();
  assert(await playing(60_000), 'Languages never played');
  const ext = await waitFor(async () => plog().find((l) => /external subtitles lang=Hebrew/.test(l)), 20_000, 1000);
  await sleep(2500);
  shot('10-languages-hebrew');
  const english = plog().filter((l) => /tracks text=\[[^\]]*\ben/.test(l));
  assert(ext, `Hebrew addon subtitles never chosen: ${plog().join(' / ')}`);
  // The embedded English is decoded, hidden, only as the timing reference that the Hebrew file is synced to.
  assert(!english.length || /reference=en/.test(ext), `English was on screen: ${english.join(' / ')}`);
  return `Hebrew chosen${english.length ? ', the embedded English decoded hidden as the timing reference' : ''} (picture 10 should show Hebrew)`;
});

await r.step('languages: the Hebrew file (2 s late) is synced to the embedded English, during the start', async () => {
  // The English track is read from the file itself as soon as its tracks are known (no need to wait for it to play).
  const sync = await waitFor(async () => plog().find((l) => /subtitle sync .*"applied":true/.test(l)), 60_000, 1000);
  await sleep(1500); shot('10b-languages-synced');
  const log = plog();
  assert(sync, `not synced: ${log.filter((l) => /subtitle (sync|reference)/.test(l)).join(' / ') || 'no sync attempt'}`);
  const o = /"offset":(-?[\d.]+)/.exec(sync)?.[1];
  assert(Math.abs(+o + 2) < 0.15, `synced by ${o} s, want -2`);
  const read = log.find((l) => /subtitle reference \d+-\d+ s: [1-9]\d* lines/.test(l));
  assert(read, `the English track was not read ahead: ${log.filter((l) => /subtitle reference/.test(l)).join(' / ') || 'no read'}`);
  const pick = log.find((l) => /external subtitles lang=Hebrew/.test(l));
  const took = (at(sync) - at(pick)) / 1000;
  assert(took < 15, `synced ${took.toFixed(1)} s after the Hebrew file was chosen`);
  return `offset ${o} s, ${took.toFixed(1)} s after the file was chosen; ${read.replace(/.*subtitle reference /, 'read ')} (picture 10b: Hebrew on time)`;
});

await r.step('languages: switching subtitles to the embedded English keeps playing in place', async () => {
  const n = plog().length;
  await pickIn('Subtitles', /^English/);
  // The English track is already selected (hidden, as the sync reference): picking it just turns the addon file off and shows it.
  const out = await switched('subtitle switch', n, (l) => /tracks text=\[en/.test(l) || /external subtitles off/.test(l));
  const tracks = plog().filter((l) => /tracks text=/.test(l)).at(-1) || '';
  assert(/text=\[en/.test(tracks), `English not selected: ${tracks}`);
  shot('11-languages-english'); await sleep(2500); shot('11-languages-english-b'); // cues last 4 s of every 5: one of the two shows a line
  return out;
});

await r.step('languages: switching audio keeps playing in place', async () => {
  const n = plog().length;
  try {
    await pickIn('Audio', /^Hebrew/);
    return await switched('audio switch', n, (l) => /audio=\[he/.test(l));
  } finally { await toHome(); }
});

await r.step('recording on the device (no ffmpeg)', async () => {
  const chs = await call('GET', '/api/iptv/channels');
  const now = Date.now();
  const rec = await call('POST', '/api/recordings', { ch: chs[0].id, title: 'Device recording', start: now, end: now + 600_000 });
  await sleep(20_000);
  await call('POST', `/api/recordings/${rec.id}/stop`); // recordings keep 3 min of padding unless stopped
  const done = await waitFor(async () => (await call('GET', '/api/recordings')).find((x) => x.id === rec.id && ['done', 'failed'].includes(x.status)), 30_000, 2000);
  assert(done?.status === 'done' && done.bytes > 100_000, 'recording: ' + JSON.stringify(done || (await call('GET', '/api/recordings')).find((x) => x.id === rec.id)));
  return `${(done.bytes / 1e6).toFixed(1)} MB`;
});

await r.step('settings reachable', async () => {
  if (TV) { await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/^Settings$/, 'DPAD_DOWN'); await key('DPAD_CENTER'); } else await tap(/^Settings$/);
  assert(await waitText(/Sign in with Stremio|Stremio account/, 10_000), 'Settings has no Stremio section');
  shot('10-settings');
});

await r.step('profiles: Switch profile → Manage profiles → edit dialog → pick Tester again', async () => {
  if (TV) { await key('DPAD_RIGHT'); await focus(/Switch profile/, 'DPAD_UP', 3); await key('DPAD_CENTER'); } else await tap(/Switch profile/);
  assert(await waitText(/Who's watching/, 10_000), 'Switch profile did not open the picker');
  if (TV) { await focus(/^Manage profiles$/, 'DPAD_DOWN', 2); await key('DPAD_CENTER'); } else await tap(/^Manage profiles$/);
  assert(await waitText(/^Done$/, 8000), 'manage mode did not start (no Done button)');
  shot('11-manage-profiles');
  if (TV) { await key('DPAD_UP'); await focus(/Tester/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); }
  else { await sleep(800); await tap(/^Tester$/); if (!(await waitText(/Edit Tester/, 4000))) await tap(/^Tester$/); } // the first tap can land while the screen is still switching to manage mode
  assert(await waitText(/Edit Tester/, 8000), 'no "Edit Tester" dialog');
  shot('12-edit-profile');
  const fields = ['Name', 'Kids profile', 'Delete profile'].filter((t) => find(new RegExp(t)));
  for (let i = 0; i < 3 && find(/Edit Tester/); i++) { await key('BACK'); await sleep(800); } // the first Back only hides the on-screen keyboard (the name field is focused on open)
  assert(await waitText(/^Done$/, 8000), 'Back from the editor left manage mode');
  if (TV) { await focus(/^Done$/, 'DPAD_DOWN', 3); await key('DPAD_CENTER'); } else await tap(/^Done$/);
  assert(await waitText(/Who's watching/, 8000), 'Done did not return to the picker');
  if (TV) { await key('DPAD_UP'); await focus(/Tester/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); } else await tap(/^Tester$/);
  assert(await waitText(/Test movies/, 20_000), 'home did not come back after picking Tester');
  return `editor shows: ${fields.join(', ')}`;
});

await r.step('settings: Browse addons dialog opens', async () => {
  // Touch-scroll and tap on both flavours: with the D-pad on TV the focused text fields of the "Add a playlist" form swallow Up/Down (see the report).
  if (TV) { await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/^Settings$/, 'DPAD_DOWN'); await key('DPAD_CENTER'); } else await tap(/^Settings$/);
  assert(await scrollTo(/Browse addons/), 'no "Browse addons" button in Settings');
  await tap(/Browse addons/);
  assert(await waitText(/^Official$/, 10_000), 'the addon browser did not open');
  const list = await waitFor(async () => find(/Install|Installed|Set up on stremio/) || find(/Couldn't load the list/), 20_000, 1000);
  shot('13-addon-browser');
  await key('BACK');
  return list ? (/Couldn't/.test(label(list)) ? 'dialog opens; list failed to load (no internet?)' : 'dialog opens, Official list loaded') : 'dialog opens; list still loading after 20 s';
});

await r.step('start: the app opens on Home, not Live TV, by default', async () => {
  const pid = await testerId(call);
  assert((await call('GET', '/api/state?profile=' + pid)).profileData.settings.startOnLive === false, 'startOnLive is on by default');
  await launch();
  assert(await waitText(/Test movies/, 30_000), 'Home did not show');
  await sleep(5000); // the last-channel jump would have happened by now
  assert(!(dump() || []).some((x) => /other channels/.test(x.text)), 'opened in the player');
  assert(await waitText(/Test movies/, 5000), 'left Home');
  shot('14-start-home');
  return 'Home';
});

await r.step('with "Start on the last TV channel watched" on, the app starts on the last channel watched', async () => {
  const pid = await testerId(call);
  await call('PUT', `/api/p/${pid}/settings`, { startOnLive: true });
  await launch();
  const on = await waitFor(async () => { const d = dump() || []; return d.some((x) => /other channels/.test(x.text)) && (d.find((x) => /^Kolnoa Test \d$/.test(x.text))?.text || '?'); }, 30_000);
  assert(on, 'did not open in the player');
  assert(on === 'Kolnoa Test 2', `opened on ${on}, not the last channel watched (Kolnoa Test 2)`);
  assert(await playing(30_000), 'the channel did not play');
  shot('14-resumed');
  await key('BACK');
  assert(await waitText(/Test movies|Kolnoa Test 1/, 10_000), 'Back did not leave the player');
  await call('PUT', `/api/p/${pid}/settings`, { startOnLive: false });
});

await r.step('playlists: removing one takes its channels, favourites and numbers out of Live TV at once, and after a restart', async () => {
  const { first, second, id } = await addSecond(call, `10.0.2.2:${new URL(PROVIDER).port}`);
  const pid = await testerId(call);
  await call('PUT', `/api/p/${pid}/tv`, { ...savedFor(first, second), hidden: [] });
  await call('PUT', `/api/p/${pid}/settings`, { startOnLive: false });
  const openLive = async () => {
    if (TV) { await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/^Live TV/, 'DPAD_UP', 8); await key('DPAD_CENTER'); } else await tap(/^Live TV$/);
    assert(await waitText(/^Kolnoa Test 1$/, 20_000), 'Live TV did not open');
    await sleep(1500);
    const seen = new Set((dump() || []).map((n) => n.text));
    assert(seen.has('40') && seen.has('41'), 'the numbers of the other playlist are gone: ' + [...seen].join(' | '));
    return ['Second 1', 'Second list'].filter((t) => seen.has(t));
  };
  await launch();
  await waitText(/Test movies/, 30_000);
  assert((await openLive()).includes('Second 1'), 'the second playlist never showed'); // (on a phone its group chip can be off-screen)
  shot('15-two-playlists');
  if (TV) { await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/^Settings$/, 'DPAD_DOWN'); await key('DPAD_CENTER'); } else await tap(/^Settings$/);
  await waitText(/Stremio account/, 15_000);
  assert(await scrollTo(/^Second$/), 'the playlist is not in Settings');
  const d = dump(), row = d.find((n) => n.text === 'Second');
  const b = d.filter((n) => n.desc === 'Remove').sort((p, q) => Math.abs(p.y - row.y) - Math.abs(q.y - row.y))[0];
  sh(`input tap ${b.x} ${b.y}`);
  assert(await waitFor(async () => { const x = dump(); return x && !x.some((n) => n.text === 'Second'); }, 10_000), 'still listed in Settings');
  shot('16-removed');
  let left = await openLive();
  shot('17-one-playlist');
  assert(!left.length, 'still in Live TV: ' + left);
  const st = await call('GET', '/api/state?profile=' + pid);
  assert(!JSON.stringify(st.profileData.tv).includes(id), 'left over: ' + JSON.stringify(st.profileData.tv));
  await launch();
  await waitText(/Test movies/, 30_000);
  left = await openLive();
  assert(!left.length, 'back after a restart: ' + left);
});

if (TV) await r.step('playlists (TV): Add playlist with the remote keeps focus on the button and shows "added"', async () => {
  // Bug seen on a real TV: the button turned disabled while adding, focus fell to the side menu, the next OK left Settings.
  await key('DPAD_LEFT', 'DPAD_LEFT'); await focus(/^Settings$/, 'DPAD_DOWN'); await key('DPAD_CENTER');
  await waitText(/Stremio account/, 15_000);
  assert(await scrollTo(/^Playlist URL/), 'no playlist URL field');
  await tap(/^Playlist URL/);
  sh(`input text 'http://10.0.2.2:${new URL(PROVIDER).port}/list2.m3u'`);
  // Tab steps field → field → button (Up/Down stay inside a text field on the emulator); each Back hides the keyboard Tab opened.
  await key('BACK', 'TAB', 'BACK', 'TAB');
  assert(/Add playlist/.test(focusedLabel() || ''), `the remote is on ${focusedLabel()}, not Add playlist`);
  await key('DPAD_CENTER');
  assert(await waitText(/Playlist added/, 15_000), 'no "Playlist added" message');
  shot('18-playlist-added');
  const f = focusedLabel() || '';
  assert(/Add playlist|Adding/.test(f), `focus left the button for: ${f}`);
  const src = (await call('GET', '/api/state')).iptvSources.find((s) => /list2/.test(s.url || ''));
  assert(src, 'the playlist was not saved');
  await call('DELETE', `/api/iptv/sources/${src.id}`);
});

// Debug builds read the release feed's address from files/update-api: here the fake one (v99).
await r.step('updates: a found update pops up on start with its notes; "Remind me later" hides it, also after a restart', async () => {
  const start = async () => { await launch(); if (await waitText(/other channels/, 10_000)) await key('BACK'); }; // it may open in the last channel
  sh(`am force-stop ${PKG}`);
  sh(`run-as ${PKG} sh -c 'rm -f shared_prefs/kolnoa_update.xml; mkdir -p files; echo http://10.0.2.2:${new URL(PROVIDER).port}/gh/latest > files/update-api'`);
  await start();
  assert(await waitText(/Update available/, 30_000), 'no update pop-up');
  assert(await waitText(/Fake release for the update test/, 3_000), 'the pop-up has no (English) release notes');
  assert(!(dump() || []).some((x) => /מזויפת/.test(x.text)), 'the Hebrew notes were shown on an English device');
  shot('19-update-popup');
  if (TV) { assert(/^Update/.test(focusedLabel() || ''), `the remote is on ${focusedLabel()}, not Update`); await focus(/Remind me later/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); }
  else await tap(/^Remind me later$/);
  assert(await waitFor(async () => !(dump() || []).some((x) => /Update available/.test(x.text)), 5_000), 'the pop-up stayed');
  await start(); await sleep(9000);
  assert(!(dump() || []).some((x) => /Update available/.test(x.text)), 'the pop-up came back after "Remind me later"');
  sh(`run-as ${PKG} rm -f files/update-api`);
});

await finish();

async function finish() {
  await r.step('app still alive (no crash)', async () => {
    const pid = sh(`pidof ${PKG}`);
    const crash = sh(`logcat -d -b crash`);
    assert(pid, 'app process is gone');
    assert(!crash.includes(PKG), crash.slice(0, 800));
    return `pid ${pid}`;
  });
  if (!args.has('--keep')) {
    if (REAL) sh(`pm clear ${PKG}`); // discard the test copy of configured addon URLs
    try { execFileSync(ADB, ['-s', SERIAL, 'emu', 'kill'], { timeout: 20_000 }); } catch {} // the console call can hang on a busy emulator
    if (execFileSync(ADB, ['devices']).toString().includes(SERIAL)) try { execFileSync(ADB, ['-s', SERIAL, 'shell', 'reboot', '-p'], { timeout: 20_000 }); } catch {}
  }
  r.done();
}
