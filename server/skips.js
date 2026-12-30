// Skip marks for what is playing: [{kind: 'intro'|'recap'|'credits', start, end}] (seconds).
// Sources: IntroDB (community marks for series and movies, by IMDb id), AniSkip (anime openings / endings, by MAL id)
// and the file's own MKV chapters ("Intro", "Opening", "Credits"…; port of BobTV's core/Chapters.kt).

const memo = new Map();
const get = async (url, ms = 8000) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'Kolnoa' } });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
};

/** "tt0903747:1:2" → {imdb, season, episode}; "kitsu:123:5" → {kitsu, episode}; "tt0111161" → {imdb}. */
export function parseId(id) {
  const p = String(id || '').split(':');
  if (p[0] === 'kitsu') return { kitsu: p[1], episode: +p[2] || 1 };
  if (/^tt\d+$/.test(p[0])) return { imdb: p[0], season: p[1] != null ? +p[1] : undefined, episode: p[2] != null ? +p[2] : undefined };
  return {};
}

async function introdb({ imdb, season, episode }) {
  if (!imdb) return [];
  const q = new URLSearchParams({ imdb_id: imdb, ...(season != null ? { season, episode } : {}) });
  const d = await get(`https://api.introdb.app/segments?${q}`);
  const out = [];
  for (const [k, kind] of [['recap', 'recap'], ['intro', 'intro'], ['outro', 'credits']]) {
    const s = d?.[k];
    if (s && s.end_sec > s.start_sec) out.push({ kind, start: s.start_sec, end: s.end_sec });
  }
  return out;
}

async function malId({ kitsu, imdb, season }) {
  if (kitsu) {
    const d = await get(`https://kitsu.io/api/edge/anime/${kitsu}/mappings?filter%5BexternalSite%5D=myanimelist/anime`);
    return d?.data?.[0]?.attributes?.externalId;
  }
  // ponytail: an IMDb id maps to the show's first MAL entry only (ani.zip), so later seasons of tt-numbered anime get
  // no AniSkip marks (IntroDB and chapters still apply); a per-season map (Fribb anime-lists) would cover them.
  if (imdb && (season ?? 1) <= 1) return (await get(`https://api.ani.zip/mappings?imdb_id=${imdb}`))?.mappings?.mal_id;
}

async function aniskip(ids) {
  const mal = await malId(ids);
  if (!mal) return [];
  const d = await get(`https://api.aniskip.com/v2/skip-times/${mal}/${ids.episode || 1}?types=op&types=ed&types=recap&types=mixed-op&types=mixed-ed&episodeLength=0`);
  return (d?.results || []).map((r) => ({
    kind: r.skipType.includes('op') ? 'intro' : r.skipType.includes('ed') ? 'credits' : 'recap',
    start: r.interval.startTime, end: r.interval.endTime,
  }));
}

// ---- MKV chapters (EBML)
const INTRO = /^\s*(intro|opening|op|opening credits|opening titles|opening theme|title sequence|main titles?|theme( song)?)\s*\d*\s*$/i;
const CREDITS = /^\s*(credits|end credits|ending|ending credits|ending theme|ed|outro|closing( credits)?)\s*\d*\s*$/i;
const ID = { SEGMENT: 0x18538067, SEEK_HEAD: 0x114D9B74, SEEK: 0x4DBB, SEEK_ID: 0x53AB, SEEK_POS: 0x53AC, CHAPTERS: 0x1043A770, EDITION: 0x45B9, ATOM: 0xB6, T_START: 0x91, T_END: 0x92, HIDDEN: 0x98, DISPLAY: 0x80, STRING: 0x85, CLUSTER: 0x1F43B675 };

const be = (b, at, n) => { let v = 0; for (let i = 0; i < n && at + i < b.length; i++) v = v * 256 + b[at + i]; return v; };
const vlen = (x) => { for (let n = 1; n <= 8; n++) if (x & (0x80 >> (n - 1))) return n; return 0; };
function el(b, at) {
  if (at >= b.length) return null;
  const il = vlen(b[at]);
  if (!il || il > 4 || at + il > b.length) return null;
  const s = at + il;
  if (s >= b.length) return null;
  const sl = vlen(b[s]);
  if (!sl || s + sl > b.length) return null;
  let size = b[s] & ((1 << (8 - sl)) - 1), ones = size === (1 << (8 - sl)) - 1;
  for (let i = 1; i < sl; i++) { if (b[s + i] !== 0xff) ones = false; size = size * 256 + b[s + i]; }
  return { id: be(b, at, il), size: ones ? -1 : size, at: s + sl };
}
function* children(b, from, to) {
  for (let p = from; p < to;) { const e = el(b, p); if (!e || e.size < 0) return; yield e; p = e.at + e.size; }
}

