// The text of a video's own subtitle track, read over HTTP range requests without downloading the video (1.4.8): the
// source of the Hebrew auto-translation when no addon has an English file. Matroska keeps an index (Cues) that names, for
// each subtitle line, its time and where its block is (mkvmerge writes one per subtitle frame, with the position inside
// the cluster): the header, the index and then ~1 KB per line are all that is fetched. MP4 text tracks (tx3g, mov_text)
// come from the sample tables in the movie header. Returns null when the file can't be read that way (no index entries
// for the track: the desktop engine falls back to ffmpeg, Android says so).
import zlib from 'node:zlib';

const ID = { EBML: 0x1a45dfa3, Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac, Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1, Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86, Language: 0x22b59c,
  LanguageBCP47: 0x22b59d, Name: 0x536e, FlagForced: 0x55aa, FlagDefault: 0x88, ContentEncodings: 0x6d80, ContentCompAlgo: 0x4254,
  ContentCompSettings: 0x4255, Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7, CueTrack: 0xf7,
  CueClusterPosition: 0xf1, CueRelativePosition: 0xf0, CueDuration: 0xb2, Cluster: 0x1f43b675, SimpleBlock: 0xa3, BlockGroup: 0xa0,
  Block: 0xa1, BlockDuration: 0x9b };
// Lines read at once: debrid hosts reset connections when many open together (Real-Debrid at 8).
export const CONNECTIONS = 3;
const TEXT = /^S_TEXT\/(UTF8|ASCII|ASS|SSA|WEBVTT)$/;
const CONTAINERS = new Set([ID.SeekHead, ID.Seek, ID.Info, ID.Tracks, ID.TrackEntry, ID.ContentEncodings, 0x6240, 0x5034, ID.Cues, ID.CuePoint, ID.CueTrackPositions, ID.BlockGroup]);

const ms = (x) => Math.round(x * 1000) / 1000;

// ---- EBML
function vint(b, i, keepMarker) {
  const first = b[i];
  if (first === undefined) return null;
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || i + len > b.length) return null;
  let v = keepMarker ? first : first & (0xff >> len), unknown = (first & (0xff >> len)) === (0xff >> len);
  for (let k = 1; k < len; k++) { v = v * 256 + b[i + k]; if (b[i + k] !== 0xff) unknown = false; }
  return { v, len, unknown: !keepMarker && unknown };
}
/** The element at b[i]: { id, start (data), end (data), size, unknown } or null if the buffer stops inside its header. */
function el(b, i) {
  const id = vint(b, i, true); if (!id) return null;
  const sz = vint(b, i + id.len); if (!sz) return null;
  const start = i + id.len + sz.len;
  return { id: id.v, start, size: sz.v, end: sz.unknown ? Infinity : start + sz.v, unknown: sz.unknown };
}
const uint = (b, s, e) => { let v = 0; for (let k = s; k < e; k++) v = v * 256 + b[k]; return v; };
/** Children of b[s..e) as a list (containers in CONTAINERS are not descended). */
function children(b, s, e) {
  const out = [];
  for (let i = s; i < e;) { const x = el(b, i); if (!x || x.end > e) break; out.push(x); i = x.end; }
  return out;
}

// ---- HTTP ranges
export function rangeReader(url, headers = {}) {
  let final = url, size = 0, requests = 0;
  const read = async (from, to, tries = 4) => { // inclusive
    requests++;
    if (size) to = Math.min(to, size - 1); // (a range past the end: some hosts cut the answer short)
    if (process.env.MKVSUBS_DEBUG) console.log('range', from, to - from + 1);
    try { return await once(from, to); } catch (e) {
      // (debrid hosts now and then cut a response short: asked again)
      if (--tries <= 0 || /video \d|range requests/.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, 3000 * (5 - tries)));
      return read(from, to, tries);
    }
  };
  const once = async (from, to) => {
    const r = await fetch(final, { headers: { ...headers, Range: `bytes=${from}-${to}` }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    if (r.status !== 206) { await r.body?.cancel().catch(() => {}); throw new Error(r.ok ? 'range requests unsupported' : `video ${r.status}`); }
    if (r.url && r.url !== final) final = r.url; // (Torrentio redirects to the debrid host: asked there directly next time)
    size ||= +(r.headers.get('content-range') || '').split('/')[1] || 0;
    return Buffer.from(await r.arrayBuffer());
  };
  return { read, get size() { return size; }, get requests() { return requests; } };
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { for (let i; (i = next++) < items.length;) out[i] = await fn(items[i], i); }));
  return out;
}

