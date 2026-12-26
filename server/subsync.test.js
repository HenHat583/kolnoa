import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { align, alignPiecewise, retime } from './subsync.js';

function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function reference(count = 600, seed = 17) {
  const rng = random(seed);
  let end = 0;
  return Array.from({ length: count }, (_, i) => {
    const start = end + 0.5 + rng() * 5.5;
    end = start + 1 + rng() * 3;
    return { start, end, text: `English ${i}` };
  });
}

function target(ref, scale = 1, offset = 0) {
  return ref.map((c) => ({ start: c.start * scale + offset, end: c.end * scale + offset, text: 'שלום' }));
}

test('aligns a constant shift using timing across languages', () => {
  const ref = reference();
  const result = align(ref, target(ref, 1, 2.3));
  assert.equal(result.scale, 1);
  assert.ok(Math.abs(result.offset + 2.3) < 0.1);
  assert.equal(result.matched, ref.length);
  assert.equal(result.considered, ref.length);
  assert.equal(result.confident, true);
});

test('corrects a 25 fps target against a 23.976 fps reference', () => {
  const ref = reference();
  const cues = target(ref, 23.976 / 25, 4);
  const result = align(ref, cues);
  assert.equal(result.scale, 25 / 23.976);
  const corrected = retime(cues, result);
  assert.ok(corrected.filter((c, i) => Math.abs(c.start - ref[i].start) < 0.15).length >= ref.length * 0.95);
  assert.equal(result.confident, true);
});

test('handles dropped cues, extra cues and jitter', () => {
  const ref = reference();
  const rng = random(82);
  const cues = target(ref, 1, 7.5).filter(() => rng() >= 0.15).map((c) => {
    const jitter = (rng() - 0.5) * 0.3;
    return { ...c, start: c.start + jitter, end: c.end + jitter };
  });
  for (let i = 0; i < ref.length * 0.1; i++) {
    const start = rng() * ref.at(-1).end;
    cues.push({ start, end: start + 2, text: 'extra' });
  }
  cues.sort((a, b) => a.start - b.start);
  const result = align(ref, cues);
  assert.equal(result.scale, 1);
  assert.ok(Math.abs(result.offset + 7.5) < 0.2);
  assert.ok(result.matched >= ref.length * 0.8);
  assert.equal(result.confident, true);
});

test('counts only the target portion covered by a partial reference', () => {
  const ref = reference();
  const result = align(ref.slice(0, 120), target(ref, 1, 12.3));
  assert.equal(result.scale, 1);
  assert.ok(Math.abs(result.offset + 12.3) < 0.1);
  assert.equal(result.matched, 120);
  assert.ok(result.considered >= 120 && result.considered <= 122);
  assert.equal(result.confident, true);
});

test('prefers identity for subtitles already in sync', () => {
  const ref = reference();
  const result = align(ref, target(ref));
  assert.equal(result.scale, 1);
  assert.ok(Math.abs(result.offset) < 0.1);
  assert.equal(result.identityMatched, ref.length);
  assert.equal(result.matched, ref.length);
  assert.equal(result.confident, true);
});

test('does not trust unrelated random timings', () => {
  for (const seed of [23, 42, 91]) {
    const result = align(reference(), reference(600, seed));
    assert.equal(result.confident, false, `seed ${seed}: ${JSON.stringify(result)}`);
  }
});

test('does not trust independent partial references against a whole target', () => {
  const seeds = [[17, 23], [42, 91], [82, 53], [7, 101], [123, 456],
    [1, 2], [33, 77], [99, 100], [2024, 2025], [314, 159], [61, 89], [555, 777]];
  for (const [refSeed, targetSeed] of seeds) {
    for (const count of [12, 30, 80]) {
      const result = align(reference(count, refSeed), reference(600, targetSeed));
      assert.equal(result.confident, false,
        `${count} cues, seeds ${refSeed}/${targetSeed}: ${JSON.stringify(result)}`);
    }
  }
});

