// In-app updates (desktop). Looks at the project's latest GitHub release and, in the installed Windows app,
// downloads the installer, checks it against the release's SHA256SUMS.txt and runs it.
// Release contract (also used by the Android app): tag vX.Y.Z; assets Kolnoa-Setup-X.Y.Z.exe, Kolnoa-TV-X.Y.Z.apk,
// Kolnoa-Mobile-X.Y.Z.apk and SHA256SUMS.txt ("<sha256> *<file name>" per line).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ROOT, TMP, rmQuiet } from './paths.js';

// KOLNOA_UPDATE_API / KOLNOA_VERSION: for tests (a fake release feed, a pretend older build).
const API = process.env.KOLNOA_UPDATE_API || 'https://api.github.com/repos/HenHat583/kolnoa/releases/latest';
export const VERSION = process.env.KOLNOA_VERSION || JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
// Only the installed (NSIS) Windows app can replace itself; the portable exe and `npm run dev` just link to the release page.
const canInstall = () => process.env.KOLNOA_INSTALLER === '1';

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
export const parseVersion = (s) => (/(\d+)\.(\d+)\.(\d+)/.exec(String(s)) || []).slice(1).map(Number);
export const isNewer = (a, b) => {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  if (x.length < 3 || y.length < 3) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};
export const parseSums = (text) => Object.fromEntries(String(text).split(/\r?\n/).map((l) => /^([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(l)).filter(Boolean).map((m) => [m[2], m[1].toLowerCase()]));

let st = { status: 'idle' }; // idle | checking | uptodate | available | downloading | ready | error
let next = null; // server-side only: what "available" refers to (the UI never gets to pick a URL)

export const state = () => ({ current: VERSION, canInstall: canInstall(), ...st });

async function fromWebsite() {
  const web = 'https://github.com/HenHat583/kolnoa/releases';
  const r = await fetch(`${web}/latest`, { method: 'HEAD', headers: { 'User-Agent': 'Kolnoa' }, signal: AbortSignal.timeout(15000) });
  const tag = new URL(r.url).pathname.split('/').pop();
  const v = parseVersion(tag).join('.');
  const asset = (name) => ({ name, browser_download_url: `${web}/download/${tag}/${name}` });
  return { tag_name: tag, body: '', html_url: r.url, assets: [asset(`Kolnoa-Setup-${v}.exe`), asset('SHA256SUMS.txt')] };
}

export async function check() {
  if (['checking', 'downloading', 'ready'].includes(st.status)) return state();
  st = { status: 'checking' };
  try {
    const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Kolnoa' }, signal: AbortSignal.timeout(15000) });
    // The API allows 60 calls an hour per IP. When that runs out, the website still answers: /releases/latest
    // redirects to /tag/vX.Y.Z, and the assets have fixed URLs.
    const rel = r.ok ? await r.json() : (r.status === 403 || r.status === 429) && !process.env.KOLNOA_UPDATE_API ? await fromWebsite() : null;
    if (!rel) throw new Error(`The update server answered ${r.status}`);
    const latest = parseVersion(rel.tag_name).join('.');
    if (!isNewer(latest, VERSION)) { next = null; st = { status: 'uptodate', checkedAt: Date.now() }; return state(); }
    const find = (name) => rel.assets?.find((a) => a.name === name);
    const setup = find(`Kolnoa-Setup-${latest}.exe`), sums = find('SHA256SUMS.txt');
    next = setup && sums ? { setup, sums } : null; // a release without installer + checksums can only be opened in the browser
    st = { status: 'available', latest, notes: String(rel.body || '').slice(0, 4000), page: rel.html_url, size: setup?.size, checkedAt: Date.now() };
  } catch (e) {
    next = null; st = { status: 'error', error: `Couldn't check for updates: ${e.message}` };
  }
  return state();
}

export function download() {
  if (st.status !== 'available' || !next) throw bad('There is no update to download');
  const { setup, sums } = next, dir = path.join(TMP, 'update'), file = path.join(dir, setup.name);
  const base = { latest: st.latest, notes: st.notes, page: st.page, size: setup.size };
  st = { ...base, status: 'downloading', done: 0 };
  (async () => {
    try {
      rmQuiet(dir); fs.mkdirSync(dir, { recursive: true });
      const want = parseSums(await (await fetch(sums.browser_download_url, { signal: AbortSignal.timeout(15000) })).text())[setup.name];
      if (!want) throw new Error('The release has no checksum for the installer');
      const r = await fetch(setup.browser_download_url, { headers: { 'User-Agent': 'Kolnoa' } });
      if (!r.ok) throw new Error(`Download failed (${r.status})`);
      const hash = crypto.createHash('sha256');
      await pipeline(Readable.fromWeb(r.body), new Transform({ transform(chunk, _, cb) { hash.update(chunk); st.done += chunk.length; cb(null, chunk); } }), fs.createWriteStream(file));
      if (hash.digest('hex') !== want) throw new Error('The download is corrupt (checksum mismatch). Try again.');
      st = { ...base, status: 'ready', file };
    } catch (e) {
      rmQuiet(dir); st = { ...base, status: 'error', error: e.message };
    }
  })();
  return state();
}

// Runs the verified installer silently (per-user, no prompt); it closes this app, installs over it and relaunches it.
export function install() {
  if (st.status !== 'ready' || !canInstall()) throw bad('The update is not ready to install');
  const child = spawn(st.file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true });
  const quit = setTimeout(() => (globalThis.KOLNOA_QUIT || (() => process.exit(0)))(), 500);
  // The installer didn't start (antivirus removed it, …): stay running and say so.
  child.once('error', (e) => { clearTimeout(quit); st = { ...st, status: 'error', error: `Couldn't start the installer: ${e.message}` }; });
  child.unref();
}

// Quietly looks for an update a few seconds after start (the app offers it in a pop-up) and then every 6 hours, while the setting is on.
export function autoCheck(enabled) {
  const run = () => { if (enabled() && !['downloading', 'ready'].includes(st.status)) check(); };
  setTimeout(run, 3_000).unref();
  setInterval(run, 6 * 3600e3).unref();
}
