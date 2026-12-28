// Every end-to-end suite at once, one lane per app, each lane its suites one after another:
//   desktop (packaged Electron app) fake → real · desktop web (Chrome) · Android TV fake → real · Android phone fake → real.
// Each suite gets its own fake provider port (FAKE_PORT) and engine folder, the emulators their own adb ports (5880 / 5882),
// so nothing is shared. Output: test/.out/all/<suite>.log and one summary line per suite.
//   node test/all.mjs [--only=tv,phone,electron,web] [--real] (adds the --real runs after each app's own) [--build] (Android APKs first)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, OUT, arg, args } from './lib.mjs';

const dir = path.join(OUT, 'all');
fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, KOLNOA_SCREEN: process.env.KOLNOA_SCREEN || 'LC24RG50', ADB_LOCAL_TRANSPORT_MAX_PORT: '5885', KOLNOA_ALL: '1' }; // Windows reserves 5458-5857 here
// The emulators' stale crash-report prompts block boot: cleared here, once, before both start (see android.mjs emulator()).
fs.rmSync(path.join(os.tmpdir(), 'AndroidEmulator'), { recursive: true, force: true });
const real = args.has('--real');
const build = args.has('--build') ? ['--build'] : [];
let port = 9131;
const suite = (name, script, ...a) => ({ name, script, a, FAKE_PORT: String(port++) });
const LANES = {
  electron: [suite('electron', 'desktop.mjs', '--electron'), real && suite('electron-real', 'desktop.mjs', '--electron', '--real')],
  web: [suite('web', 'desktop.mjs')],
  tv: [suite('tv', 'android.mjs', '--tv', '--port=5880', ...build, ...(real ? ['--keep'] : [])), real && suite('tv-real', 'android.mjs', '--tv', '--port=5880', '--real')],
  phone: [suite('phone', 'android.mjs', '--phone', '--port=5882', ...build, ...(real ? ['--keep'] : [])), real && suite('phone-real', 'android.mjs', '--phone', '--port=5882', '--real')],
};
const only = arg('only')?.split(',');
const run = (s) => new Promise((res) => {
  const t0 = Date.now(), log = fs.createWriteStream(path.join(dir, s.name + '.log'));
  const c = spawn(process.execPath, [path.join(ROOT, 'test', s.script), ...s.a], { cwd: ROOT, env: { ...env, FAKE_PORT: s.FAKE_PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
  let last = '';
  c.stdout.on('data', (d) => { log.write(d); last = (last + d).split('\n').filter(Boolean).at(-1) || last; });
  c.stderr.on('data', (d) => log.write(d));
  c.on('close', (code) => { log.end(); const s2 = { ...s, code, secs: Math.round((Date.now() - t0) / 1000), last }; console.log(`${code ? '✗' : '✓'} ${s.name} ${s2.secs} s — ${last.trim()}`); res(s2); });
});
const t0 = Date.now();
const done = (await Promise.all(Object.entries(LANES).filter(([k]) => !only || only.includes(k)).map(async ([, l]) => {
  const out = [];
  for (const s of l.filter(Boolean)) out.push(await run(s));
  return out;
}))).flat();
const total = Math.round((Date.now() - t0) / 1000);
fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({ total, suites: done.map(({ name, code, secs, last }) => ({ name, code, secs, last })) }, null, 2));
console.log(`all: ${done.filter((s) => !s.code).length}/${done.length} suites passed in ${total} s (sum of suites ${done.reduce((a, s) => a + s.secs, 0)} s)`);
process.exit(done.some((s) => s.code) ? 1 : 0);