// ---- text
/** A subtitle line's text: SSA/ASS override tags and drawings gone, \N as a line break; null for nothing to say. */
export function lineText(codec, data) {
  let t = data.toString('utf8');
  if (/ASS|SSA/.test(codec)) {
    // ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text
    let k = 0; for (let n = 0; n < 8 && k >= 0; n++) k = t.indexOf(',', k + (n ? 1 : 0));
    if (k < 0) return null;
    // Song lyrics in romaji / kana sit beside their English line: only the English is translated.
    if (/romaji|kanji|kana\b|\bjp\b|japanese/i.test(t.split(',')[2] || '')) return null;
    t = t.slice(k + 1);
    if (/\{[^}]*\\p[1-9]/.test(t)) return null; // a vector drawing (typesetting shapes), not words
    t = t.replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ');
  } else t = t.replace(/\{\\[^}]*\}/g, '');
  t = t.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  return t && !romaji(t) ? t : null;
}
// An opening / ending / insert song's line (by its ASS style): Gemini cuts its answer short on song lyrics (recitation),
// so these go to the free translator.
const SONG = /\b(op|ed|song|songs|lyrics?|insert|karaoke|opening|ending|kfx|ktv)\b|^(op|ed)\d*[ _-]/i;
export const song = (codec, data) => /ASS|SSA/.test(codec) && SONG.test(data.toString('utf8').split(',')[2] || '');
const lyric = (codec, data) => {
  const t = data.toString('utf8'), style = /ASS|SSA/.test(codec) ? t.split(',')[2] || '' : '';
  return /romaji|kanji|kana\b|\bjp\b|japanese/i.test(style) || romaji((/ASS|SSA/.test(codec) ? t.split(',').slice(8).join(',') : t).replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, ' ').trim());
};
// Anime song lyrics in romaji ("kimi ni todoku made") beside their English line: nothing to translate.
const SYL = /^(?:(?:[kgsztdnhbpmrwfjv]?y?|ch|sh|ts)[aeiou]|n|([kstpgdbc])(?=\1))+$/;
export function romaji(t) {
  const w = t.toLowerCase().replace(/[^a-z' \n]/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean);
  return w.length >= 2 && t === t.toLowerCase() && w.filter((x) => SYL.test(x)).length >= 0.85 * w.length;
}

// ---- Matroska
async function mkvTracks(rd) {
  let head = await rd.read(0, 262143);
  const ebml = el(head, 0);
  if (!ebml || ebml.id !== ID.EBML) return null;
  const seg = el(head, ebml.end);
  if (!seg || seg.id !== ID.Segment) return null;
  const base = seg.start;
  // Level-1 elements: SeekHead says where Tracks and Cues are; Tracks normally sits in the first few KB.
  const at = {};
  for (let i = base; i < head.length;) {
    const x = el(head, i); if (!x) break;
    if (x.id === ID.Cluster) break;
    if (x.id === ID.SeekHead && x.end <= head.length) for (const s of children(head, x.start, x.end)) if (s.id === ID.Seek) {
      let sid = 0, pos = 0;
      for (const c of children(head, s.start, s.end)) { if (c.id === ID.SeekID) sid = uint(head, c.start, c.end); if (c.id === ID.SeekPosition) pos = uint(head, c.start, c.end); }
      if (sid === ID.Cues && !at.cues) at.cues = base + pos;
      if (sid === ID.Tracks && !at.tracks) at.tracks = base + pos;
      if (sid === ID.Info && !at.info) at.info = base + pos;
    }
    if (x.id === ID.Tracks) at.tracks = i;
    if (x.id === ID.Info) at.info = i;
    if (x.id === ID.Cues && !at.cues) at.cues = i;
    i = x.end;
  }
  const whole = async (pos) => { // an element read whole (from the first range when it is there)
    let b = pos + 12 <= head.length ? head.subarray(pos) : await rd.read(pos, pos + 65535);
    const x = el(b, 0);
    if (!x || x.unknown) return null;
    if (x.end > b.length) b = await rd.read(pos, pos + x.end - 1);
    return { b, x: el(b, 0) };
  };
  let scale = 1e6;
  if (at.info) { const r = await whole(at.info); for (const c of r ? children(r.b, r.x.start, r.x.end) : []) if (c.id === ID.TimecodeScale) scale = uint(r.b, c.start, c.end); }
  if (!at.tracks) return null;
  const tr = await whole(at.tracks);
  if (!tr) return null;
  const tracks = [];
  for (const e of children(tr.b, tr.x.start, tr.x.end)) if (e.id === ID.TrackEntry) {
    const t = { lang: 'eng', name: '', forced: false, isDefault: true, comp: null };
    for (const c of children(tr.b, e.start, e.end)) {
      const s = () => tr.b.toString('utf8', c.start, c.end).replace(/\0+$/, '');
      if (c.id === ID.TrackNumber) t.number = uint(tr.b, c.start, c.end);
      else if (c.id === ID.TrackType) t.type = uint(tr.b, c.start, c.end);
      else if (c.id === ID.CodecID) t.codec = s();
      else if (c.id === ID.Language) t.lang = s();
      else if (c.id === ID.LanguageBCP47) t.bcp47 = s();
      else if (c.id === ID.Name) t.name = s();
      else if (c.id === ID.FlagForced) t.forced = !!uint(tr.b, c.start, c.end);
      else if (c.id === ID.FlagDefault) t.isDefault = !!uint(tr.b, c.start, c.end);
      else if (c.id === ID.ContentEncodings) {
        // ContentEncoding > ContentCompression > ContentCompAlgo (0 zlib, 3 header stripping) / ContentCompSettings
        const walk = (s0, e0) => { for (const g of children(tr.b, s0, e0)) {
          if (g.id === ID.ContentCompAlgo) (t.comp ??= {}).algo = uint(tr.b, g.start, g.end);
          else if (g.id === ID.ContentCompSettings) (t.comp ??= { algo: 0 }).settings = Buffer.from(tr.b.subarray(g.start, g.end));
          else if (g.id === 0x6240 || g.id === 0x5034) walk(g.start, g.end);
        } };
        walk(c.start, c.end);
      }
    }
    tracks.push(t);
  }
  return { tracks, base, cues: at.cues, scale, whole };
}

const LANG = { en: 'eng', eng: 'eng' };
/** The English text track to translate: not forced, not a signs-only track; the one named like full dialogue first. */
export function pickTrack(tracks, number) {
  const text = tracks.filter((t) => t.type === 0x11 && TEXT.test(t.codec || ''));
  if (number) return text.find((t) => t.number === +number) || null;
  const en = text.filter((t) => LANG[(t.bcp47 || t.lang || '').toLowerCase().split('-')[0]] === 'eng' && !t.forced && !/\bsigns?\b(?!.*dialog)|forced|songs? only/i.test(t.name));
  return en.sort((a, b) => (/full|dialog/i.test(b.name) - /full|dialog/i.test(a.name)) || (b.isDefault - a.isDefault))[0] || null;
}

async function mkvOpen(rd, track, info) {
  if (!info.cues) return null;
  const c = await info.whole(info.cues);
  if (!c || c.x.id !== ID.Cues) return null;
  const pts = [];
  for (const p of children(c.b, c.x.start, c.x.end)) if (p.id === ID.CuePoint) {
    let time = 0; const pos = [];
    for (const q of children(c.b, p.start, p.end)) {
      if (q.id === ID.CueTime) time = uint(c.b, q.start, q.end);
      else if (q.id === ID.CueTrackPositions) {
        const x = {};
        for (const r of children(c.b, q.start, q.end)) {
          const v = uint(c.b, r.start, r.end);
          if (r.id === ID.CueTrack) x.track = v; else if (r.id === ID.CueClusterPosition) x.cluster = v; else if (r.id === ID.CueRelativePosition) x.rel = v; else if (r.id === ID.CueDuration) x.dur = v;
        }
        if (x.track === track.number && x.rel != null) pos.push(x);
      }
    }
    for (const x of pos) pts.push({ ...x, time: ms(time * info.scale / 1e9) });
  }
  if (!pts.length) return null; // the index has no line-level entries for this track
  pts.sort((a, b) => a.time - b.time);
  const sec = info.scale / 1e9;
  // A line's block from a buffer read at [b0]: it sits rel bytes into the cluster's data, after the cluster's own header
  // (5-12 bytes: ID + size).
  const parse = (b, b0, p) => {
    for (let h = 5; h <= 12; h++) {
      const x = el(b, info.base + p.cluster + h + p.rel - b0);
      if (!x || (x.id !== ID.SimpleBlock && x.id !== ID.BlockGroup)) continue;
      let blk = x, dur = p.dur;
      if (x.id === ID.BlockGroup) {
        let inner = null;
        for (const g of children(b, x.start, Math.min(x.end, b.length))) { if (g.id === ID.Block) inner = g; if (g.id === ID.BlockDuration) dur = uint(b, g.start, g.end); }
        if (!inner) continue;
        blk = inner;
      }
      const tn = vint(b, blk.start);
      if (!tn || tn.v !== track.number || blk.end > b.length) continue;
      let data = b.subarray(blk.start + tn.len + 3, blk.end);
      if (track.comp?.algo === 3) data = Buffer.concat([track.comp.settings || Buffer.alloc(0), data]);
      else if (track.comp && track.comp.algo === 0) data = zlib.inflateSync(data);
      const text = lineText(track.codec, data);
      // (a song's romaji line: nothing to translate, but the English line at the same moment is a lyric)
      if (!text) return lyric(track.codec, data) ? { start: p.time, lyric: true } : null;
      return { start: p.time, end: ms(p.time + (dur ? dur * sec : 3)), text, ...(song(track.codec, data) && { song: true }) };
    }
    return null;
  };
  /** Lines idx (indexes into times) → cues (null: nothing to say); lines in one cluster near each other: one request. */
  const lines = async (idx, n = CONNECTIONS) => {
    const groups = [];
    for (const i of [...idx].sort((a, b) => pts[a].cluster - pts[b].cluster || pts[a].rel - pts[b].rel)) {
      const g = groups.at(-1), p = pts[i];
      if (g && pts[g[0]].cluster === p.cluster && p.rel - pts[g[0]].rel < 262144) g.push(i); else groups.push([i]);
    }
    const out = new Map();
    await pool(groups, n, async (g) => {
      const a = pts[g[0]], z = pts[g.at(-1)], b0 = info.base + a.cluster + a.rel + 5;
      const b = await rd.read(b0, info.base + z.cluster + z.rel + 12 + 4095);
      for (const i of g) out.set(i, parse(b, b0, pts[i]));
    });
    return idx.map((i) => out.get(i) ?? null);
  };
  return { times: pts.map((p) => p.time), durs: pts.map((p) => (p.dur ? ms(p.dur * sec) : 0)), lines };
}

// Karaoke and layered typesetting repeat a line at the same moment: once is enough to translate.
export const dedupe = (cues) => {
  const seen = new Set();
  return cues.filter(Boolean).sort((a, b) => a.start - b.start).filter((c) => { const k = `${Math.round(c.start * 10)}|${c.text}`; return !seen.has(k) && seen.add(k); });
};

// ---- MP4 (tx3g / mov_text): the sample tables in moov give each line's offset, size and time.
async function mp4Open(rd, number) {
  const head = await rd.read(0, 65535);
  let moov = null;
  for (let i = 0; i + 8 <= head.length;) {
    let size = head.readUInt32BE(i); const type = head.toString('latin1', i + 4, i + 8);
    if (size === 1) size = Number(head.readBigUInt64BE(i + 8));
    if (size < 8 || !/^[\w ]{4}$/.test(type)) return null;
    if (type === 'moov') { moov = size <= head.length - i ? head.subarray(i, i + size) : await rd.read(i, i + size - 1); break; }
    if (i + size + 8 > head.length) { // (moov after mdat: its header read where mdat ends)
      const n = await rd.read(i + size, i + size + 15);
      if (n.length < 8 || n.toString('latin1', 4, 8) !== 'moov') return null;
      moov = await rd.read(i + size, i + size + n.readUInt32BE(0) - 1);
      break;
    }
    i += size;
  }
  if (!moov) return null;
  const boxes = (b, s, e) => { const out = []; for (let i = s; i + 8 <= e;) { const z = b.readUInt32BE(i); if (z < 8 || i + z > e) break; out.push({ type: b.toString('latin1', i + 4, i + 8), s: i + 8, e: i + z }); i += z; } return out; };
  const find = (s, e, path) => { let cur = [{ s, e }]; for (const p of path) { cur = cur.flatMap((c) => boxes(moov, c.s, c.e)).filter((x) => x.type === p); if (!cur.length) return []; } return cur; };
  let tn = 0;
  for (const trak of find(8, moov.length, ['trak'])) {
    tn++;
    const hdlr = find(trak.s, trak.e, ['mdia', 'hdlr'])[0];
    const kind = hdlr && moov.toString('latin1', hdlr.s + 8, hdlr.s + 12);
    if (kind !== 'sbtl' && kind !== 'text') continue;
    if (number && +number !== tn) continue;
    const mdhd = find(trak.s, trak.e, ['mdia', 'mdhd'])[0];
    const v1 = moov[mdhd.s] === 1, scale = moov.readUInt32BE(mdhd.s + (v1 ? 20 : 12));
    const lc = moov.readUInt16BE(mdhd.s + (v1 ? 32 : 20)), lang = String.fromCharCode(((lc >> 10) & 31) + 96, ((lc >> 5) & 31) + 96, (lc & 31) + 96);
    if (!number && lang !== 'eng' && lang !== 'und') continue;
    const stbl = (t) => find(trak.s, trak.e, ['mdia', 'minf', 'stbl', t])[0];
    const stsz = stbl('stsz'), stts = stbl('stts'), stsc = stbl('stsc'), stco = stbl('stco'), co64 = stbl('co64');
    if (!stsz || !stts || !stsc || !(stco || co64)) continue;
    const n = moov.readUInt32BE(stsz.s + 8), fixed = moov.readUInt32BE(stsz.s + 4);
    const sizes = Array.from({ length: n }, (_, k) => fixed || moov.readUInt32BE(stsz.s + 12 + 4 * k));
    const span = []; let t = 0;
    for (let k = 0, m = moov.readUInt32BE(stts.s + 4); k < m; k++) {
      const c = moov.readUInt32BE(stts.s + 8 + 8 * k), d = moov.readUInt32BE(stts.s + 12 + 8 * k);
      for (let j = 0; j < c; j++) { span.push([t / scale, (t + d) / scale]); t += d; }
    }
    const co = stco || co64;
    const chunks = Array.from({ length: moov.readUInt32BE(co.s + 4) }, (_, k) => (stco ? moov.readUInt32BE(co.s + 8 + 4 * k) : Number(moov.readBigUInt64BE(co.s + 8 + 8 * k))));
    const runs = Array.from({ length: moov.readUInt32BE(stsc.s + 4) }, (_, k) => [moov.readUInt32BE(stsc.s + 8 + 12 * k), moov.readUInt32BE(stsc.s + 12 + 12 * k)]);
    const offs = []; let s = 0;
    for (let c = 0; c < chunks.length && s < n; c++) {
      const per = runs.filter((r) => r[0] <= c + 1).at(-1)?.[1] || 1;
      for (let j = 0, o = chunks[c]; j < per && s < n; j++, s++) { offs.push(o); o += sizes[s]; }
    }
    // (an empty sample, 2 bytes, clears the line before)
    const keep = offs.map((o, k) => k).filter((k) => sizes[k] > 2 && span[k]);
    const lines = (idx, conns = CONNECTIONS) => pool(idx, conns, async (i) => {
      const k = keep[i], b = await rd.read(offs[k], offs[k] + sizes[k] - 1);
      const text = lineText('tx3g', b.subarray(2, 2 + b.readUInt16BE(0)));
      return text && { start: ms(span[k][0]), end: ms(span[k][1]), text };
    });
    return { times: keep.map((k) => ms(span[k][0])), durs: keep.map((k) => ms(span[k][1] - span[k][0])), lines, track: { number: tn, codec: 'tx3g', lang, name: '' } };
  }
  return null;
}

/**
 * The video's English text track (or track [number]): { track, times (every line's start, from the index alone),
 * lines(idx[]) → [{start, end, text} | null] }. Null if the file isn't Matroska / MP4 or has no index for its subtitle lines;
 * { track: null } if it has no English text track.
 */
export async function openTrack(url, headers, number) {
  const rd = rangeReader(url, headers);
  const info = await mkvTracks(rd);
  if (!info) { const m = await mp4Open(rd, number); return m && { ...m, rd }; }
  const track = pickTrack(info.tracks, number);
  if (!track) return { track: null, times: [], rd };
  const r = await mkvOpen(rd, track, info);
  return r && { ...r, rd, track: { number: track.number, codec: track.codec, lang: track.lang, name: track.name } };
}

/** Every line of it (tests, tools). */
export async function embeddedText(url, headers, number) {
  const t = await openTrack(url, headers, number);
  if (!t?.track) return t;
  const cues = dedupe(await t.lines(t.times.map((_, i) => i)));
  return { track: t.track, cues, times: t.times, requests: t.rd.requests };
}
export { pool };