export function chapterSkips(b, from, to, durMs) {
  const ed = [...children(b, from, to)].find((e) => e.id === ID.EDITION);
  if (!ed) return [];
  const list = [];
  for (const a of children(b, ed.at, ed.at + ed.size)) {
    if (a.id !== ID.ATOM) continue;
    let start = -1, end = -1, hidden = false, name = '';
    for (const f of children(b, a.at, a.at + a.size)) {
      if (f.id === ID.T_START) start = be(b, f.at, f.size) / 1e6;
      else if (f.id === ID.T_END) end = be(b, f.at, f.size) / 1e6;
      else if (f.id === ID.HIDDEN) hidden = be(b, f.at, f.size) !== 0;
      else if (f.id === ID.DISPLAY && !name) for (const g of children(b, f.at, f.at + f.size)) if (g.id === ID.STRING) name = b.toString('utf8', g.at, g.at + g.size).trim();
    }
    if (start >= 0 && !hidden) list.push({ start, end, name });
  }
  list.sort((x, y) => x.start - y.start);
  const out = [];
  list.forEach((a, i) => {
    const end = a.end > a.start ? a.end : list[i + 1]?.start ?? durMs;
    const len = end - a.start;
    if (INTRO.test(a.name) && len >= 10e3 && len <= 180e3 && a.start < 15 * 60e3) out.push({ kind: 'intro', start: a.start / 1000, end: end / 1000 });
    else if (CREDITS.test(a.name) && len >= 10e3 && (durMs <= 0 || a.start > durMs / 2)) out.push({ kind: 'credits', start: a.start / 1000, end: end / 1000 });
  });
  return out;
}

async function range(url, headers, from, len) {
  const r = await fetch(url, { headers: { ...headers, Range: `bytes=${from}-${from + len - 1}` }, signal: AbortSignal.timeout(15000) });
  if (r.status !== 206 && !(r.status === 200 && from === 0)) { await r.body?.cancel().catch(() => {}); return null; }
  const chunks = []; let n = 0;
  for await (const c of r.body) { chunks.push(c); n += c.length; if (n >= len) break; }
  await r.body.cancel?.().catch(() => {});
  return Buffer.concat(chunks).subarray(0, len);
}

async function chapters(url, headers, durMs) {
  if (!url || /\.m3u8($|\?)/.test(url)) return [];
  const head = await range(url, headers, 0, 1 << 20);
  if (!head || head.length < 4 || be(head, 0, 4) !== 0x1A45DFA3) return [];
  const h = el(head, 0), seg = h && el(head, h.at + h.size);
  if (!seg || seg.id !== ID.SEGMENT) return [];
  let at = -1;
  for (let p = seg.at; p < head.length - 12;) {
    const e = el(head, p);
    if (!e || e.id === ID.CLUSTER || e.size < 0) break;
    if (e.id === ID.CHAPTERS && e.at + e.size <= head.length) return chapterSkips(head, e.at, e.at + e.size, durMs);
    if (e.id === ID.SEEK_HEAD && e.at + e.size <= head.length) for (const s of children(head, e.at, e.at + e.size)) {
      if (s.id !== ID.SEEK) continue;
      let id = -1, pos = -1;
      for (const f of children(head, s.at, s.at + s.size)) { if (f.id === ID.SEEK_ID) id = be(head, f.at, f.size); if (f.id === ID.SEEK_POS) pos = be(head, f.at, f.size); }
      if (id === ID.CHAPTERS && pos >= 0) at = seg.at + pos;
    }
    p = e.at + e.size;
  }
  // The chapters sit further on (often at the end): one more small read, but not of a torrent (it would fetch those pieces).
  if (at < 0 || /\/torrent\//.test(url)) return [];
  const tail = await range(url, headers, at, 256 * 1024);
  const e = tail && el(tail, 0);
  return e && e.id === ID.CHAPTERS && e.at + e.size <= tail.length ? chapterSkips(tail, e.at, e.at + e.size, durMs) : [];
}

/** Every source asked at once; each that fails or has nothing just adds nothing. One mark per kind (the first source's). */
export function skips({ id, anime, dur = 0, url, headers }) {
  const key = `${id}|${url || ''}`;
  if (!memo.has(key)) {
    if (memo.size > 200) memo.delete(memo.keys().next().value);
    const ids = parseId(id);
    const quiet = (p) => p.catch((e) => { console.warn('skips:', e.message); return []; });
    memo.set(key, Promise.all([quiet(introdb(ids)), anime ? quiet(aniskip(ids)) : [], quiet(chapters(url, headers, dur * 1000))]).then((all) => {
      const out = [];
      for (const s of all.flat()) if (!out.some((o) => o.kind === s.kind)) out.push(s);
      return out.sort((a, b) => a.start - b.start);
    }));
  }
  return memo.get(key);
}
