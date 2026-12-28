// Shared helpers for the end-to-end suites: fake provider, isolated engines, result reporting.
// Everything runs on its own data folder under test/.run — never the user's %APPDATA%\kolnoa or Desktop\kolnoa\data.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const OUT = path.join(ROOT, 'test', '.out');
export const RUN = path.join(ROOT, 'test', '.run');
// FAKE_PORT: Windows reserves whole port ranges on some machines (8885-8984 here), which makes 8901 fail with EACCES.
export const PROVIDER = `http://127.0.0.1:${process.env.FAKE_PORT || 8901}`;
// One log per provider: suites running at the same time (test/all.mjs) each have their own provider and count only their requests.
const PROVIDER_LOG = path.join(OUT, `provider-${process.env.FAKE_PORT || 8901}.log`);
fs.mkdirSync(OUT, { recursive: true });
// Where the time goes: ms per kind of wait or probe, per step (in the suite's JSON) and in total.
export const prof = {};
export const tally = (k, ms) => { prof[k] = (prof[k] || 0) + ms; };
export const timed = (k, f) => (...a) => { const s = performance.now(); try { return f(...a); } finally { tally(k, performance.now() - s); } };
export const sleep = (ms) => { tally('sleep', ms); return new Promise((r) => setTimeout(r, ms)); };
export const args = new Set(process.argv.slice(2));
export const arg = (name, def) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : def; };

const children = [];
process.on('exit', () => { for (const c of children) try { c.kill(); } catch {} });
process.on('SIGINT', () => process.exit(130));

export async function ok(url, ms = 1500) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(ms) })).ok; } catch { return false; }
}
export async function waitFor(fn, ms, every = 200) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; tally('poll', every); await new Promise((r) => setTimeout(r, every)); }
}

/** Starts the fake provider unless one is already running. */
export async function provider() {
  if (await ok(`${PROVIDER}/list.m3u`)) return;
  const c = spawn(process.execPath, [path.join(ROOT, 'test', 'fake-provider.mjs')], { stdio: ['ignore', 'pipe', 'inherit'] });
  children.push(c);
  c.stdout.on('data', (d) => fs.appendFileSync(PROVIDER_LOG, d));
  if (!(await waitFor(() => ok(`${PROVIDER}/list.m3u`), 180_000))) throw new Error('fake provider did not start');
}
export const providerLog = () => { try { return fs.readFileSync(PROVIDER_LOG, 'utf8'); } catch { return ''; } };

