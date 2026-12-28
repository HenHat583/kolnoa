// XMLTV guide: streamed download + incremental parse, kept in memory for a sliding window.
import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';

const PAST_MS = 3 * 864e5, FUTURE_MS = 2 * 864e5;
const fresh = () => ({ programmes: new Map(), byName: new Map(), names: new Map() }); // epg id -> [{s, e, t, d, w}]; normalized display-name -> epg id
let cur = fresh();

// No \p{…}: Node on Android is built without ICU property data. Strips punctuation/symbols, keeps letters in any script.
// "(1080p)", "[Geo-blocked]", "(Israel)" are playlist notes, not part of the name.
export const norm = (s) => String(s || '').toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/\b(hd|fhd|uhd|sd|4k|hevc|h265)\b|[\s!-/:-@[-`{-~ -¿ -⁯℀-⯿　-〿\u{1f000}-\u{1faff}]+/gu, '');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));
const attr = (tag, name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
const child = (body, name) => { const m = body.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`)); return m ? unxml(m[1]).trim() : ''; };

// "20261009120000 +0300" → { ms (UTC epoch), wall: "2026-10-09:12-00" } — wall clock is what Xtream timeshift URLs expect.
export function xmltvTime(s) {
  const m = s && s.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d{4})?/);
  if (!m) return null;
  const off = m[7] ? (m[7][0] === '-' ? -1 : 1) * (+m[7].slice(1, 3) * 60 + +m[7].slice(3)) : 0;
  return { ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - off * 60000, wall: `${m[1]}-${m[2]}-${m[3]}:${m[4]}-${m[5]}` };
}

// keep (optional): { ids: Set, names: Set<norm(name)> } — programmes of other channels are skipped to save memory.
export function parseChunk(buf, now = Date.now(), { programmes, byName, names, keep } = cur) {
  const re = /<channel\b([^>]*)>([\s\S]*?)<\/channel>|<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
  let m, last = 0;
  while ((m = re.exec(buf))) {
    last = re.lastIndex;
    if (m[1] !== undefined) {
      const id = unxml(attr(m[1], 'id') || '');
      for (const d of m[2].matchAll(/<display-name\b[^>]*>([\s\S]*?)<\/display-name>/g)) {
        const n = unxml(d[1]).trim();
        byName.set(norm(n), id);
        if (!names.has(id)) names.set(id, n);
        if (keep?.names.has(norm(n))) keep.ids.add(id);
      }
      continue;
    }
    const s = xmltvTime(attr(m[3], 'start')), e = xmltvTime(attr(m[3], 'stop'));
    if (!s || !e || e.ms < now - PAST_MS || s.ms > now + FUTURE_MS) continue;
    const ch = unxml(attr(m[3], 'channel') || '');
    if (keep && !keep.ids.has(ch)) continue;
    let list = programmes.get(ch);
    if (!list) programmes.set(ch, (list = []));
    list.push({ s: s.ms, e: e.ms, t: child(m[4], 'title'), d: child(m[4], 'desc'), w: s.wall });
  }
  return buf.slice(last);
}

async function load(url, headers, t) {
  const r = await fetch(url, { headers, redirect: 'follow' });
  if (!r.ok) throw new Error(`EPG HTTP ${r.status}`);
  let body = Readable.fromWeb(r.body);
  // Sniff gzip (".xml.gz" files are served without content-encoding).
  const first = await new Promise((res, rej) => body.once('readable', () => res(body.read())).once('error', rej));
  body.unshift(first);
  if (first && first[0] === 0x1f && first[1] === 0x8b) body = body.pipe(createGunzip());
  const dec = new TextDecoder();
  let buf = '';
  const now = Date.now();
  for await (const chunk of body) buf = parseChunk(buf + dec.decode(chunk, { stream: true }), now, t);
  parseChunk(buf + dec.decode(), now, t);
}

// Builds a new guide from every [url, headers] and swaps it in only when done (and still wanted: `current()`).
export async function loadAll(list, onError, keep, current = () => true) {
  const t = { ...fresh(), keep };
  let failed = false;
  for (const [url, headers] of list) {
    try { await load(url, headers, t); } catch (e) { failed = true; onError?.(url, e); }
  }
  if (!current()) return;
  for (const [k, l] of t.programmes) {
    l.sort((a, b) => a.s - b.s);
    t.programmes.set(k, l.filter((p, i) => i === 0 || p.s !== l[i - 1].s)); // overlapping sources
  }
  // A guide that didn't download this time: the kept channels go on with what was known.
  if (failed && keep) {
    for (const [n, id] of cur.byName) if (keep.names.has(n)) { keep.ids.add(id); if (!t.byName.has(n)) t.byName.set(n, id); }
    for (const [id, l] of cur.programmes) if (keep.ids.has(id) && !t.programmes.has(id)) t.programmes.set(id, l);
    for (const [id, n] of cur.names) if (keep.ids.has(id) && !t.names.has(id)) t.names.set(id, n);
  }
  cur = t;
}

// Playlists in English (iptv-org) vs Israeli guides in Hebrew: the main channels by their other name (normalized keys).
// ponytail: a hand list for Israel only; a per-country table or the guide's own <display-name> aliases if more are needed.
const ALIASES = Object.fromEntries(Object.entries({
  kan11: 'כאן 11', keshet12: 'קשת', channel12: 'קשת', reshet13: 'רשת', channel13: 'רשת', now14: 'ערוץ 14 HD', channel14: 'ערוץ 14 HD', channel9: 'ערוץ 9',
  channel24: 'ערוץ 24 בשידור חי', i24newshebrew: 'עברית i24', kaneducational: 'כאן חינוכית', knessetchannel: 'ערוץ הכנסת', economychannel: 'ערוץ הכלכלה',
  comedychannel: 'ערוץ ההומור', arutzhakochavim: 'ערוץ הכוכבים', arutzhayeladim: 'ערוץ הילדים', vacationchannel: 'ערוץ הנופש', karaokechannel: 'ערוץ הקריוקי',
  realitychannel: 'ערוץ הריאליטי', hidabroot: 'ערוץ הידברות', baby: 'בייבי HD', junior: 'ג’וניור', logi: 'לוגי', yoyo: 'יויו', yalduti: 'ילדותי',
  yaldutisongs: 'שירי ילדותי', vivaistanbul: 'ויוה איסטנבול', vivatelenovelas: 'ויוה טלנובלות', musicil: 'מוזיקה il', makan: 'מכאן', kan33: 'מכאן',
}).map(([k, v]) => [k, norm(v)]));
/** Every key a channel name may be listed under in a guide. */
export const keysOf = (name) => { const n = norm(name); return ALIASES[n] ? [n, ALIASES[n]] : [n]; };
const byAnyName = (name) => keysOf(name).map((k) => cur.byName.get(k)).find(Boolean);
export const resolveId = (epgId, name) => (epgId && cur.programmes.has(epgId) ? epgId : byAnyName(name) || epgId);

export function forChannel(epgId, name, from, to) {
  const list = cur.programmes.get(resolveId(epgId, name)) || [];
  return list.filter((p) => p.e > from && p.s < to);
}

export const stats = () => ({ channels: cur.programmes.size, programmes: [...cur.programmes.values()].reduce((n, l) => n + l.length, 0) });

export function clear() { cur = fresh(); }

export const channelList = () => [...cur.names].map(([id, name]) => ({ id, name, count: cur.programmes.get(id)?.length || 0 })).sort((a, b) => a.name.localeCompare(b.name));
