// Android end-to-end suite on an emulator: installs the native app, seeds its on-device engine through
// `adb forward`, then drives the real UI — D-pad keys on TV, taps on the phone — and checks playback by
// comparing screen frames. Fake provider by default. --real adds current titles from a read-only copy of the addons.
//   node test/android.mjs --tv [--build] [--apk=path] [--keep]       node test/android.mjs --phone …
// Wipes app data before the run, so it refuses anything but an emulator (emulator-NNNN).
import { spawn, execFileSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, OUT, PROVIDER, args, arg, sleep, waitFor, timed, tally, ok, provider, providerLog, seed, addSecond, savedFor, api, testerId, report, assert, REAL_SERIES, REAL_MOVIE, REAL_ANIME, realAddons, realLibrary } from './lib.mjs';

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
/** A short wait inside a polling loop (tallied apart from the fixed sleeps). */
const pause = (ms) => { tally('poll', ms); return new Promise((res) => setTimeout(res, ms)); };

// ---- the test agent (android-native/testagent): one UiAutomation connection kept open on the device, reached through
// `adb forward`. `uiautomator dump` costs ~2.1 s a read (a new process, a new connection and a wait for the screen to be
// quiet for 1 s, up to 10 s while video plays); the agent answers in ~25 ms. Requests are synchronous like the adb calls
// they replace: a worker thread does the HTTP while this thread waits on a shared buffer. Screenshots are sent through the
// worker without waiting (the agent captures when the request arrives) and are on disk before the suite ends.
const AGENT = FWD + 10, AGENT_PKG = 'com.kolnoa.testagent';
const AGENT_APK = path.join(ROOT, 'android-native', 'testagent', 'build', 'outputs', 'apk', 'debug', 'testagent-debug.apk');
const SAB = new SharedArrayBuffer(32 << 20), CTL = new Int32Array(SAB, 0, 2), DATA = new Uint8Array(SAB, 8);
const worker = new Worker(`
  const { workerData: { sab, port }, parentPort } = require('node:worker_threads');
  const fs = require('node:fs');
  const ctl = new Int32Array(sab, 0, 2), data = new Uint8Array(sab, 8);
  const get = (p) => fetch('http://127.0.0.1:' + port + p, { signal: AbortSignal.timeout(15000) }).then((r) => r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status)));
  let pending = 0, drained = null;
  const reply = (seq, n) => { ctl[1] = n; Atomics.store(ctl, 0, seq); Atomics.notify(ctl, 0); };
  parentPort.on('message', async (m) => {
    if (m.shot) {
      pending++;
      const go = () => get('/shot').then((b) => fs.writeFileSync(m.shot, Buffer.from(b))).catch(() => {}).finally(() => { if (!--pending && drained) drained(); });
      return m.delay ? setTimeout(go, m.delay) : go();
    }
    if (m.drain) { if (pending) await new Promise((r) => (drained = r)); drained = null; return reply(m.seq, 0); }
    let n = -1;
    try { const b = new Uint8Array(await get(m.path)); data.set(b); n = b.length; } catch {}
    reply(m.seq, n);
  });
`, { eval: true, workerData: { sab: SAB, port: AGENT } });
worker.unref();
let seq = 0;
function agent(p, ms = 20_000) {
  const id = ++seq, end = Date.now() + ms;
  worker.postMessage(p === 'drain' ? { drain: true, seq: id } : { path: p, seq: id });
  for (let v; (v = Atomics.load(CTL, 0)) !== id;) if (Date.now() > end || Atomics.wait(CTL, 0, v, end - Date.now()) === 'timed-out' && Atomics.load(CTL, 0) !== id) return null;
  return CTL[1] < 0 ? null : Buffer.from(DATA.subarray(0, CTL[1]));
}
let agentProc;
async function agentUp() {
  agentProc?.kill();
  try { sh(`am force-stop ${AGENT_PKG}`); } catch {}
  execFileSync(ADB, ['-s', SERIAL, 'forward', `tcp:${AGENT}`, 'tcp:7912']);
  const p = agentProc = spawn(ADB, ['-s', SERIAL, 'shell', `am instrument -w -e port 7912 ${AGENT_PKG}/.Agent`], { stdio: 'ignore' });
  agentGone = false; p.on('exit', () => { if (p === agentProc) agentGone = true; });
  const up = await waitFor(async () => ok(`http://127.0.0.1:${AGENT}/ping`, 1000), 30_000, 100);
  assert(up, 'the test agent did not start on the device');
}
// The agent's screen reading lives as long as the adb connection that started it: when that drops, the agent still answers
// but sees nothing. Each step first starts it again if so.
let agentGone = false;
process.on('exit', () => { try { agentProc?.kill(); } catch {} });
const press = (k) => timed('key', agent)(`/key?k=${k}`);
const touch = (x, y) => timed('key', agent)(`/tap?x=${Math.round(x)}&y=${Math.round(y)}`);
/** Until the screen stops changing (two reads 50 ms apart the same), at most `max` ms: what a fixed sleep after a key or
 *  tap waited for. The first read is 100 ms after the input, so a frame that has not drawn yet is never taken as settled. */
async function settle(max) {
  const end = Date.now() + max;
  await pause(Math.min(100, max));
  for (let prev = timed('dump', agent)('/dump')?.toString(); Date.now() < end;) {
    await pause(50);
    const cur = timed('dump', agent)('/dump')?.toString();
    if (cur && cur === prev) return;
    prev = cur;
  }
}
const key = async (...names) => { for (const k of names) { press(k); await settle(350); } };
const shot = (name, delay = 0) => worker.postMessage({ shot: path.join(r.dir, name + '.png'), delay });

// ---- UI tree (Compose exposes text / content-desc / focus to accessibility): the nodes `uiautomator dump` lists.
const dump = timed('dump', () => {
  const b = agent('/dump');
  const j = b && JSON.parse(b.toString());
  if (!j) return null;
  return j.map(({ t, d, f, b: [x1, y1, x2, y2] }) => ({ text: t.replace(/\n/g, ' '), desc: d.replace(/\n/g, ' '), focused: f, x: (x1 + x2) >> 1, y: (y1 + y2) >> 1, w: x2 - x1, h: y2 - y1, b: [x1, y1, x2, y2] }));
});
const label = (n) => `${n.text} ${n.desc}`.trim();
const find = (re, nodes = dump()) => nodes?.find((n) => re.test(n.text) || re.test(n.desc));
const waitText = (re, ms = 20_000) => waitFor(async () => find(re), ms, 100);
const tap = async (re, ms = 15_000) => {
  // Where it stays: an element that slides or fades in is found before it has stopped moving (same place 50 ms apart).
  const n = await waitFor(async () => { const a = find(re); if (!a) return null; await pause(50); const c = find(re); return c && c.b.join() === a.b.join() && c; }, ms, 100);
  assert(n, `nothing on screen matches ${re}`);
  touch(n.x, n.y); await settle(600);
  return label(n);
};
/** The focused element's label. The focused clickable has an empty text and its Text children are separate nodes, so the
 *  label is the clickable's own text plus the text of every node inside its bounds. (From the whole tree: Compose answers
 *  a direct "which node has focus" lookup from a record that can lag behind, so the agent has no shortcut for it.) */
const focusedLabel = () => {
  const nodes = dump(); if (!nodes) return null;
  return nodes.filter((n) => n.focused).map((f) => [label(f), ...nodes.filter((n) => n !== f && !n.focused && n.b[0] >= f.b[0] && n.b[1] >= f.b[1] && n.b[2] <= f.b[2] && n.b[3] <= f.b[3]).map(label)].filter(Boolean).join(' ')).join(' | ');
};
/** Until the focused element matches (what a fixed sleep and one read checked before); null if it never does. */
const focusIs = (re, ms = 2000) => waitFor(async () => { const f = focusedLabel(); return f && re.test(f) && f; }, ms, 50);
const OPPOSITE = { DPAD_UP: 'DPAD_DOWN', DPAD_DOWN: 'DPAD_UP', DPAD_LEFT: 'DPAD_RIGHT', DPAD_RIGHT: 'DPAD_LEFT' };
/** Presses `dir` until the focused element matches (D-pad navigation, like a remote); if it runs out, tries the opposite way
 *  (focus can enter a list at either end — e.g. the side menu lands on the profile avatar at the bottom). After each press it
 *  waits until focus has moved and held for one more read (at most the 350 ms it used to sleep): never a stale read. */
