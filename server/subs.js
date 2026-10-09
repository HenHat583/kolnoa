// Subtitle decoding + parsing (SRT / WebVTT / ASS) into [{start, end, text}] cues, seconds.
import { gunzipSync } from 'node:zlib';
import CODEPAGES from './codepages.js';

// Legacy single-byte codepages per ISO 639-2 language, used when the file isn't valid UTF-8.
const LEGACY = {
  heb: 'windows-1255', ara: 'windows-1256', per: 'windows-1256', fas: 'windows-1256',
  rus: 'windows-1251', ukr: 'windows-1251', bul: 'windows-1251', srp: 'windows-1251',
  pol: 'windows-1250', cze: 'windows-1250', ces: 'windows-1250', hun: 'windows-1250', rum: 'windows-1250', ron: 'windows-1250', hrv: 'windows-1250', slv: 'windows-1250',
  gre: 'windows-1253', ell: 'windows-1253', tur: 'windows-1254', vie: 'windows-1258', tha: 'windows-874',
};

export function decode(buf, lang = '') {
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16le').decode(Buffer.from(buf.subarray(0, buf.length & ~1)).swap16());
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch {}
  const hi = CODEPAGES[LEGACY[lang.toLowerCase().slice(0, 3)] || 'windows-1252'];
  let s = '';
  for (const b of buf) s += b < 0x80 ? String.fromCharCode(b) : hi[b - 0x80];
  return s;
}

const ts = (s) => {
  const m = s.trim().replace(',', '.').match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/);
  return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] : NaN;
};

const clean = (t) => t
  .replace(/\{\\[^}]*\}/g, '')        // ASS override tags
  .replace(/\\N/gi, '\n')
  .replace(/<(?!\/?(i|b|u)>)[^>]+>/g, '') // keep only <i>/<b>/<u>
  .trim();

export function parse(text) {
  text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (/^\s*\[Script Info\]/i.test(text) || /^Dialogue:/m.test(text)) return parseAss(text);
  const cues = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const start = ts(a), end = ts(b.trim().split(/\s+/)[0]);
    const body = clean(lines.slice(i + 1).join('\n'));
    if (!isNaN(start) && !isNaN(end) && body) cues.push({ start, end, text: body });
  }
  return cues.sort((x, y) => x.start - y.start);
}

function parseAss(text) {
  let fields = ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
  const cues = [];
  for (const line of text.split('\n')) {
    if (/^Format:/i.test(line) && fields.length && cues.length === 0) {
      const f = line.slice(7).split(',').map((s) => s.trim());
      if (f.includes('Text')) fields = f;
    } else if (/^Dialogue:/i.test(line)) {
      const parts = line.slice(9).split(',');
      const rec = {};
      fields.forEach((f, i) => { rec[f] = i === fields.length - 1 ? parts.slice(i).join(',') : parts[i]; });
      const body = clean(rec.Text || '');
      if (body) cues.push({ start: ts(rec.Start), end: ts(rec.End), text: body });
    }
  }
  return cues.sort((x, y) => x.start - y.start);
}

// OpenSubtitles hash: filesize + sum of 64-bit LE words of first and last 64 KiB.
export function osHash(size, head, tail) {
  let h = BigInt(size);
  for (const b of [head, tail]) for (let i = 0; i + 8 <= b.length; i += 8) h += b.readBigUInt64LE(i);
  return (h & 0xffffffffffffffffn).toString(16).padStart(16, '0');
}

// Cues → SubRip, for native players that load subtitle files themselves (Android's ExoPlayer).
const srtTime = (t) => {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
export const toSrt = (cues) => cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
