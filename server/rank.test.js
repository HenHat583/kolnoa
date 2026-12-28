import test from 'node:test';
import assert from 'node:assert/strict';
import { rankStreams, seedersOf, resolutionOf, isAnime } from './rank.js';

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

test('parses seeders and resolution', () => {
  assert.equal(seedersOf(hd300), 300);
  assert.equal(seedersOf({ title: 'x', seeders: 12 }), 12);
  assert.equal(seedersOf(direct), null);
  assert.equal(resolutionOf(k4low), 2160);
  assert.equal(resolutionOf(hd720), 720);
  assert.equal(seedersOf(rdPlus), 9);
});

test('4K with 3 seeders loses to 1080p with 300; 4K with 50 wins', () => {
  assert.deepEqual(rankStreams([k4low, hd300]), [hd300, k4low]);
  assert.deepEqual(rankStreams([hd300, k4ok]), [k4ok, hd300]);
  assert.deepEqual(rankStreams([k4low, hd720]), [hd720, k4low]);
});

// Hen's Torrentio answers only [RD+] (Dexter, Project Hail Mary, Shawshank, JJK on 2026-12-27): the score must reorder them.
const rd = (q, title) => ({ name: `[RD+] Torrentio\n${q}`, title, url: 'https://torrentio.strem.fun/resolve/realdebrid/KEY/' + title.length, _addonName: 'Torrentio RD' });
const rd4k3 = rd('4k DV', 'Show.S02E04.2160p.WEB-DL.DV.HEVC-GRP\n👤 3 💾 8.9 GB ⚙️ ThePirateBay');
const rd1080 = rd('1080p', 'Show.S02E04.1080p.WEB.H264-GRP\n👤 412 💾 2.4 GB ⚙️ EZTV');
const rd4k60 = rd('4k', 'Show.S02E04.2160p.WEB-DL.HEVC-GRP\n👤 60 💾 7.0 GB ⚙️ 1337x');
const rd720 = rd('720p', 'Show.S02E04.720p.WEB.H264-GRP\n👤 900 💾 900 MB ⚙️ EZTV');

test('[RD+] / [RD⚡] / ⚡ cached sources are scored by resolution vs 👤 like the rest', () => {
  assert.deepEqual(rankStreams([rd4k3, rd720, rd1080, rd4k60]), [rd4k60, rd1080, rd720, rd4k3]);
  const comet = { name: '[RD⚡] Comet 2160p', title: 'X 2160p\n👤 2', _addonName: 'Comet' }, mf = { name: 'MediaFusion ⚡ 1080p', title: 'X 1080p\n👤 150', _addonName: 'MediaFusion' };
  assert.deepEqual(rankStreams([comet, mf]), [mf, comet]);
});

test('cached and swarm sources share one order; no-count sources keep their place', () => {
  assert.deepEqual(rankStreams([rdPlus, k4low, direct, hd300]), [hd300, rdPlus, direct, k4low]); // 1080p/300 5.48 > 4K/9 4.95
  assert.deepEqual(rankStreams([rdPlus, rdDl, hd300]), [hd300, rdPlus, rdDl]); // uncached RD with 2 seeders: under the floor
  assert.deepEqual(rankStreams([direct, rd4k3, rd1080]), [direct, rd1080, rd4k3]);
});

test('ties keep addon order', () => {
  const a = tio('1080p', 'A 1080p\n👤 100', 5), b = tio('1080p', 'B 1080p\n👤 100', 6);
  assert.deepEqual(rankStreams([a, b]), [a, b]);
  assert.deepEqual(rankStreams([b, a]), [b, a]);
});

test('AnimeIL first, before binge group and score; then the scored order', () => {
  const bgS = { ...hd720, behaviorHints: { bingeGroup: 'tio|720' } };
  assert.deepEqual(rankStreams([rdPlus, k4low, bgS, hd300, animeIL], { bg: 'tio|720' }), [animeIL, bgS, hd300, rdPlus, k4low]);
});

test('anime from meta', () => {
  assert.equal(isAnime({ genres: ['Animation', 'Action'], country: 'Japan, United States' }), true);
  assert.equal(isAnime({ genres: ['Animation'], country: 'United States' }), false); // Arcane, Simpsons...
  assert.equal(isAnime({}, 'kitsu:1234:1'), true);
  assert.equal(isAnime({ genres: ['Crime', 'Drama'], country: 'United States' }, 'tt33043892'), false);
});
