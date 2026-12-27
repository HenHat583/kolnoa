import test from 'node:test';
import assert from 'node:assert/strict';
import { rankStreams, seedersOf, resolutionOf, cached, isAnime } from './rank.js';

// Shapes copied from real Torrentio / Comet / AnimeIL answers (2026-12-27).
const tio = (q, title, n, extra = {}) => ({ name: `Torrentio\n${q}`, title, infoHash: n.toString(16).padStart(40, '0'), _addonName: 'Torrentio', ...extra });
const k4low = tio('4k', 'Show.S01E01.2160p.WEB-DL.DV.HEVC-GRP\n👤 3 💾 9.1 GB ⚙️ ThePirateBay', 1);
const hd300 = tio('1080p', 'Show.S01E01.1080p.WEB.H264-GRP\n👤 300 💾 2.1 GB ⚙️ EZTV', 2);
const hd720 = tio('720p', 'Show.S01E01.720p.WEB.H264-GRP\n👤 900 💾 800 MB ⚙️ EZTV', 3);
const k4ok = tio('4k', 'Show.S01E01.2160p.WEB-DL.HEVC-GRP\n👤 50 💾 9.1 GB ⚙️ 1337x', 4);
const rdPlus = { name: '[RD+] Torrentio\n4k HDR', title: 'Jujutsu Kaisen - S01E01 - 2160p HDR\n👤 9 💾 1.27 GB ⚙️ ThePirateBay', url: 'https://torrentio.strem.fun/re/a', _addonName: 'Torrentio RD' };
const rdDl = { name: '[RD download] Torrentio\n4k', title: 'Show.S01E01.2160p\n👤 2 💾 9 GB ⚙️ TPB', url: 'https://torrentio.strem.fun/re/b', _addonName: 'Torrentio RD' };
const direct = { name: 'Some addon', title: 'Direct 1080p', url: 'https://x/y.mp4', _addonName: 'Other' };
const animeIL = { name: 'AnimeIL-TV', description: '[AnimeIL-TV] JUJUTSU KAISEN S01 E01', url: 'https://a/output.m3u8', behaviorHints: { bingeGroup: 'AnimeIL-TV' }, _addonName: 'AnimeIL-TV' };

test('parses seeders, resolution, cached', () => {
  assert.equal(seedersOf(hd300), 300);
  assert.equal(seedersOf({ title: 'x', seeders: 12 }), 12);
  assert.equal(seedersOf(direct), null);
  assert.equal(resolutionOf(k4low), 2160);
  assert.equal(resolutionOf(hd720), 720);
  assert.equal(cached(rdPlus), true);
  assert.equal(cached({ name: '[RD⚡] Comet 1080p' }), true);
  assert.equal(cached(rdDl), false);
  assert.equal(cached(hd300), false);
});

test('4K with 3 seeders loses to 1080p with 300; 4K with 50 wins', () => {
  assert.deepEqual(rankStreams([k4low, hd300]), [hd300, k4low]);
  assert.deepEqual(rankStreams([hd300, k4ok]), [k4ok, hd300]);
  assert.deepEqual(rankStreams([k4low, hd720]), [hd720, k4low]);
});

test('cached and no-count sources keep their place; only counted ones swap among themselves', () => {
  assert.deepEqual(rankStreams([rdPlus, k4low, direct, hd300]), [rdPlus, hd300, direct, k4low]);
  assert.deepEqual(rankStreams([rdPlus, rdDl, hd300]), [rdPlus, hd300, rdDl]); // uncached RD needs the swarm too
});

test('ties keep addon order', () => {
  const a = tio('1080p', 'A 1080p\n👤 100', 5), b = tio('1080p', 'B 1080p\n👤 100', 6);
  assert.deepEqual(rankStreams([a, b]), [a, b]);
  assert.deepEqual(rankStreams([b, a]), [b, a]);
});

test('AnimeIL first, before binge group and score; then the scored order', () => {
  const bgS = { ...hd720, behaviorHints: { bingeGroup: 'tio|720' } };
  assert.deepEqual(rankStreams([rdPlus, k4low, bgS, hd300, animeIL], { bg: 'tio|720' }), [animeIL, bgS, rdPlus, hd300, k4low]);
});

test('anime from meta', () => {
  assert.equal(isAnime({ genres: ['Animation', 'Action'], country: 'Japan, United States' }), true);
  assert.equal(isAnime({ genres: ['Animation'], country: 'United States' }), false); // Arcane, Simpsons...
  assert.equal(isAnime({}, 'kitsu:1234:1'), true);
  assert.equal(isAnime({ genres: ['Crime', 'Drama'], country: 'United States' }, 'tt33043892'), false);
});
