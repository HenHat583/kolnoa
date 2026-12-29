// Programme pictures and "what it shows" lines for Israeli channels, the way BobTV gets them: FreeTV's own guide has a 16:9
// picture for nearly every programme; it is asked for a day at a time, 7 channels per request, at most every 30 minutes.
// Pictures land on the guide's programmes that run for most of the same time, then on others with the same name.
import NAMES from './guide-names.js';
import { norm } from './epg.js';

const MIN = 60_000, HOUR = 60 * MIN;
const byGuideId = new Map(), byKey = new Map();
for (const row of NAMES) { byKey.set(norm(row[0]), row); for (const id of row[1]) byGuideId.set(id, row); }

/** The BobTV row of a channel: by the guide id it resolved to, else by its tvg-id or name. */
export function rowOf(ch, guideId) {
  return byGuideId.get(guideId) || byKey.get(norm(String(ch.epgId || '').replace(/\.[a-z]{2}(@.*)?$/i, ''))) || byKey.get(norm(ch.name));
}
export const lineOf = (row) => row?.[3] || '';

const heldMap = new Map(); // FreeTV id -> [{ s, e, t, p }]
let askedAt = 0, asking = null;

// "2026-12-29T08:00+0000": FreeTV takes any offset (no time zone data on Android's Node).
const stamp = (ms) => new Date(ms).toISOString().slice(0, 16) + '+0000';
const pic = (o) => { const u = (o?.images?.['16x9']?.[0]?.url || '').split('?')[0]; return u.startsWith('//') ? 'https:' + u : u; };

/** Asks FreeTV for [ids] (not more often than every 30 min); resolves when done. */
export function fetchPictures(ids, now = Date.now(), get = fetch) {
  const want = [...new Set(ids.filter(Boolean))];
  if (!want.length || asking || now - askedAt < 30 * MIN) return asking || Promise.resolve();
  askedAt = now;
  asking = (async () => {
    for (const day of [0, 1]) for (let i = 0; i < want.length; i += 7) {
      const some = want.slice(i, i + 7);
      const from = now - HOUR + day * 24 * HOUR, to = from + 24 * HOUR;
      const u = 'https://web.freetv.tv/api/products/lives/programmes?' + some.map((x) => 'liveId%5B%5D=' + x).join('&') +
        `&since=${encodeURIComponent(stamp(from))}&till=${encodeURIComponent(stamp(to))}&lang=HEB&platform=BROWSER`;
      try {
        const r = await get(u, { headers: { 'User-Agent': 'Kolnoa (media app)' }, signal: AbortSignal.timeout(15_000) });
        if (!r.ok) continue;
        for (const o of await r.json()) {
          const id = String(o?.live?.id || ''), s = Date.parse(o.since), e = Date.parse(o.till);
          if (!some.includes(id) || !(e > s)) continue;
          const l = heldMap.get(id) || [];
          if (!l.some((x) => x.s === s)) l.push({ s, e, t: String(o.title || '').trim(), p: pic(o) });
          heldMap.set(id, l.filter((x) => x.e > now - 6 * HOUR));
        }
      } catch {}
    }
  })().finally(() => { asking = null; });
  return asking;
}

/** [list] (the guide's programmes of one channel) with `p` set where FreeTV has a picture. */
export function withPictures(list, freeId) {
  const l = heldMap.get(freeId);
  if (!l?.length || !list.length) return list;
  const byTitle = new Map();
  const out = list.map((i) => {
    let best = null, most = 0;
    for (const p of l) { const o = Math.min(p.e, i.e) - Math.max(p.s, i.s); if (o > most) { most = o; best = p; } }
    const p = best?.p && most * 2 > Math.min(best.e - best.s, i.e - i.s) ? best.p : '';
    if (p) byTitle.set(i.t, p);
    return p ? { ...i, p } : i;
  });
  for (const p of l) if (p.p && !byTitle.has(p.t)) byTitle.set(p.t, p.p);
  return out.map((i) => (i.p || !byTitle.has(i.t) ? i : { ...i, p: byTitle.get(i.t) }));
}

/** FreeTV's own programmes of a channel. */
export const held = (freeId) => (heldMap.get(freeId) || []).slice().sort((a, b) => a.s - b.s);
export const _reset = () => { heldMap.clear(); askedAt = 0; asking = null; };

// ---------- BobTV's channel page for an Israeli iptv-org style list (tvg-id "Kan11.il@SD"): the names without "(1080p)" or
// "[Not 24/7]", BobTV's ten groups, the main channels first as numbered on every remote here, then by group. Ids stay as they were.
const GROUPS = ['General', 'News', 'Movies', 'Series & shows', 'Sports', 'Kids', 'Documentary', 'Music', 'Lifestyle', 'Religious'];
const FIRST = ['Kan11', 'Keshet12', 'Channel13', 'Now14', 'Channel16', 'i24NEWSHebrew', 'Channel9', 'KnessetChannel'];
const PLACED = { ArutzHaTeva: 'Documentary', FreeTVDoco: 'Documentary', Baby: 'Kids', KanEducational: 'Kids', ComedyChannel: 'Series & shows',
  FreeTVDrama: 'Series & shows', VivaIstanbul: 'Series & shows', FreeTVFood: 'Lifestyle', FreeTVMusic: 'Music', Channel24: 'Music',
  OneDoco: 'Sports', OneEdge: 'Sports', One: 'Sports', EconomyChannel: 'News' };
const SAID = { News: 'News', Legislative: 'News', Business: 'News', Movies: 'Movies', Series: 'Series & shows', Entertainment: 'Series & shows',
  Comedy: 'Series & shows', Classic: 'Series & shows', Sports: 'Sports', Kids: 'Kids', Animation: 'Kids', Education: 'Kids', Documentary: 'Documentary',
  Science: 'Documentary', Culture: 'Documentary', Music: 'Music', Lifestyle: 'Lifestyle', Cooking: 'Lifestyle', Travel: 'Lifestyle', Shop: 'Lifestyle',
  Outdoor: 'Lifestyle', Relax: 'Lifestyle', Religious: 'Religious' };
// (BobTV leaves out the Arabic ones and those whose one server keeps dropping)
const OUT = new Set(['Baby', 'MaanTV', 'HalaTV', 'Makan33', 'i24NEWSArabic']), ARABIC = /\barabic\b|\barabia\b|ערבית|[\u0600-\u06FF]/i;
const bobId = (c) => String(c.epgId || '').split('.')[0].split('@')[0] || c.name.replace(/\s*(\([^)]*\)|\[[^\]]*])\s*/g, ' ').trim().replace(/ /g, '');
export function bobChannels(list) {
  if (list.filter((c) => /\.il(@|$)/i.test(c.epgId || '')).length < list.length / 2) return list;
  const first = new Map(FIRST.map((id, i) => [id, i]));
  const out = list.filter((c) => !OUT.has(bobId(c)) && !ARABIC.test(c.name)).map((c) => ({ ...c, name: c.name.replace(/\s*(\([^)]*\)|\[[^\]]*])\s*/g, ' ').trim() || c.name,
    group: PLACED[bobId(c)] || SAID[String(c.group).split(';')[0].trim()] || 'General' }));
  const rank = (c) => [first.get(bobId(c)) ?? 99, GROUPS.indexOf(c.group)];
  return out.map((c, i) => [rank(c), i, c]).sort((a, b) => a[0][0] - b[0][0] || a[0][1] - b[0][1] || a[1] - b[1]).map((x) => x[2]);
}