test('trusts matching player-sized partial references, including frame-rate changes', () => {
  const ref = reference();
  for (const count of [12, 30, 80]) {
    const partial = ref.slice(0, count);
    const identity = align(partial, target(ref));
    assert.equal(identity.confident, true, `${count} cues: ${JSON.stringify(identity)}`);
    assert.equal(identity.scale, 1);
    assert.equal(identity.offset, 0);
    for (const scale of [1, 25 / 23.976, 23.976 / 25, 25 / 24, 24 / 25, 24 / 23.976, 23.976 / 24]) {
      const cues = target(ref, 1 / scale, 12.3);
      const result = align(partial, cues);
      assert.equal(result.confident, true, `${count} cues, scale ${scale}: ${JSON.stringify(result)}`);
      assert.equal(result.matched, count);
      const corrected = retime(cues, result);
      assert.ok(partial.every((c, i) => Math.abs(corrected[i].start - c.start) <= 0.5));
    }
  }
});

test('requires matches to cover the reference even if all considered cues match', () => {
  const ref = reference(80);
  const result = align(ref, target(ref.slice(0, 12), 1, 12.3));
  assert.equal(result.matched, 12);
  assert.equal(result.considered, 12);
  assert.equal(result.confident, false, JSON.stringify(result));
});

test('does not trust an offset when the same timing pattern repeats elsewhere', () => {
  const ref = reference(30);
  for (const offset of [0, 12.3]) {
    const cues = [...target(ref, 1, offset), ...target(ref, 1, offset + 300)];
    const result = align(ref, cues);
    assert.equal(result.matched, ref.length);
    assert.equal(result.confident, false, JSON.stringify(result));
  }
});

test('supports every frame-rate correction candidate', () => {
  const ref = reference();
  for (const scale of [25 / 23.976, 23.976 / 25, 25 / 24, 24 / 25, 24 / 23.976, 23.976 / 24]) {
    const result = align(ref, target(ref, 1 / scale, 4));
    assert.equal(result.scale, scale);
    assert.equal(result.matched, ref.length);
    assert.equal(result.confident, true);
  }
});

test('scores each reference cue at most once, including for identity', () => {
  const ref = reference(8);
  const cues = Array.from({ length: 8 }, () => ({ ...ref[0] }));
  const result = align(ref, cues);
  assert.equal(result.identityMatched, 1);
  assert.equal(result.matched, 1);
  assert.equal(result.considered, 8);
  assert.equal(result.confident, false);
});

test('sorts timings without changing either input', () => {
  const ref = reference().reverse().map(Object.freeze);
  const cues = target(ref, 1, 2.3).map(Object.freeze);
  Object.freeze(ref);
  Object.freeze(cues);
  const result = align(ref, cues);
  assert.equal(result.scale, 1);
  assert.ok(Math.abs(result.offset + 2.3) < 0.1);
  assert.equal(result.matched, ref.length);
});

test('honors a custom offset search range', () => {
  const ref = reference();
  const cues = target(ref, 1, 650);
  const result = align(ref, cues, { maxOffset: 700 });
  assert.equal(result.scale, 1);
  assert.ok(Math.abs(result.offset + 650) < 0.1);
  assert.equal(result.confident, true);
  assert.ok(Math.abs(align(ref, cues).offset) <= 600.5);
});

test('honors the scoring tolerance', () => {
  const ref = reference();
  const cues = target(ref);
  cues.forEach((c, i) => { c.start += i % 2 ? 0.2 : -0.2; });
  const loose = align(ref, cues);
  const strict = align(ref, cues, { tolerance: 0.05 });
  assert.equal(loose.identityMatched, ref.length);
  assert.equal(strict.identityMatched, 0);
  assert.ok(strict.matched < loose.matched);
});

test('empty or tiny inputs return an unconfident identity', () => {
  const empty = { scale: 1, offset: 0, matched: 0, considered: 0, identityMatched: 0, confident: false };
  for (const [ref, cues] of [[[], reference()], [reference(), []], [reference(2), reference()], [reference(), reference(2)]]) {
    assert.deepEqual(align(ref, cues), empty);
  }
});

