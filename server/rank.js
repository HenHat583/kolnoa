// Order of the sources the player tries by itself. Shared: the desktop client imports this file, Android asks the engine
// (POST /api/streams/rank). Pure JS, no ICU (runs on nodejs-mobile too).
//
// 1. AnimeIL streams first (anime with Hebrew subtitles burned in / attached). That addon only answers for anime, so
//    "it returned streams" is the anime test here; clients also wait for its answer when the meta says anime.
// 2. Same binge group as the episode before (next episode keeps the release).
// 3. Inside each group: sources with a seeder count are re-ordered by resolution vs seeders; the rest (debrid-cached
//    [RD+] etc., direct links, no count shown) keep their exact place. Ties keep the addon order.

// ---- the weights, all here.
// score = RES[tier] + SEED_WEIGHT * log10(seeders), and MIN_SEEDERS_PENALTY off below MIN_SEEDERS.
// 4K/3 seeders → under the floor, loses to anything healthy. 4K/50 (5.7) beats 1080p/300 (5.48); 4K/20 (5.3) doesn't.
export const RES = { 2160: 4, 1440: 3.5, 1080: 3, 720: 2, 576: 1.2, 480: 1, 0: 1.5 }; // 0 = resolution not stated
export const SEED_WEIGHT = 1;
export const MIN_SEEDERS = 5;
export const MIN_SEEDERS_PENALTY = 10;
// ponytail: seeders as shown by the addon (Torrentio's is from its last scrape, can be stale) and the label's resolution
// only; no bandwidth, codec (HEVC/DV the device can't decode) or file size. Upgrade: feed the engine's /api/alive peer
// counts back in, or a per-device max resolution.

const text = (s) => [s.name, s.title, s.description].filter(Boolean).join('\n');

export const isAnimeIL = (s) => /anime\s*il/i.test(s._addonName || '') || /anime\s*il/i.test(s.name || '');

// Debrid / cached: starts from the debrid service, seeders don't matter. Torrentio "[RD+]", Comet "[RD⚡]", MediaFusion
// "⚡"... Torrentio "[RD download]" / Comet "[RD⬇️]" are not cached: those still need the swarm.
export function cached(s) {
  const t = s.name || '';
  if (/download|⬇/i.test(t)) return false;
  return /\[(RD|AD|PM|DL|TB|ED|OC|PK|EN|DR|TRB)(\+|⚡|\])/i.test(t) || /⚡/.test(t);
}

// "👤 427" (Torrentio, Comet), "Seeders: 12", or a seeders / seeds / peers field. null = not shown.
export function seedersOf(s) {
  for (const k of ['seeders', 'seeds', 'peers']) if (Number.isFinite(+s[k]) && s[k] !== '' && s[k] != null) return +s[k];
  const m = text(s).match(/👤\s*(\d+)/) || text(s).match(/\bseed(?:er)?s?\s*[:=]\s*(\d+)/i);
  return m ? +m[1] : null;
}

export function resolutionOf(s) {
  const t = text(s);
  if (/\b(2160p|4k|uhd)\b/i.test(t)) return 2160;
  if (/\b1440p\b/i.test(t)) return 1440;
  if (/\b(1080p|1080i|fhd)\b/i.test(t)) return 1080;
  if (/\b720p\b/i.test(t)) return 720;
  if (/\b576p\b/i.test(t)) return 576;
  if (/\b(480p|sd|dvdrip)\b/i.test(t)) return 480;
  return 0;
}

// null = not scored (keeps its place).
export function scoreOf(s) {
  if (cached(s)) return null;
  const seeders = seedersOf(s);
  if (seeders == null) return null;
  return RES[resolutionOf(s)] + SEED_WEIGHT * Math.log10(Math.max(1, seeders)) - (seeders < MIN_SEEDERS ? MIN_SEEDERS_PENALTY : 0);
}

// Streams already in addon order (each tagged _addonName by the client). bg: binge group to keep first.
export function rankStreams(streams, { bg } = {}) {
  const group = (s) => (isAnimeIL(s) ? 0 : bg && s.behaviorHints?.bingeGroup === bg ? 1 : 2);
  const out = streams.map((s, i) => ({ s, i, g: group(s) })).sort((a, b) => a.g - b.g || a.i - b.i);
  for (const g of [0, 1, 2]) {
    const slots = out.map((x, j) => j).filter((j) => out[j].g === g && scoreOf(out[j].s) != null);
    const scored = slots.map((j) => out[j]).sort((a, b) => scoreOf(b.s) - scoreOf(a.s) || a.i - b.i);
    slots.forEach((j, k) => { out[j] = scored[k]; });
  }
  return out.map((x) => x.s);
}

// From the meta (Cinemeta, Kitsu...): genre Anime, or Animation from Japan, or an anime-database id.
export function isAnime(meta, id = '') {
  if (/^(kitsu|anilist|mal|anidb):/i.test(id || meta?.id || '') || meta?.type === 'anime') return true;
  const genres = [...(meta?.genres || []), ...(meta?.genre || [])].map((g) => String(g).toLowerCase());
  if (genres.includes('anime')) return true;
  return genres.includes('animation') && /japan/i.test([meta?.country, meta?.language].join(' '));
}