/** A fresh engine on its own data folder and a free port; serves the built client (dist/). */
export async function engine(name, { port = '0', dev = false, keep = false } = {}) { // keep: a restart on the same data
  if (!dev && !fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('dist/ missing: run `npm run build` first');
  const data = path.join(RUN, name);
  if (!keep) fs.rmSync(data, { recursive: true, force: true });
  fs.mkdirSync(data, { recursive: true });
  const req = createRequire(import.meta.url);
  const c = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js'), ...(dev ? ['--dev'] : [])], {
    env: { ...process.env, KOLNOA_DATA: data, PORT: String(port), HOST: '127.0.0.1', KOLNOA_FFMPEG: req('ffmpeg-static'), KOLNOA_FFPROBE: req('ffprobe-static').path,
      // The in-app updater sees a fake GitHub release (v99) and an older build of itself; KOLNOA_INSTALLER lets it offer to install.
      KOLNOA_UPDATE_API: `${PROVIDER}/gh/latest`, KOLNOA_VERSION: '0.0.1', KOLNOA_INSTALLER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(c);
  const log = path.join(OUT, `engine-${name}.log`);
  c.stderr.on('data', (d) => fs.appendFileSync(log, d));
  const base = await new Promise((res, rej) => {
    c.stdout.on('data', (d) => { fs.appendFileSync(log, d); const m = /Kolnoa on (http:\/\/localhost:\d+)/.exec(d); if (m) res(m[1].replace('localhost', '127.0.0.1')); });
    c.once('exit', (code) => rej(new Error(`engine exited (${code}), see ${log}`)));
  });
  return { base, data, stop: () => new Promise((res) => { c.once('exit', res); c.kill(); }) };
}

export const api = (base) => async (method, p, body) => {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p}: ${j.error || r.status}`);
  return j;
};

/**
 * The standard test world: one profile, the fake playlist, the fake addon as the only addon.
 * `host` is how the engine reaches the provider (10.0.2.2 from an emulator).
 */
export async function seed(base, { host = PROVIDER.replace('http://', ''), addon = 'addon', profile = 'Tester' } = {}) {
  const call = api(base);
  let st = await call('GET', '/api/state');
  assert(!st.account, 'refusing to seed a signed-in engine');
  if (!st.profiles.some((p) => p.name === profile)) st = await call('POST', '/api/profiles', { name: profile });
  const manifest = await (await fetch(`${PROVIDER}/${addon}/manifest.json`)).json();
  st = await call('PUT', '/api/addons', [{ transportUrl: `http://${host}/${addon}/manifest.json`, manifest, flags: {} }]);
  if (!st.iptvSources?.length) st = await call('POST', '/api/iptv/sources', { type: 'm3u', name: 'Fake', url: `http://${host}/list.m3u` });
  return st;
}

/** Adds the fake provider's second playlist next to the seeded one; returns both playlists' channels. */
export async function addSecond(call, host = PROVIDER.replace('http://', '')) {
  const st = await call('POST', '/api/iptv/sources', { type: 'm3u', name: 'Second', url: `http://${host}/list2.m3u` });
  const chs = await call('GET', '/api/iptv/channels');
  const of = (g) => chs.filter((c) => c.group === g);
  assert(of('Kolnoa test').length === 2 && of('Second list').length === 2, 'channels: ' + chs.map((c) => c.name));
  return { id: st.iptvSources.find((s) => s.name === 'Second').id, first: of('Kolnoa test'), second: of('Second list') };
}
/** A profile's Live TV customisation covering the channels of both playlists. */
export const savedFor = (first, second) => {
  const [a = [], b = []] = [first, second].map((l) => l.map((c) => c.id));
  return {
    favorites: [...b, ...a], recent: [...b.slice(0, 1), ...a], hidden: b.slice(1),
    numbers: Object.fromEntries([...b.map((id, i) => [id, 50 + i]), ...a.map((id, i) => [id, 40 + i])]),
    channelOrder: { ...(a.length && { 'Kolnoa test': [...a].reverse() }), ...(b.length && { 'Second list': [...b].reverse() }) },
  };
};

/** --real runs: Hen's own addons (Torrentio RD, Comet, Cinemeta, Hebrew subtitles…) copied from the desktop app's state —
 *  read only, his account / library are never touched — into the test engine, and current titles played through them. */
export const HENS_STATE = path.join(process.env.APPDATA || '', 'kolnoa', 'data', 'state.json');
// Subtitle addons can use small daily quotas, so they are installed only
// for the step that tests subtitles ({ subs: true }); the card / player steps run without them.
const seededClients = new WeakSet();
export function withoutSubtitles(addons) {
  // Mixed addons must keep their streams and catalogs, but cannot be asked for subs in a playback test.
  return addons.flatMap((a) => {
    const resources = a.manifest?.resources || [];
    const keep = resources.filter((x) => (x.name || x) !== 'subtitles');
    if (keep.length === resources.length) return [a];
    return keep.length ? [{ ...a, manifest: { ...a.manifest, resources: keep } }] : [];
  });
}
export async function realAddons(call, { subs = false } = {}) {
  // The engine writes addon changes through to Stremio whenever it has an account.
  const st = await call('GET', '/api/state');
  assert(!st.account && st.profiles.some((p) => p.name === 'Tester') && (seededClients.has(call) || st.addons.some((a) => /^kolnoa\.test(\.slow)?$/.test(a.manifest?.id))),
    'real addons require the isolated, signed-out test engine');
  const all = JSON.parse(fs.readFileSync(HENS_STATE, 'utf8')).addons.filter((a) => !/^http:\/\/(127\.0\.0\.1|localhost)/.test(a.transportUrl));
  const list = subs ? all : withoutSubtitles(all);
  assert(list.some((a) => a.manifest?.resources?.some((r) => (r.name || r) === 'stream')), `no stream addon in ${HENS_STATE}`);
  await call('PUT', '/api/addons', list);
  seededClients.add(call);
  return list.length;
}
/** The test profile half-way through both (Continue watching row): the series resumes mid-episode, like Hen's card. */
export const REAL_SERIES = { type: 'series', id: 'tt33043892', name: 'Dexter: Resurrection', video: 'tt33043892:2:4', ep: 'S2E4', at: 600 };
export const REAL_MOVIE = { type: 'movie', id: 'tt12042730', name: 'Project Hail Mary', at: 900 };
// Anime: the automatic pick must be AnimeIL's stream (Hebrew subtitles), ahead of Torrentio's 55 cached ones.
export const REAL_ANIME = { type: 'series', id: 'tt12343534', name: 'Jujutsu Kaisen', video: 'tt12343534:1:1', ep: 'S1E1', at: 120, addon: 'AnimeIL-TV', src: /output\.m3u8/ };
export async function realLibrary(call, pid) {
  for (const [n, t] of [REAL_ANIME, REAL_MOVIE, REAL_SERIES].entries()) { // the series last: first in the row
    const m = (await (await fetch(`https://v3-cinemeta.strem.io/meta/${t.type}/${t.id}.json`)).json()).meta;
    const now = new Date(Date.now() - (2 - n) * 60_000).toISOString();
    await call('PUT', `/api/p/${pid}/library/${t.id}`, { _id: t.id, type: t.type, name: m.name, poster: m.poster, background: m.background, logo: m.logo, posterShape: 'poster',
      removed: false, temp: false, _ctime: now, _mtime: now, state: { video_id: t.video || t.id, timeOffset: t.at, duration: 3600, lastWatched: now, watched: [], timesWatched: 0 } });
  }
}

/** Id of the seeded test profile (a fresh engine also has a default "Main" profile, so profiles[0] is not it). */
export const testerId = async (call) => (await call('GET', '/api/state')).profiles.find((p) => p.name === 'Tester').id;

/** Collects pass/fail lines and writes test/.out/<suite>.json; exit code 1 when anything failed. */
export function report(suite) {
  fs.mkdirSync(OUT, { recursive: true });
  const results = [];
  const t0 = Date.now();
  return {
    dir: (() => { const d = path.join(OUT, suite); fs.mkdirSync(d, { recursive: true }); return d; })(),
    async step(name, fn) {
      const s = Date.now(), p0 = { ...prof };
      const used = () => Object.fromEntries(Object.entries(prof).map(([k, v]) => [k, Math.round(v - (p0[k] || 0))]).filter(([, v]) => v > 0));
      try {
        const detail = await fn();
        results.push({ name, ok: true, ms: Date.now() - s, prof: used(), detail });
        console.log(`  ✓ ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
        return detail;
      } catch (e) {
        results.push({ name, ok: false, ms: Date.now() - s, prof: used(), error: e.message });
        console.log(`  ✗ ${name} — ${e.message}`);
        return null;
      }
    },
    done() {
      const failed = results.filter((r) => !r.ok).length;
      const total = Object.fromEntries(Object.entries(prof).map(([k, v]) => [k, Math.round(v / 1000)]));
      fs.writeFileSync(path.join(OUT, `${suite}.json`), JSON.stringify({ suite, at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), failed, prof: total, results }, null, 2));
      console.log(`${suite}: ${results.length - failed}/${results.length} passed in ${Math.round((Date.now() - t0) / 1000)} s (s per kind: ${JSON.stringify(total)}) → test/.out/${suite}.json`);
      process.exit(failed ? 1 : 0);
    },
  };
}
export const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