test('retime corrects both endpoints, clamps starts and preserves input and order', () => {
  const cues = [{ start: 10, end: 12, text: 'later' }, { start: 1, end: 3, text: 'earlier' }];
  const before = structuredClone(cues);
  const corrected = retime(cues, { scale: 2, offset: -3 });
  assert.deepEqual(corrected, [{ start: 17, end: 21, text: 'later' }, { start: 0, end: 3, text: 'earlier' }]);
  assert.deepEqual(cues, before);
  assert.notEqual(corrected, cues);
  assert.notEqual(corrected[0], cues[0]);
});

test('aligns 1500 cues against 1500 reference cues in under one second', () => {
  const ref = reference(1500);
  const cues = target(ref, 24 / 25, 14);
  const start = performance.now();
  const result = align(ref, cues);
  const elapsed = performance.now() - start;
  assert.equal(result.scale, 25 / 24);
  assert.equal(result.matched, ref.length);
  assert.equal(result.confident, true);
  assert.ok(elapsed < 1000, `${elapsed.toFixed(1)} ms`);
});

// A broadcast copy with the ad breaks cut at other frames than the release the subtitle file was timed to: the shift grows
// at every break. Shifts here are what the Fargo HDTV files show against the BluRay English.
const breaks = (ref, parts) => ref.map((c) => {
  const o = parts.findLast((p) => c.start >= p.at)?.offset ?? parts[0].offset;
  return { start: c.start - o, end: c.end - o, text: 'שלום' };
});
const PARTS = [{ at: 0, offset: 1.1 }, { at: 1720, offset: 4.55 }, { at: 2130, offset: 5.6 }, { at: 2430, offset: 6.8 }, { at: 3190, offset: 10.4 }, { at: 3540, offset: 13.9 }];

test('piecewise: follows a shift that changes at every ad break', () => {
  const ref = reference(900);
  const r = alignPiecewise(ref, breaks(ref, PARTS));
  assert.equal(r.confident, true);
  assert.equal(r.segments.length, PARTS.length);
  r.segments.forEach((g, i) => assert.ok(Math.abs(g.offset - PARTS[i].offset) < 0.1, `${i}: ${g.offset}`));
  const fixed = retime(breaks(ref, PARTS), r);
  assert.ok(fixed.filter((c, i) => Math.abs(c.start - ref[i].start) < 0.1).length >= ref.length * 0.97);
});

test('piecewise: a reference read only around the playhead fixes that stretch', () => {
  const ref = reference(900);
  const part = ref.filter((c) => c.start >= 2200 && c.start < 2400);
  const r = alignPiecewise(part, breaks(ref, PARTS));
  assert.equal(r.confident, true);
  const fixed = retime(breaks(ref, PARTS), r);
  const near = ref.map((c, i) => i).filter((i) => ref[i].start >= 2200 && ref[i].start < 2400);
  assert.ok(near.every((i) => Math.abs(fixed[i].start - ref[i].start) < 0.1));
});

test('piecewise: a single shift stays one stretch, and a file already in sync is left alone', () => {
  const ref = reference(700);
  const one = alignPiecewise(ref, target(ref, 1, -3.2));
  assert.equal(one.segments.length, 1);
  assert.ok(Math.abs(one.offset - 3.2) < 0.05 && one.confident);
  const same = alignPiecewise(ref, target(ref));
  assert.ok(same.confident && same.segments.length === 1 && Math.abs(same.offset) < 0.05);
});

test('piecewise: subtitles of another episode are never synced', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const r = alignPiecewise(reference(700, seed), target(reference(650, seed + 100)));
    assert.equal(r.confident, false, `seed ${seed}: ${JSON.stringify(r.segments)}`);
  }
});

test('piecewise: a whole film in well under a second', () => {
  const ref = reference(1500), cues = breaks(ref, PARTS);
  const start = performance.now();
  alignPiecewise(ref, cues);
  assert.ok(performance.now() - start < 1000);
});
