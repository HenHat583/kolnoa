// Subtitle sync on real files: every Hebrew file the public Wizdom addon has for Fargo S01E01 (HDTV, BluRay and WEB-DL
// releases) against every English file OpenSubtitles has for it, standing in for the video's own track. HDTV copies cut
// the ad breaks at other frames than the BluRay, so the shift changes partway: the test checks the sync follows it, never
// syncs a file to another episode, and, reading the English in windows ahead of the playhead as the player does, has
// the right shift in place before each stretch is watched.
//   node test/subsync-real.mjs [--fetch]   (needs the internet the first time; the files are kept in test/.cache/fargo)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, assert } from './lib.mjs';
import { subtitles } from '../server/media.js';
import { align, alignPiecewise, retime } from '../server/subsync.js';

const DIR = path.join(ROOT, 'test', '.cache', 'fargo');
const WIZDOM = 'https://4b139a4b7f94-wizdom-stremio-v2.baby-beamup.club', OPENSUBS = 'https://opensubtitles-v3.strem.io';
fs.mkdirSync(DIR, { recursive: true });

async function files(name, addon, id, lang, max = 30) {
  const file = path.join(DIR, `${name}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file));
  const list = (await (await fetch(`${addon}/subtitles/series/${id}.json`)).json()).subtitles.filter((x) => x.lang === lang).slice(0, max);
  const out = [];
  for (const s of list) { try { out.push({ id: String(s.id), cues: await subtitles(s.url, s.lang) }); } catch (e) { console.log(`  skipped ${s.id}: ${e.message}`); } }
  fs.writeFileSync(file, JSON.stringify(out));
  return out;
}

const he = await files('he-1x01', WIZDOM, 'tt2802850:1:1', 'heb');
const en = await files('en-1x01', OPENSUBS, 'tt2802850:1:1', 'eng');
const en2 = await files('en-1x02', OPENSUBS, 'tt2802850:1:2', 'eng', 6);
console.log(`Fargo 1x01: ${he.length} Hebrew files, ${en.length} English; 1x02: ${en2.length} English`);
if (process.argv.includes('--fetch')) process.exit(0); // only the files (the desktop suite's Fargo test plays them)
assert(he.length >= 5 && en.length >= 5 && en2.length >= 3, 'not enough files from the addons');

const onTime = (ref, cues) => { const r = ref.map((c) => c.start).sort((a, b) => a - b); return cues.filter((c) => r.some((x) => Math.abs(x - c.start) <= 0.5)).length / cues.length; };
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? '✓' : '✗'} ${what}`); if (!ok) failures++; };

// 1. Whole files: what the viewer would get, old single shift vs piecewise (a result is used only when confident).
let pairs = 0, confident = 0, worse = 0, sumOld = 0, sumNew = 0, slowest = 0;
for (const e of en) for (const h of he) {
  pairs++;
  const t0 = performance.now(), p = alignPiecewise(e.cues, h.cues);
  slowest = Math.max(slowest, performance.now() - t0);
  const a = align(e.cues, h.cues);
  const raw = onTime(e.cues, h.cues);
  const before = a.confident ? onTime(e.cues, retime(h.cues, a)) : raw, after = p.confident ? onTime(e.cues, retime(h.cues, p)) : raw;
  confident += p.confident; sumOld += before; sumNew += after; if (after < before - 0.02) worse++;
}
check(confident === pairs, `${confident}/${pairs} pairs synced`);
check(sumNew / pairs >= 0.7, `lines on time: ${(sumOld / pairs * 100).toFixed(1)}% with one shift → ${(sumNew / pairs * 100).toFixed(1)}% piecewise`);
check(worse === 0, `${worse} pairs worse than with one shift`);
check(slowest < 1500, `slowest whole episode: ${slowest.toFixed(0)} ms`);

// 2. Another episode's English: never synced.
let wrong = 0, tries = 0;
for (const e of en2) for (const h of he) { tries++; if (alignPiecewise(e.cues, h.cues).confident) wrong++; }
check(wrong === 0, `episode 2 English vs episode 1 Hebrew: ${wrong}/${tries} synced (must be 0)`);

// 3. Rolling, as the player reads: 150 s windows from where watching starts, AHEAD windows (5 minutes) ahead of the playhead.
const WIN = 150, AHEAD = +(process.env.AHEAD || 2);
let windows = 0, good = 0, bad = 0;
for (const e of en.slice(0, 6)) for (const h of he.slice(0, 6)) for (const from of [0, 1500]) {
  const truth = retime(h.cues, alignPiecewise(e.cues, h.cues));
  for (let a = from; a < 4000; a += WIN) {
    const p = alignPiecewise(e.cues.filter((c) => c.start >= from && c.start < a + WIN), h.cues);
    const got = retime(h.cues, p);
    const ids = truth.map((_, i) => i).filter((i) => truth[i].start >= a - AHEAD * WIN && truth[i].start < a - (AHEAD - 1) * WIN); // being watched now, AHEAD windows behind what has been read
    if (!ids.length || !p.confident) continue;
    windows++;
    const share = ids.filter((i) => Math.abs(got[i].start - truth[i].start) <= 0.5).length / ids.length;
    if (share >= 0.9) good++; else bad++;
  }
}
check(good / windows >= 0.95, `rolling: ${good}/${windows} stretches had the right shift before they were watched (${bad} not)`);

console.log(failures ? `subsync-real: ${failures} failed` : 'subsync-real: all passed');
process.exit(failures ? 1 : 0);