async function focus(re, dir, max = 14) {
  for (const d of [dir, OPPOSITE[dir]]) {
    for (let i = 0; i <= max; i++) {
      const f = focusedLabel();
      if (f && re.test(f)) return f;
      press(d);
      const end = Date.now() + 350;
      await pause(40);
      while (Date.now() < end) {
        const g = focusedLabel();
        if (g !== null && g !== f) { await pause(40); if (focusedLabel() === g) break; } else await pause(40);
      }
    }
  }
  throw new Error(`focus never reached ${re} pressing ${dir} (focused: ${focusedLabel()})`);
}
/** TV: from the side menu into the page, Right until the remote has left the menu. A page that is still fading in (the
 *  screen change takes 0.7 s) does not take the focus yet, so each press is checked, not assumed. */
const RAIL = /^(Home|Live TV|Discover|Search|Library|Recordings|Settings)$/;
/** TV: from anywhere in a page to the side menu. A page puts the remote back where it was, so the way there varies. */
async function toRail() { for (let i = 0; i < 8 && !RAIL.test(focusedLabel() || ''); i++) await key('DPAD_LEFT'); }
async function intoPage() {
  // Right after a page opens focus moves on its own for a moment (none, then the page, then back to the side menu): from where
  // it holds still (the same element 300 ms apart).
  let prev = null;
  await waitFor(async () => { const f = focusedLabel(); const still = !!f && f === prev; prev = f; return still; }, 3000, 300);
  for (let i = 0; i < 6 && RAIL.test(focusedLabel() || ''); i++) { press('DPAD_RIGHT'); await waitFor(async () => !RAIL.test(focusedLabel() || ''), 400, 50); }
}
/** On the Live TV wall: its own "TV guide" button (text; the player has only an icon described so). The channel's name is
 *  on both, so it cannot tell them apart. */
const onWall = () => { const d = dump() || []; return d.some((n) => n.text === 'TV guide') && d.some((n) => n.text === 'Live TV'); }; // (the player's panel has a TV guide pill too)
/** Back from the player to the wall: Back first closes what is open over the video (a menu, the controls). */
async function toWall() { for (let i = 0; i < 4 && !onWall(); i++) { await key('BACK'); await waitFor(async () => onWall(), 1500, 100); } return onWall(); }
/** The remote onto a channel tile of the Live TV wall: down into the grid, then along its row. */
async function toTile(re) {
  // Back from the player can leave the remote in the side menu: from "Live TV" Right goes into the page.
  if (!/Kolnoa Test|Second \d|TV guide|channels|watched/i.test(focusedLabel() || '')) { await focus(/^Live TV/, 'DPAD_UP', 8); await intoPage(); }
  if (!/Kolnoa Test|Second \d/.test(focusedLabel() || '')) await focus(/Kolnoa Test|Second \d/, 'DPAD_DOWN', 6);
  return focus(re, 'DPAD_LEFT', 6);
}

/** Shows the player controls without toggling them: a tap would hide them if they were up; Down only ever shows them. */
async function showControls(re) {
  // On a phone the first D-pad press only takes the window out of touch mode, so press until the controls are up.
  for (let i = 0; i < 3; i++) { await key('DPAD_DOWN'); if (await waitText(re, 3000)) return; }
  throw new Error(`controls never showed ${re}`);
}
/** Phone: swipe the page up until `re` is on screen. */
async function scrollTo(re, tries = 14) {
  for (let i = 0; i < tries && !find(re); i++) { const { w, h } = frame(); sh(`input swipe ${w >> 1} ${Math.round(h * 0.75)} ${w >> 1} ${Math.round(h * 0.3)} 300`); await settle(700); }
  return find(re);
}

// ---- playback check: a region clear of the spinner and control bars must change between two frames at most 2.5 s apart.
// Frames come from the agent every ~100-200 ms, each every 4th pixel (the sampling below then reads one pixel in 8, as the
// full-size screencap with a step of 7 did); a change shows as soon as it happens instead of after a fixed 2.5 s.
const SCALE = 4;
const frame = timed('frame', () => {
  const b = agent(`/frame?s=${SCALE}`);
  assert(b, 'no frame from the test agent');
  const fw = b.readUInt32LE(0), fh = b.readUInt32LE(4);
  return { w: fw * SCALE, h: fh * SCALE, fw, fh, px: b.subarray(8), t: Date.now() }; // w, h: the screen as it is turned now
});
function changed(a, b, [x0, y0, x1, y1] = [0.06, 0.22, 0.38, 0.62]) {
  const st = Math.max(1, Math.round(7 / SCALE));
  let diff = 0, n = 0;
  for (let y = Math.floor(a.fh * y0); y < a.fh * y1; y += st) for (let x = Math.floor(a.fw * x0); x < a.fw * x1; x += st) {
    const i = (y * a.fw + x) * 4; n++;
    if (Math.abs(a.px[i] - b.px[i]) + Math.abs(a.px[i + 1] - b.px[i + 1]) + Math.abs(a.px[i + 2] - b.px[i + 2]) > 30) diff++;
  }
  return diff / n;
}
async function playing(ms = 40_000, reg) {
  const end = Date.now() + ms, win = [];
  for (;;) {
    let f = null; try { f = frame(); } catch {}
    if (f) {
      while (win.length && f.t - win[0].t > 2500) win.shift();
      const c = win.length ? changed(win[0], f, reg) : 0;
      if (c > 0.02) return c;
      win.push(f);
    }
    if (Date.now() > end) return null;
    await pause(100);
  }
}
// The player logs to logcat (tag KolnoaPlayer): state=2 is buffering, "discontinuity" a seek / reload.
const plog = timed('logcat', () => sh('logcat -d -s KolnoaPlayer:I').split('\n').filter((l) => l.includes('KolnoaPlayer')));
// Logcat time "12-03 20:20:08.245" → ms of the day.
const at = (l) => { const m = / (\d\d):(\d\d):(\d\d)\.(\d{3}) /.exec(l); return m ? ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4] : 0; };
/** Mean brightness (0-255) of a region (fractions of the screen): an empty black box reads ~0. */
function brightness(f, [x0, y0, x1, y1]) {
  const st = Math.max(1, Math.round(5 / SCALE));
  let sum = 0, n = 0;
  for (let y = Math.floor(f.fh * y0); y < f.fh * y1; y += st) for (let x = Math.floor(f.fw * x0); x < f.fw * x1; x += st) { const i = (y * f.fw + x) * 4; sum += (f.px[i] + f.px[i + 1] + f.px[i + 2]) / 3; n++; }
  return sum / n;
}

