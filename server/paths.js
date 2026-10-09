// Where the engine keeps data and which binaries it uses. Set by the desktop / Android shells through env vars.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const DATA = path.resolve(process.env.KOLNOA_DATA || path.join(ROOT, 'data'));
export const DIST = process.env.KOLNOA_DIST || path.join(ROOT, 'dist');
export const RECORDINGS = path.resolve(process.env.KOLNOA_RECORDINGS || path.join(DATA, 'recordings'));
export const FFMPEG = process.env.KOLNOA_FFMPEG || 'ffmpeg';
export const FFPROBE = process.env.KOLNOA_FFPROBE || 'ffprobe';
export const PLATFORM = process.env.KOLNOA_PLATFORM || 'desktop'; // desktop | android

// Android has no ffmpeg: playback is native (Media3) there, so transcoding endpoints are simply unavailable.
let ff;
export const hasFfmpeg = () => (ff ??= PLATFORM !== 'android' && spawnSync(FFMPEG, ['-version'], { windowsHide: true }).status === 0);
