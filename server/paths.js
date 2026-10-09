// Where the engine keeps data and which binaries it uses. Set by the desktop / Android shells through env vars.
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

export const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const DATA = path.resolve(process.env.KOLNOA_DATA || path.join(ROOT, 'data'));
export const DIST = process.env.KOLNOA_DIST || path.join(ROOT, 'dist');
export const RECORDINGS = path.resolve(process.env.KOLNOA_RECORDINGS || path.join(DATA, 'recordings'));
// Scratch space (live HLS sessions, time-shift buffers), one per data folder so two running engines never clean up each other's files.
export const TMP = path.join(process.env.KOLNOA_TMP || os.tmpdir(), 'kolnoa-' + crypto.createHash('sha1').update(DATA.toLowerCase()).digest('hex').slice(0, 8));
// Windows refuses to delete files another process still has open (ffmpeg finishing a segment): never let that crash the engine.
export const rmQuiet = (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch {} };
export const FFMPEG = process.env.KOLNOA_FFMPEG || 'ffmpeg';
export const FFPROBE = process.env.KOLNOA_FFPROBE || 'ffprobe';
export const PLATFORM = process.env.KOLNOA_PLATFORM || 'desktop'; // desktop | android

// Android has no ffmpeg: playback is native (Media3) there, so transcoding endpoints are simply unavailable.
let ff;
export const hasFfmpeg = () => (ff ??= PLATFORM !== 'android' && spawnSync(FFMPEG, ['-version'], { windowsHide: true }).status === 0);