// ---- emulator + app
// A booted emulator is kept as a snapshot (kolnoa_clean, saved after the first cold boot): later runs start from it in
// seconds instead of a ~30 s cold boot. --read-only runs a second instance of the same AVD (a shard), which saves nothing.
const SNAP = 'kolnoa_clean';
const hasSnap = () => fs.existsSync(path.join(os.homedir(), '.android', 'avd', `${AVD}.avd`, 'snapshots', SNAP, 'snapshot.pb'));
// The device's clock is the host's: a snapshot wakes up at the time it was saved (an hour or more behind), and the guide,
// "now", catch-up and recordings all go by it.
const setClock = () => sh(`cmd alarm set-time ${Date.now()}`);
async function emulator() {
  if (execFileSync(ADB, ['devices']).toString().includes(SERIAL + '\tdevice')) return setClock(), 'running';
  // Stale crash-report prompts block boot. (test/all.mjs clears them once, before its two emulators start: the folder is
  // shared by every emulator that is running.)
  if (!process.env.KOLNOA_ALL) fs.rmSync(path.join(os.tmpdir(), 'AndroidEmulator'), { recursive: true, force: true });
  const snap = hasSnap() && !args.has('--cold');
  spawn(path.join(SDK, 'emulator', 'emulator.exe'), ['-avd', AVD, '-ports', `${PORT},${PORT + 1}`, '-no-window', '-no-audio', '-no-boot-anim', '-no-metrics', '-gpu', arg('gpu', 'host'), // emulator 37 dropped the swiftshader GLES backend on this machine
    ...(snap ? ['-snapshot', SNAP, '-no-snapshot-save'] : ['-no-snapshot-load', '-no-snapshot-save']), ...(args.has('--read-only') ? ['-read-only'] : [])],
    { detached: true, stdio: ['ignore', ...Array(2).fill(fs.openSync(path.join(OUT, `emulator-${AVD}.log`), 'w'))] }).unref(); // (why it did not boot)
  const up = await waitFor(async () => { try { return sh('getprop sys.boot_completed') === '1'; } catch { return false; } }, 300_000, 500);
  assert(up, `${AVD} did not boot (test/.out/emulator-${AVD}.log)`);
  if (snap) return setClock(), 'snapshot';
  await sleep(5000); // a cold boot settles (launcher, package manager) before the snapshot is taken
  if (!args.has('--read-only')) try { execFileSync(ADB, ['-s', SERIAL, 'emu', 'avd', 'snapshot', 'save', SNAP], { timeout: 120_000 }); } catch {}
  return 'cold boot';
}
async function launch() {
  sh(`am force-stop ${PKG}`);
  sh(`am start -W -n ${PKG}/com.kolnoa.app.MainActivity`); // -W: until the window is drawn and takes keys (a key sooner is lost)
  execFileSync(ADB, ['-s', SERIAL, 'forward', `tcp:${FWD}`, 'tcp:8787']);
  assert(await waitFor(async () => (await fetch(`http://127.0.0.1:${FWD}/api/state`)).ok, 60_000, 100), 'engine on the device never answered');
}

/** A step that, when it fails, keeps a picture of the screen (fail-NN.png) and says what was on it and where the remote was. */
let fails = 0;
const step = (name, fn) => r.step(name, async () => {
  if (agentGone) { console.log('  (the test agent\'s adb connection dropped: started again)'); await agentUp(); }
  try { return await fn(); } catch (e) {
    try { const n = String(++fails).padStart(2, '0'); shot(`fail-${n}`); e.message += ` [fail-${n}.png; focus: ${focusedLabel()}; on screen: ${(dump() || []).map(label).filter(Boolean).join(' | ').slice(0, 300)}]`; } catch {}
    throw e;
  }
});
await provider();
await step('emulator boots', async () => { const how = await emulator(); return `${SERIAL} Android ${sh('getprop ro.build.version.release')} (${how})`; });
await step('install app', async () => {
  if (args.has('--build')) execFileSync(path.join(ROOT, 'android-native', 'gradlew.bat'), [`assemble${TV ? 'Tv' : 'Mobile'}Debug`, ':testagent:assembleDebug', '-PwithX86'], { cwd: path.join(ROOT, 'android-native'), stdio: 'inherit', shell: true });
  assert(fs.existsSync(APK), `no APK at ${APK} (use --build)`);
  assert(fs.existsSync(AGENT_APK), `no test agent at ${AGENT_APK} (gradlew :testagent:assembleDebug, or use --build)`);
  // A release build (other signing key, e.g. left by an update test) blocks installing the debug one over it; the data is wiped anyway.
  try { adb('install', '-r', '-d', APK); } catch { try { adb('uninstall', PKG); } catch {} adb('install', APK); }
  sh(`pm clear ${PKG}`);
  adb('install', '-r', AGENT_APK);
  await agentUp();
  return path.relative(ROOT, APK);
});
const call = api(`http://127.0.0.1:${FWD}`);
await step('engine starts on the device and accepts the test world', async () => {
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
  await step("real: Hen's addons in place of the fake one; a current series and movie half watched", async () => {
    const n = await realAddons(call);
    await realLibrary(call, await testerId(call));
    await launch();
    await waitText(/Tester/, 40_000);
    if (TV) { await focus(/Tester/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); } else await tap(/^Tester$/);
    assert(await waitText(/Continue watching/, 60_000), 'Home has no Continue watching row');
    await sleep(3000); shot('r1-home'); // (the posters' pictures load meanwhile: this one is for looking at)
    return `${n} addons`;
  });
  // Hen's card (from search, like a catalog row: Continue watching goes straight to the player): the title plays in the
  // card's top, muted, over its backdrop until the first frame — never a black box; Resume hands the same player on.
  // The series card runs the full portal (emulators report 192 MB, so they'd get the weak-device fade), the others the
  // calm fade; both are screen-recorded around Watch and cut into a frame strip (r3-portal-<kind>-strip.png).
  const card = async (t) => {
    if (find(/^Browse$/)) { await key('BACK'); await settle(1000); } // a card left open by a failed step
    const motion = t === REAL_SERIES ? 'full' : 'calm';
    sh(`setprop debug.kolnoa.motion ${motion}`);
    const name = new RegExp(t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (t.addon ? '$' : '')); // anime: not "Jujutsu Kaisen 0" (the film)
    if (TV) {
      await toRail(); await focus(/^Search$/, 'DPAD_DOWN'); await key('DPAD_CENTER'); await waitText(/Search movies/, 10_000);
      await key('DPAD_RIGHT'); await focus(/Search movies/, 'DPAD_UP', 4); await key('DPAD_CENTER'); await sleep(800);
    } else { await tap(/^Search$/); await tap(/Search movies/); }
    press('MOVE_END'); for (let i = 0; i < 40; i++) press('DEL');
    sh(`input text ${t.name.replace(/[^A-Za-z ]/g, '').replace(/ /g, '%s')}`);
    await sleep(1000); await key('BACK'); // the keyboard away
    // The poster picture (its description is the name), not the search field or the label under it.
    // (the series can be in a row under the films, out of sight: TV goes down to it below, a phone scrolls)
    const loose = new RegExp(name.source.replace(/\$$/, ''));
    let hit = await waitFor(async () => (dump() || []).find((n) => loose.test(n.desc)), 40_000, 200);
    if (hit && !name.test(hit.desc)) hit = (dump() || []).find((n) => name.test(n.desc)) || (TV ? hit : await scrollTo(name, 4));
    assert(hit, `no ${t.name} in the search results`);
    sh('logcat -c');
    if (TV) { // results start at the left; a series can be in the row under the films
      let ok = false;
      for (let row = 0; row < 3 && !ok; row++) { await key('DPAD_DOWN'); ok = await focus(new RegExp('(?<!\\w )' + name.source), 'DPAD_LEFT', 8).then(() => true, () => false); }
      assert(ok, `no ${t.name} poster to focus`);
      await key('DPAD_CENTER');
    } else touch(hit.x, hit.y); // Down first: the field holds the same words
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
    const kind = t.addon ? 'anime' : t.type;
    shot(`r2-card-${kind}-start`);
    assert(early > 12, `the card's top is black (brightness ${early.toFixed(1)}) while the source loads`);
    // A disappearing backdrop or a source change can also change pixels. Compare only after a decoded frame.
    const decoded = await waitFor(async () => plog().find((l) => /preview frame pos=\d+ muted=true/.test(l)), 150_000, 500);
    assert(decoded, 'no muted video frame rendered in the card');
    if (t.addon) assert(decoded.includes(`source=${t.addon} `), `the card picked another source: ${decoded}`);
    // Check motion after the 640 ms artwork fade. The handoff must also have a full second
    // of playback to measure, even when screenrecord starts immediately.
    await sleep(1100);
    const moving = await playing(30_000, reg);
    const first = (Date.now() - t0) / 1000;
    shot(`r2-card-${kind}-playing`);
    assert(moving, "the title never played in the card's top");
    assert(label(btn).includes('Resume') && (!t.ep || label(btn).includes(t.ep)), `button says ${label(btn)}`);
    // Capture the transition before the usual tap/key helper's settling delay.
    sh('rm -f /sdcard/portal.mp4');
    const rec = spawn(ADB, ['-s', SERIAL, 'shell', 'screenrecord', '--time-limit', '4', '--bit-rate', '12000000', '/sdcard/portal.mp4'], { stdio: 'ignore' });
    // screenrecord takes 0.5-3 s to start on a software-rendered emulator: wait for its file, then a moment more.
    await waitFor(async () => /portal\.mp4/.test(sh('ls /sdcard/portal.mp4 2>/dev/null; true')), 8000, 100); await sleep(400);
    if (TV) press('DPAD_CENTER');
    else touch(btn.x, btn.y);
    await sleep(130);
    shot(`r3-portal-${kind}`);
    await sleep(4500); // wait out rotation and the controls before comparing two landscape frames
    await new Promise((res) => (rec.exitCode != null ? res() : rec.once('exit', res)));
    const strip = path.join(r.dir, `r3-portal-${kind}-strip.png`), mp4 = path.join(r.dir, `r3-portal-${kind}.mp4`);
    try {
      fs.writeFileSync(mp4, adb('exec-out', 'cat', '/sdcard/portal.mp4'));
      // The first 1.5 s, 12 frames a second (the portal is 520 ms, the calm fade 220 ms, then the player).
      execFileSync((await import('ffmpeg-static')).default, ['-y', '-v', 'error', '-i', mp4, '-vf', `fps=12,scale=${TV ? 480 : 270}:-1:flags=lanczos,format=rgb24,tile=6x3`, '-frames:v', '1', strip]);
    } catch (e) { console.log('portal strip failed:', e.message); }
    const full = await playing(30_000);
    shot(`r3-full-${kind}`);
    const log = plog();
    assert(!log.some((l) => l.includes('addon request subtitles')), 'a playback-only step requested addon subtitles');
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
    await key('BACK'); await settle(1500);
    return `${motion} motion (strip r3-portal-${kind}-strip.png); backdrop ${early.toFixed(0)}/255 at once; picture moving in the card ${first.toFixed(1)} s after the tap; Resume: same player, ${(hp / 1000).toFixed(1)} → ${(ap / 1000).toFixed(1)} s, no reload/seek`;
  };
  await step(`real: ${REAL_SERIES.name} ${REAL_SERIES.ep} plays in the card; Resume continues it full screen`, () => card(REAL_SERIES));
  await step(`real: ${REAL_MOVIE.name} plays in the card; Resume continues it full screen`, () => card(REAL_MOVIE));
  await step(`real: anime ${REAL_ANIME.name} ${REAL_ANIME.ep}: the automatic source is ${REAL_ANIME.addon}`, () => card(REAL_ANIME));
  sh("setprop debug.kolnoa.motion ''");
  await finish();
}

const beforeHome = providerLog().length; // resting on a poster can start its preflight
await step('profile picker → home with the test catalogs', async () => {
  await waitText(/Tester/, 40_000);
  shot('01-profiles');
  if (TV) { await focus(/Tester/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); } else await tap(/^Tester$/); // focus starts on "Main"
  assert(await waitText(/Test movies/, 30_000), 'home never showed the "Test movies" row');
  shot('02-home');
});

await step('live TV: open a channel', async () => {
  if (TV) { await toRail(); await focus(/Live TV/, 'DPAD_DOWN'); await key('DPAD_CENTER'); }
  else await tap(/^Live TV$/);
  assert(await waitText(/Kolnoa Test 1/, 30_000), 'channel list empty');
  shot('03-channels');
  if (TV) { await key('DPAD_RIGHT'); await toTile(/Kolnoa Test 1/); await key('DPAD_CENTER'); } else await tap(/Kolnoa Test 1/); // side menu → guide button / chips → the channel wall
  const t0 = Date.now();
  const c = await playing();
  shot('04-live');
  assert(c, 'live video never moved');
  return `picture moving after ${((Date.now() - t0) / 1000).toFixed(1)} s`;
});

await step('live TV: pause → behind live → resume', async () => {
  // BobTV's panel shows after every zap and goes after 5 s; Info (TV) or the panel's More (phone) brings Kolnoa's controls.
  const panelUp = () => (dump() || []).some((x) => x.text === 'LIVE');
  if (TV) { await waitFor(async () => !panelUp(), 10_000, 100); await key('INFO'); await focusIs(/Pause/, 1500); await key('DPAD_CENTER'); }
  else { if (!panelUp()) touch(500, 300); await tap(/^More$/); await tap(/^Pause$/); }
  // The note shows as soon as the picture stops (Live.kt); 2 s paused puts it a bit further behind before Play.
  const paused = await waitText(/Paused · .* behind live/, 15_000);
  await sleep(2000);
  shot('05-paused');
  assert(paused, 'no "Paused · … behind live" note');
  if (TV) await key('DPAD_CENTER'); else await tap(/^Play$/);
  assert(await playing(20_000), 'did not resume');
  return label(paused);
});

await step('live TV: zap to the next channel', async () => {
  if (TV) await waitFor(async () => { const d = dump(); return d && !d.some((x) => /^(Pause|Play)$/.test(label(x))); }, 8000, 100); // the controls hide by themselves 4.5 s after the last key (Back would leave the player once they have)
  await key('CHANNEL_UP'); // (BobTV: up = the next channel)
  const on2 = await waitText(/Kolnoa Test 2/, 10_000);
  assert(await playing(30_000), 'channel 2 did not play');
  shot('06-zap');
  assert(on2, 'channel name never changed to Kolnoa Test 2');
});

await step("live TV: BobTV's panel — the channels as a strip under the video; picking one switches", async () => {
  // After the zap the panel is up with the playing channel in the strip (TV: the remote on it); Left goes to channel 1.
  const panelUp = () => (dump() || []).some((x) => x.text === 'LIVE');
  // (TV: Kolnoa's controls can still be up from the pause step — OK there would press Play/Pause: Back puts them away first)
  if (TV && !panelUp() && find(/^Previous channel$/)) { await key('BACK'); await waitFor(async () => !find(/^Previous channel$/), 3000, 100); }
  if (!panelUp()) { if (TV) await key('DPAD_CENTER'); else touch(500, 300); }
  assert(await waitFor(async () => panelUp(), 5000, 100), 'no panel');
  shot('06a-panel');
  if (TV) { await focus(/Kolnoa Test 1/, 'DPAD_LEFT', 3); await key('DPAD_CENTER'); } else await tap(/^Kolnoa Test 1$/);
  const ch1 = (await call('GET', '/api/iptv/channels')).find((c) => c.name === 'Kolnoa Test 1').id;
  assert(await waitFor(async () => (await call('GET', '/api/state?profile=' + await testerId(call))).profileData.tv.recent?.[0] === ch1, 10_000, 200), 'did not switch to channel 1');
  assert(await playing(30_000), 'channel 1 did not play');
});

await step('live TV: 0 = last channel', async () => {
  await key('0');
  assert(await waitText(/^Kolnoa Test 2$/, 8000), 'did not go back to channel 2');
  assert(await playing(30_000), 'channel 2 did not play');
});

await step('live TV: the TV guide over the video, which goes on in the corner; picking a channel there switches', async () => {
  const panelUp = () => (dump() || []).some((x) => x.text === 'LIVE');
  if (TV) { await waitFor(async () => !panelUp(), 10_000, 100); await key('GUIDE'); }
  else { if (!panelUp()) touch(500, 300); await tap(/^TV guide$/); }
  await sleep(1500);
  shot('06c-guide-over');
  assert(await playing(15_000, [0.6, 0, 1, 0.4]), 'the video stopped in the corner'); // (top right: where it goes on)
  const ch1 = (await call('GET', '/api/iptv/channels')).find((c) => c.name === 'Kolnoa Test 1').id;
  if (TV) { await key('DPAD_DOWN'); await sleep(400); await key('DPAD_UP'); await sleep(400); await key('DPAD_UP'); await sleep(400); await key('DPAD_CENTER'); } // (channel 2 → 1)
  else { await key('BACK'); await waitFor(async () => !find(/^Kolnoa Test 1$/) || true, 1000, 100); }
  if (TV) assert(await waitFor(async () => (await call('GET', '/api/state?profile=' + await testerId(call))).profileData.tv.recent?.[0] === ch1, 10_000, 200), 'not on channel 1');
  else { await key('0'); assert(await waitFor(async () => (await call('GET', '/api/state?profile=' + await testerId(call))).profileData.tv.recent?.[0] === ch1, 10_000, 200), 'not on channel 1'); }
  assert(await playing(30_000), 'channel 1 did not play');
});

await step('live TV: Back leaves the player', async () => {
  let backs = 0, t0 = Date.now();
  for (; backs < 4 && !onWall(); backs++) { await key('BACK'); await waitFor(async () => onWall(), 3000, 100); }
  const took = `${backs} Back, ${Date.now() - t0} ms`;
  assert(await waitFor(async () => onWall() && find(/Kolnoa Test 1/), 8000, 100), 'still in the player after Back · ' + took);
  // as BobTV: back on the wall the remote is on the channel just watched, not in the side menu
  if (TV) assert(await waitFor(async () => /Kolnoa Test 1/.test(focusedLabel() || ''), 3000, 100), 'focus not on the channel watched: ' + focusedLabel() + ' · ' + took);
  return took;
});

// A channel's options (programmes and catch-up, its number, favourite): Menu or a long OK on TV, a long press on a phone.
const options = async (re) => {
  if (TV) { await toTile(re); await key('MENU'); }
  else { const n = await waitText(re, 10_000); assert(n, `no ${re} tile`); sh(`input swipe ${n.x} ${n.y} ${n.x} ${n.y} 900`); } // a long press
  assert(await waitText(/^Programmes$/, 6000), `no options for ${re}`);
};
await step("live TV: a channel's options (Menu / long press): programmes, number, favourite", async () => {
  await options(/Kolnoa Test 1/);
  shot('06b-channel-options');
  const opts = (dump() || []).map((n) => n.text).filter((t) => /^(Watch|Programmes|Channel number|Add to favourites|Remove from favourites)$/.test(t));
  assert(opts.length >= 4, `options: ${opts.join(', ')}`);
  await key('BACK'); await settle(600);
  return opts.join(', ');
});

await step('live TV: guide → an earlier programme plays from the archive', async () => {
  const before = (providerLog().match(/catchup/g) || []).length;
  await options(/Kolnoa Test 1/);
  if (TV) { await focus(/^Programmes/, 'DPAD_DOWN', 4); await key('DPAD_CENTER'); } else await tap(/^Programmes$/);
  assert(await waitText(/On now · watch live/, 15_000), 'guide dialog never showed the current programme');
  shot('07-guide');
  if (TV) { await key('DPAD_UP', 'DPAD_UP'); assert(await focusIs(/Watch from the start/), `focus on ${focusedLabel()}`); await key('DPAD_CENTER'); }
  else await tap(/Watch from the start/);
  const used = await waitFor(async () => (providerLog().match(/catchup/g) || []).length > before, 20_000, 200);
  const c = await playing(40_000);
  shot('07b-archive');
  assert(used, 'the provider never got a catch-up request');
  assert(c, 'the archive did not play');
  await toWall();
  return 'catch-up playing';
});

let ch2Id;
await step('live TV: own channel number 12; the number keys reach it', async () => {
  await toWall();
  await options(/Kolnoa Test 2/); // the remote only on TV: a tap would put the TV in touch mode for the steps after
  if (TV) { await focus(/^Channel number/, 'DPAD_DOWN', 4); await key('DPAD_CENTER'); } else await tap(/^Channel number$/);
  assert(await waitText(/Number for Kolnoa Test 2/, 6000), 'no number dialog');
  await sleep(500); sh('input text 12'); await settle(500); // (the field takes focus and the keyboard comes up first)
  shot('07c-number');
  await key('ENTER'); // single-line field: Enter = Done = Save
  if (await waitText(/Number for Kolnoa Test 2/, 1500)) await tap(/^Save$/);
  const chs = await call('GET', '/api/iptv/channels');
  ch2Id = chs.find((c) => c.name === 'Kolnoa Test 2').id;
  const nums = await waitFor(async () => { const x = (await call('GET', '/api/state?profile=' + await testerId(call))).profileData.tv.numbers; return x[ch2Id] === 12 && x; }, 6000, 200);
  assert(nums, 'number not saved');
  if (TV) { await toTile(/Kolnoa Test 1/); await key('DPAD_CENTER'); } else await tap(/^Kolnoa Test 1(,|$)/);
  assert(await playing(30_000), 'channel 1 did not play');
  await key('1', '2');
  assert(await waitText(/^Kolnoa Test 2$/, 8000), '1 2 did not reach channel 2');
  assert(await playing(30_000), 'channel 2 did not play');
  // Watched long enough to count (3 s, Live.kt): the app reopens on it. Waited for in the saved state rather than slept.
  assert(await waitFor(async () => (await call('GET', '/api/state?profile=' + await testerId(call))).profileData.tv.recent?.[0] === ch2Id, 10_000, 200), 'channel 2 was not saved as the last watched');
  await toWall();
  return 'Kolnoa Test 2 = 12';
});

await step('live TV: TV guide grid — pages in time; a future programme is set to record', async () => {
  if (TV) { // Back from the player can leave focus in the side menu: from there Right goes to the groups, Up from them to the button
    if (!/Kolnoa Test|channels|watched|Kolnoa test|All|Favorites/.test(focusedLabel() || '')) { await focus(/^Live TV/, 'DPAD_UP', 8); await intoPage(); }
    await focus(/^TV guide/, 'DPAD_UP', 10); await key('DPAD_CENTER');
  } else await tap(/^TV guide$/);
  // BobTV's guide is drawn (GuideView): what the line crosses is written large in the head above it
  const head = () => (dump() || []).map((x) => x.text).find((t) => /^Show \d-/.test(t));
  // (a phone has no head until a programme is touched: there the guide's own chips say it is up)
  const first = TV ? await waitFor(async () => head(), 15_000, 200) : (await waitText(/^Tomorrow$/, 15_000)) && '(phone)';
  assert(first, 'the guide shows no programmes');
  shot('07d-guide');
  const before = (await call('GET', '/api/recordings')).length;
  if (TV) { await sleep(600); for (let i = 0; i < 8; i++) await key('DPAD_RIGHT'); }
  // (phone: the fake guide has no programmes tomorrow; a touch on a later block asks what to do with it)
  const later = await waitFor(async () => { const h = head(); return h && h !== first && h; }, 4000, 150);
  shot('07e-guide-later');
  if (TV) await key('DPAD_CENTER');
  else { // a block more than 30 min right of the line on the first row: one that starts later
    const t = find(/^Tomorrow$/); touch(Math.round(frame().w * 0.95), t.y + 260);
    assert(await waitText(/^Record$/, 5000), 'no Record in what the touch asked'); await tap(/^Record$/);
  }
  const rec = await waitFor(async () => { const l = await call('GET', '/api/recordings'); return l.length > before && l.at(-1); }, 8000, 200);
  assert(rec, `no recording set from the guide (head: ${head()})`);
  await call('POST', `/api/recordings/${rec.id}/stop`).catch(() => {});
  await call('DELETE', `/api/recordings/${rec.id}`).catch(() => {});
  await key('BACK');
  if (TV) await key('DPAD_LEFT'); // the remote back on the side menu, where the next step starts
  return `head ${first} → ${later || '(same)'}; set “${rec.title}”`;
});

await step('movie: preview card → Watch → automatic source (404 skipped)', async () => {
  if (TV) { await toRail(); await focus(/^Home$/, 'DPAD_UP'); await key('DPAD_CENTER'); await waitText(/Test movies/, 15_000); await focus(/Test Movie/, 'DPAD_RIGHT', 3); await sleep(1200); shot('06d-poster-focus'); await key('DPAD_CENTER'); } // Right from the rail lands on the first poster once the rows are there (1.2 s: the picture and the focus glow, for looking at)
  else { // tap the poster picture (its label under it is not part of the tile), not the featured banner's title
    await tap(/^Home$/); await waitText(/Test movies/, 15_000);
    const n = (dump() || []).filter((x) => /^Test Movie$/.test(x.desc)).sort((p, q) => q.y - p.y)[0];
    assert(n, 'no Test Movie poster'); touch(n.x, n.y); await settle(600);
  }
  // The poster opens its card: synopsis, cast, Watch (focused on TV) / Browse; the movie starts muted on top.
  if (!await waitText(/^Watch$|^Resume$/, 20_000)) {
    shot('07-no-card');
    assert(false, `no preview card with Watch (picture 07-no-card; on screen: ${(dump() || []).map(label).filter(Boolean).join(' | ').slice(0, 200)})`);
  }
  assert(await waitText(/Starring/, 5000), 'card has no cast line');
  await waitFor(async () => plog().find((l) => /preview frame pos=/.test(l)), 4000, 200); // the movie's picture in the card (was: 4 s)
  shot('07-card');
  await openWatch();
  const t0 = Date.now();
  const c = await playing(60_000);
  await sleep(3000); // let the first subtitle cue (Hebrew, drawn by the player — not in the UI tree) come up before the screenshot
  shot('08-movie');
  assert(c, 'movie never played');
  const requests = providerLog().slice(beforeHome);
  assert(requests.includes('clip: preflight') && !requests.includes('clip: playback'), 'debrid clip must only reach the engine range check');
  return `playing after ${((Date.now() - t0) / 1000).toFixed(1)} s (screenshot 08 should show Hebrew subtitles)`;
});

// Subtitle cues change every 5 s (test/fake-provider.mjs); a picture every ~2.5 s catches each of the six Hebrew lines.
/** Back until Home shows: the card opens the player from Home, so one Back (two when the controls are up). One more leaves the app. */
async function toHome() { for (let i = 0; i < 3 && !find(/Test movies/); i++) { await key('BACK'); await waitText(/Test movies/, 1500); } }
// Card → Watch. The card's player is handed to the full-screen one (same stream, no new load).
async function openWatch() {
  assert(await waitText(/^Watch$|^Resume$/, 20_000), 'no preview card with Watch');
  if (TV) await key('DPAD_CENTER'); else await tap(/^Watch$|^Resume$/);
}
// (A cue lasts 2-4.5 s of each 5; 13 pictures 2.5 s apart cover 6+ cues, so each of the six Hebrew lines is caught. Content time: it cannot be shorter.)
const subShots = async (name) => { for (let i = 1; i <= 13; i++) { shot(`08s-${name}-${String(i).padStart(2, '0')}`); await sleep(2500); } };

await step('movie: Hebrew punctuation, file typed like most real Hebrew subtitles', async () => {
  await subShots('reversed');
  return 'pictures 08s-reversed-*: punctuation on the left end of each Hebrew line, dialogue dashes on the right';
});

await step('movie: Source picker lists the sources', async () => {
  if (TV) { await key('DPAD_DOWN'); await focus(/Source \d\/\d/, 'DPAD_RIGHT'); await key('DPAD_CENTER'); } // Down shows hidden controls and does nothing when they are up (Center would pause; Left/Right seek)
  else { await key('MEDIA_PAUSE'); await showControls(/Source \d\/\d/); await tap(/Source \d\/\d/); } // paused, the controls stay up and the screen can be read
  const ok = await waitText(/broken link/, 8000);
  shot('09-sources');
  assert(ok, 'source list does not show the broken-link source');
  await key('BACK');
});

await step('movie: "Picture and speed" menu', async () => {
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

await step('movie: Fit / Fill / Stretch button in the controls cycles the picture', async () => {
  const seen = [];
  if (TV) { // paused meanwhile: the 2-minute test movie must not run out before the progress step
    await key('MEDIA_PAUSE'); await key('DPAD_DOWN'); await focus(/^Fit$/, 'DPAD_RIGHT', 10);
    for (const want of [/^Fill$/, /^Stretch$/, /^Fit$/]) { await key('DPAD_CENTER'); if (await focusIs(want, 1500)) seen.push(want.source.slice(1, -1)); if (seen.length === 1) shot('09c-fill'); }
    await key('MEDIA_PLAY');
  } else {
    await key('MEDIA_PAUSE'); await showControls(/^Fit$/);
    for (const [from, want] of [[/^Fit$/, /^Fill$/], [/^Fill$/, /^Stretch$/], [/^Stretch$/, /^Fit$/]]) { await tap(from); if (await waitText(want, 4000)) seen.push(want.source.slice(1, -1)); if (seen.length === 1) shot('09c-fill'); }
    await key('MEDIA_PLAY');
  }
  assert(seen.join() === 'Fill,Stretch,Fit', `the button showed ${seen.join(' → ') || 'nothing'} (want Fill → Stretch → Fit)`);
  return 'Fit → Fill → Stretch → Fit (picture 09c: filled)';
});

if (!TV) await step('phone: swipe down on the right half → volume overlay, left half → brightness overlay', async () => {
  await showControls(/Source \d\/\d/); // the player must be in front
  const { w, h } = frame();
  const vol = () => +/volume is (\d+)/.exec(sh('cmd media_session volume --stream 3 --get'))[1];
  const out = [];
  // Start above 0 (an earlier run can leave the emulator silent). Set directly: the volume keys bring up the system's volume
  // panel over the right half, where the swipe goes (and it stays up longer while the test agent is connected).
  sh('cmd audio set-volume 3 10'); // (cmd media_session volume --set does nothing on Android 16)
  for (const [kind, x] of [['volume', 0.8], ['brightness', 0.2]]) {
    const v0 = vol();
    // Swipe down (quieter / darker).
    // (the finger stays down 2.5 s: long enough to read the overlay with the agent; it was 6 s for slow uiautomator reads)
    const sw = spawn(ADB, ['-s', SERIAL, 'shell', `input swipe ${Math.round(w * x)} ${Math.round(h * 0.25)} ${Math.round(w * x)} ${Math.round(h * 0.6)} 2500`], { stdio: 'ignore' });
    const seen = await waitText(new RegExp('^' + kind + '$'), 2300);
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

await step('movie: progress saved', async () => {
  // The player saves the position when it closes (and every 10 s while playing): leave, then read the library (it was:
  // play 11 s more, leave, read).
  await toHome();
  const s = (await waitFor(async () => { const x = (await call('GET', '/api/state?profile=' + await testerId(call))).profileData?.library?.ktm1?.state; return x?.timeOffset > 5 && x; }, 11_000, 200))
    || (await call('GET', '/api/state?profile=' + await testerId(call))).profileData?.library?.ktm1?.state;
  assert(s?.timeOffset > 5, 'no saved position: ' + JSON.stringify(s));
  return `timeOffset ${Math.round(s.timeOffset)} s`;
});

await step('movie: Hebrew punctuation, file typed right to left (Subtitle check)', async () => {
  if (TV) {
    await toRail(); await focus(/^Home$/, 'DPAD_UP'); await key('DPAD_CENTER'); await waitText(/Test movies/, 15_000);
    // Continue watching (one tile) sits above Test movies now: Right until a row ends, then Down a row, then Right again.
    for (let i = 0, last = '', prev = ''; i < 10; i++) {
      const l = focusedLabel() || '';
      if (/Subtitle check/.test(l)) break;
      prev = prev === 'DPAD_RIGHT' && l === last ? 'DPAD_DOWN' : 'DPAD_RIGHT';
      await key(prev); last = l;
    }
    assert(await focusIs(/Subtitle check/), 'could not reach the Subtitle check poster');
    await key('DPAD_CENTER');
  } else {
    await tap(/^Home$/);
    const { w, h } = frame();
    sh(`input swipe ${w >> 1} ${Math.round(h * 0.8)} ${w >> 1} ${Math.round(h * 0.35)} 400`); await settle(1200);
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
  if (TV) { await key('DPAD_DOWN'); await focus(new RegExp(button), 'DPAD_RIGHT', 10); await key('DPAD_CENTER'); await waitText(item, 3000); await focus(item, 'DPAD_DOWN', 12); await key('DPAD_CENTER'); }
  else { const b = new RegExp(`^${button}$`); await key('MEDIA_PAUSE'); await showControls(b); await tap(b); await tap(item); await key('MEDIA_PLAY'); } // paused, the screen holds still (whole label: "Subtitles synced …" is a message, not the button)
}
const switched = async (what, since, ok) => {
  const got = await waitFor(async () => plog().slice(since).find(ok), 10_000, 200);
  await sleep(4000); // watching for a reload, a jump or a stall after the switch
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

await step('languages: Hebrew addon subtitles start over the default-flagged English', async () => {
  sh('logcat -c');
  if (TV) {
    await toRail(); await focus(/^Home$/, 'DPAD_UP'); await key('DPAD_CENTER'); await waitText(/Test movies/, 15_000);
    for (let i = 0, last = '', prev = ''; i < 12; i++) {
      const l = focusedLabel() || '';
      if (/Languages/.test(l)) break;
      prev = prev === 'DPAD_RIGHT' && l === last ? 'DPAD_DOWN' : 'DPAD_RIGHT';
      await key(prev); last = l;
    }
    assert(await focusIs(/Languages/), 'could not reach the Languages poster');
    await key('DPAD_CENTER');
  } else {
    await tap(/^Home$/);
    const { w, h } = frame();
    sh(`input swipe ${w >> 1} ${Math.round(h * 0.8)} ${w >> 1} ${Math.round(h * 0.35)} 400`); await settle(1200);
    if (!find(/Languages/)) { sh(`input swipe ${Math.round(w * 0.8)} ${Math.round(h * 0.5)} ${Math.round(w * 0.2)} ${Math.round(h * 0.5)} 400`); await settle(1000); }
    await tap(/Languages/);
  }
  await openWatch();
  assert(await playing(60_000), 'Languages never played');
  const ext = await waitFor(async () => plog().find((l) => /external subtitles lang=Hebrew/.test(l)), 20_000, 500);
  await sleep(2500);
  shot('10-languages-hebrew');
  const english = plog().filter((l) => /tracks text=\[[^\]]*\ben/.test(l));
  assert(ext, `Hebrew addon subtitles never chosen: ${plog().join(' / ')}`);
  // The embedded English is decoded, hidden, only as the timing reference that the Hebrew file is synced to.
  assert(!english.length || /reference=en/.test(ext), `English was on screen: ${english.join(' / ')}`);
  return `Hebrew chosen${english.length ? ', the embedded English decoded hidden as the timing reference' : ''} (picture 10 should show Hebrew)`;
});

await step('languages: the Hebrew file (2 s late) is synced to the embedded English, during the start', async () => {
  // The English track is read from the file itself as soon as its tracks are known (no need to wait for it to play).
  // Once a second (each look reads the device's whole log: more often slows the phone while it reads the English track;
  // the time asserted comes from the log's own stamps, not from when it is looked at).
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

await step('languages: switching subtitles to the embedded English keeps playing in place', async () => {
  const n = plog().length;
  await pickIn('Subtitles', /^English/);
  // The English track is already selected (hidden, as the sync reference): picking it just turns the addon file off and shows it.
  const out = await switched('subtitle switch', n, (l) => /tracks text=\[en/.test(l) || /external subtitles off/.test(l));
  const tracks = plog().filter((l) => /tracks text=/.test(l)).at(-1) || '';
  assert(/text=\[en/.test(tracks), `English not selected: ${tracks}`);
  shot('11-languages-english'); await sleep(2500); shot('11-languages-english-b'); // cues last 4 s of every 5: one of the two shows a line
  return out;
});

await step('languages: switching audio keeps playing in place', async () => {
  const n = plog().length;
  try {
    await pickIn('Audio', /^Hebrew/);
    return await switched('audio switch', n, (l) => /audio=\[he/.test(l));
  } finally { await toHome(); }
});

await step('recording on the device (no ffmpeg)', async () => {
  const chs = await call('GET', '/api/iptv/channels');
  const now = Date.now();
  const rec = await call('POST', '/api/recordings', { ch: chs[0].id, title: 'Device recording', start: now, end: now + 600_000 });
  // The recorder counts bytes as it writes (recorder.js): stop once three 2 s segments are on disk (it was: 20 s).
  await waitFor(async () => (await call('GET', '/api/recordings')).find((x) => x.id === rec.id && x.status === 'recording' && x.bytes > 300_000), 30_000, 250);
  await call('POST', `/api/recordings/${rec.id}/stop`); // recordings keep 3 min of padding unless stopped
  const done = await waitFor(async () => (await call('GET', '/api/recordings')).find((x) => x.id === rec.id && ['done', 'failed'].includes(x.status)), 30_000, 250);
  assert(done?.status === 'done' && done.bytes > 100_000, 'recording: ' + JSON.stringify(done || (await call('GET', '/api/recordings')).find((x) => x.id === rec.id)));
  return `${(done.bytes / 1e6).toFixed(1)} MB`;
});

await step('settings reachable', async () => {
  if (TV) { await toRail(); await focus(/^Settings$/, 'DPAD_DOWN'); await key('DPAD_CENTER'); } else await tap(/^Settings$/);
  assert(await waitText(/Sign in with Stremio|Stremio account/, 10_000), 'Settings has no Stremio section');
  shot('10-settings');
});

await step('profiles: Switch profile → Manage profiles → edit dialog → pick Tester again', async () => {
  if (TV) { await intoPage(); await focus(/Switch profile/, 'DPAD_UP', 3); await key('DPAD_CENTER'); } else await tap(/Switch profile/);
  assert(await waitText(/Who's watching/, 10_000), 'Switch profile did not open the picker');
  if (TV) { await focus(/^Manage profiles$/, 'DPAD_DOWN', 2); await key('DPAD_CENTER'); } else await tap(/^Manage profiles$/);
  assert(await waitText(/^Done$/, 8000), 'manage mode did not start (no Done button)');
  shot('11-manage-profiles');
  if (TV) { await key('DPAD_UP'); await focus(/Tester/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); }
  else { await sleep(800); await tap(/^Tester$/); if (!(await waitText(/Edit Tester/, 4000))) await tap(/^Tester$/); } // the first tap can land while the screen is still switching to manage mode
  assert(await waitText(/Edit Tester/, 8000), 'no "Edit Tester" dialog');
  shot('12-edit-profile');
  const fields = ['Name', 'Kids profile', 'Delete profile'].filter((t) => find(new RegExp(t)));
  for (let i = 0; i < 3 && find(/Edit Tester/); i++) { await key('BACK'); await settle(800); } // the first Back only hides the on-screen keyboard (the name field is focused on open)
  assert(await waitText(/^Done$/, 8000), 'Back from the editor left manage mode');
  if (TV) { await focus(/^Done$/, 'DPAD_DOWN', 3); await key('DPAD_CENTER'); } else await tap(/^Done$/);
  assert(await waitText(/Who's watching/, 8000), 'Done did not return to the picker');
  if (TV) { await key('DPAD_UP'); await focus(/Tester/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); } else await tap(/^Tester$/);
  assert(await waitText(/Test movies/, 20_000), 'home did not come back after picking Tester');
  return `editor shows: ${fields.join(', ')}`;
});

await step('settings: Browse addons dialog opens', async () => {
  // Touch-scroll and tap on both flavours: with the D-pad on TV the focused text fields of the "Add a playlist" form swallow Up/Down (see the report).
  if (TV) { await toRail(); await focus(/^Settings$/, 'DPAD_DOWN'); await key('DPAD_CENTER'); } else await tap(/^Settings$/);
  assert(await scrollTo(/Browse addons/), 'no "Browse addons" button in Settings');
  await tap(/Browse addons/);
  assert(await waitText(/^Official$/, 10_000), 'the addon browser did not open');
  const list = await waitFor(async () => find(/Install|Installed|Set up on stremio/) || find(/Couldn't load the list/), 20_000, 200);
  shot('13-addon-browser');
  await key('BACK');
  return list ? (/Couldn't/.test(label(list)) ? 'dialog opens; list failed to load (no internet?)' : 'dialog opens, Official list loaded') : 'dialog opens; list still loading after 20 s';
});

await step('start: the app opens on Home, not Live TV, by default', async () => {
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

await step('with "Start on the last TV channel watched" on, the app starts on the last channel watched', async () => {
  const pid = await testerId(call);
  await call('PUT', `/api/p/${pid}/settings`, { startOnLive: true });
  await launch();
  // BobTV's player shows nothing over the video once it plays: OK (TV) or a touch brings its panel, whose head is "LIVE" then the name.
  assert(await playing(30_000), 'did not open in the player');
  const head = () => { const d = dump() || []; const i = d.findIndex((x) => x.text === 'LIVE'); return i >= 0 && (d.slice(i + 1).find((x) => x.text)?.text || '?'); };
  if (!head()) { if (TV) await key('DPAD_CENTER'); else touch(500, 300); }
  const on = await waitFor(async () => head(), 5000, 100);
  assert(on, 'did not open in the player');
  assert(on === 'Kolnoa Test 2', `opened on ${on}, not the last channel watched (Kolnoa Test 2)`);
  assert(await playing(30_000), 'the channel did not play');
  shot('14-resumed');
  // (the first Back closes the panel opened above)
  let left = false;
  for (let i = 0; i < 3 && !left; i++) { await key('BACK'); left = !!await waitFor(async () => find(/Test movies/) || onWall(), 4000, 100); }
  assert(left, 'Back did not leave the player');
  await call('PUT', `/api/p/${pid}/settings`, { startOnLive: false });
});

await step('playlists: removing one takes its channels, favourites and numbers out of Live TV at once, and after a restart', async () => {
  const { first, second, id } = await addSecond(call, `10.0.2.2:${new URL(PROVIDER).port}`);
  const pid = await testerId(call);
  await call('PUT', `/api/p/${pid}/tv`, { ...savedFor(first, second), hidden: [] });
  await call('PUT', `/api/p/${pid}/settings`, { startOnLive: false });
  const openLive = async () => {
    if (TV) { await toRail(); await focus(/^Live TV/, 'DPAD_UP', 8); await key('DPAD_CENTER'); } else await tap(/^Live TV$/);
    assert(await waitText(/^Kolnoa Test 1(,|$)/, 20_000), 'Live TV did not open: ' + focusedLabel());
    // after the tap on Remove (touch mode) focus can stay in the side menu, which then covers the first tiles
    if (TV) await intoPage();
    // (a channel tile is one node: its name can be in its description, "Second 1, now: …", rather than its own text)
    let seen = new Set();
    await waitFor(async () => { seen = new Set((dump() || []).flatMap((n) => [n.text, ...n.desc.split(/, now: |, /)])); return seen.has('40') && seen.has('41'); }, 11_500, 100); // the wall settles after a removal
    await settle(1500); // and the second playlist's tiles, when there is one, have come in too
    seen = new Set((dump() || []).flatMap((n) => [n.text, ...n.desc.split(/, now: |, /)]));
    if (!(seen.has('40') && seen.has('41'))) shot('17x-numbers-missing');
    assert(seen.has('40') && seen.has('41'), 'the numbers of the other playlist are gone: ' + [...seen].join(' | '));
    return ['Second 1', 'Second list'].filter((t) => seen.has(t));
  };
  await launch();
  await waitText(/Test movies/, 30_000);
  const firstSeen = await openLive();
  assert(firstSeen.includes('Second 1'), 'the second playlist never showed: ' + (dump() || []).map(label).filter(Boolean).join(' | ').slice(0, 600)); // (on a phone its group chip can be off-screen)
  shot('15-two-playlists');
  if (TV) { await toRail(); await focus(/^Settings$/, 'DPAD_DOWN'); await key('DPAD_CENTER'); } else await tap(/^Settings$/);
  await waitText(/Stremio account/, 15_000);
  assert(await scrollTo(/^Second$/), 'the playlist is not in Settings');
  const d = dump(), row = d.find((n) => n.text === 'Second');
  const b = d.filter((n) => n.desc === 'Remove').sort((p, q) => Math.abs(p.y - row.y) - Math.abs(q.y - row.y))[0];
  touch(b.x, b.y);
  assert(await waitFor(async () => { const x = dump(); return x && !x.some((n) => n.text === 'Second'); }, 10_000, 100), 'still listed in Settings');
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

if (TV) await step('playlists (TV): Add playlist with the remote keeps focus on the button and shows "added"', async () => {
  // Bug seen on a real TV: the button turned disabled while adding, focus fell to the side menu, the next OK left Settings.
  await toRail(); await focus(/^Settings$/, 'DPAD_DOWN'); await key('DPAD_CENTER');
  await waitText(/Stremio account/, 15_000);
  assert(await scrollTo(/^Playlist URL/), 'no playlist URL field');
  await tap(/^Playlist URL/); await sleep(400); // the keyboard comes up
  sh(`input text 'http://10.0.2.2:${new URL(PROVIDER).port}/list2.m3u'`);
  // Tab steps field → field → button (Up/Down stay inside a text field on the emulator); each Back hides the keyboard Tab opened.
  await key('BACK', 'TAB', 'BACK', 'TAB');
  assert(await focusIs(/Add playlist/), `the remote is on ${focusedLabel()}, not Add playlist`);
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
await step('updates: a found update pops up on start with its notes; "Remind me later" hides it, also after a restart', async () => {
  // It may open in the last channel (Back leaves it): wait for whichever shows first.
  const start = async () => { await launch(); if (find(/other channels/, await waitFor(async () => { const d = dump(); return d?.some((x) => /other channels|Test movies|Update available/.test(label(x))) && d; }, 10_000, 100))) await key('BACK'); };
  sh(`am force-stop ${PKG}`);
  sh(`run-as ${PKG} sh -c 'rm -f shared_prefs/kolnoa_update.xml; mkdir -p files; echo http://10.0.2.2:${new URL(PROVIDER).port}/gh/latest > files/update-api'`);
  const t0 = Date.now();
  await start();
  assert(await waitText(/Update available/, 30_000), 'no update pop-up');
  const took = Date.now() - t0; // the app looks 4 s after start (Updater.kt), then fetches
  assert(await waitText(/Fake release for the update test/, 3_000), 'the pop-up has no (English) release notes');
  assert(!(dump() || []).some((x) => /מזויפת/.test(x.text)), 'the Hebrew notes were shown on an English device');
  shot('19-update-popup');
  if (TV) { assert(await focusIs(/^Update/), `the remote is on ${focusedLabel()}, not Update`); await focus(/Remind me later/, 'DPAD_RIGHT', 3); await key('DPAD_CENTER'); }
  else await tap(/^Remind me later$/);
  assert(await waitFor(async () => !(dump() || []).some((x) => /Update available/.test(x.text)), 5_000, 100), 'the pop-up stayed');
  // As long as the pop-up took to come the first time, and 2 s more (it was a fixed 9 s): it would have come back by then.
  const t1 = Date.now(); await start(); await sleep(Math.max(0, Math.min(9000, took + 2000) - (Date.now() - t1)));
  assert(!(dump() || []).some((x) => /Update available/.test(x.text)), 'the pop-up came back after "Remind me later"');
  sh(`run-as ${PKG} rm -f files/update-api`);
  return `pop-up ${(took / 1000).toFixed(1)} s after start; not back ${((Date.now() - t1) / 1000).toFixed(1)} s after a restart`;
});

await finish();

async function finish() {
  await step('app still alive (no crash)', async () => {
    const pid = sh(`pidof ${PKG}`);
    const crash = sh(`logcat -d -b crash`);
    assert(pid, 'app process is gone');
    assert(!crash.includes(PKG), crash.slice(0, 800));
    return `pid ${pid}`;
  });
  agent('drain', 120_000); // the screenshots still being taken
  agentProc?.kill();
  if (!args.has('--keep')) {
    if (REAL) sh(`pm clear ${PKG}`); // discard the test copy of configured addon URLs
    try { execFileSync(ADB, ['-s', SERIAL, 'emu', 'kill'], { timeout: 20_000 }); } catch {} // the console call can hang on a busy emulator
    if (execFileSync(ADB, ['devices']).toString().includes(SERIAL)) try { execFileSync(ADB, ['-s', SERIAL, 'shell', 'reboot', '-p'], { timeout: 20_000 }); } catch {}
  }
  r.done();
}
