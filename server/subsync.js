// Lines a subtitle file up with the video by its timing alone: Hebrew files from addons are often a few seconds off
// (or timed for another frame rate), while the file's own embedded English subtitles are right. Finds scale * t + offset.
// Written by Codex (OpenAI) from a spec, reviewed here.
const SCALES = [1, 25 / 23.976, 23.976 / 25, 25 / 24, 24 / 25, 24 / 23.976, 23.976 / 24];
const BIN = 0.1;

function score(ref, target, scale, offset, tolerance) {
  let matched = 0, considered = 0, j = 0;
  const first = ref[0] - 5, last = ref.at(-1) + 5;
  for (const t of target) {
    const start = scale * t + offset;
    if (start < first || start > last) continue;
    considered++;
    while (j < ref.length && ref[j] < start - tolerance) j++;
    // Consume the earliest usable reference so no cue can count twice.
    if (j < ref.length && ref[j] <= start + tolerance) {
      matched++;
      j++;
    }
  }
  return { scale, offset, matched, considered };
}

function estimate(ref, target, scale, maxOffset, separation) {
  const radius = Math.ceil(maxOffset / BIN);
  const votes = new Uint32Array(2 * radius + 1);
  let lo = 0, hi = 0;
  for (const t of target) {
    const start = scale * t;
    // Sorted windows avoid visiting pairs that cannot vote.
    while (lo < ref.length && ref[lo] < start - maxOffset) lo++;
    if (hi < lo) hi = lo;
    while (hi < ref.length && ref[hi] <= start + maxOffset) hi++;
    for (let j = lo; j < hi; j++) votes[Math.round((ref[j] - start) / BIN) + radius]++;
  }

  const bins = [];
  // Keep a distant runner-up as well as the winning five-bin jitter window.
  for (let peak = 0; peak < 2; peak++) {
    let sum = 0, best = -1, bin = radius;
    for (let i = 0; i < votes.length + 2; i++) {
      if (i < votes.length) sum += votes[i];
      if (i >= 5) sum -= votes[i - 5];
      const center = i - 2;
      if (center < 0 || (peak && Math.abs(center - bins[0]) * BIN <= separation)) continue;
      if (sum > best || (sum === best && Math.abs(center - radius) < Math.abs(bin - radius))) {
        best = sum;
        bin = center;
      }
    }
    if (best >= 0) bins.push(bin);
  }

  return bins.map((bin) => {
    const offset = (bin - radius) * BIN;
    const deltas = [];
    let j = 0;
    for (const t of target) {
      const start = scale * t;
      while (j + 1 < ref.length && Math.abs(ref[j + 1] - start - offset) <= Math.abs(ref[j] - start - offset)) j++;
      if (Math.abs(ref[j] - start - offset) <= 0.5) deltas.push(ref[j] - start);
    }
    if (!deltas.length) return offset;
    deltas.sort((a, b) => a - b);
    const mid = Math.floor(deltas.length / 2);
    return deltas.length % 2 ? deltas[mid] : (deltas[mid - 1] + deltas[mid]) / 2;
  });
}

export function align(ref, target, opts = {}) {
  if (ref.length < 8 || target.length < 8) {
    return { scale: 1, offset: 0, matched: 0, considered: 0, identityMatched: 0, confident: false };
  }
  const r = ref.map((c) => c.start).sort((a, b) => a - b);
  const t = target.map((c) => c.start).sort((a, b) => a - b);
  const tolerance = opts.tolerance ?? 0.5;
  const separation = Math.max(1, 2 * tolerance);
  const identity = score(r, t, 1, 0, tolerance);
  const candidates = [identity];
  for (const scale of SCALES) {
    for (const offset of estimate(r, t, scale, opts.maxOffset ?? 600, separation)) {
      candidates.push(score(r, t, scale, offset, tolerance));
    }
  }
  const most = Math.max(...candidates.map((c) => c.matched));
  // Compare ties to the global best, so successive near ties cannot drift.
  const tied = candidates.filter((c) => c.matched >= most * 0.95);
  tied.sort((a, b) => (b.scale === 1) - (a.scale === 1) || Math.abs(a.offset) - Math.abs(b.offset) || b.matched - a.matched);
  const best = tied[0];
  const identityMatched = identity.matched;
  // Nearby scales can describe the same fit over a short reference. Compare
  // alternatives only when they move either end of its covered span by >1 s
  // (or two tolerances), so equivalent fits do not compete with each other.
  const runnerUp = Math.max(0, ...candidates.filter((c) => [r[0], r.at(-1)].some((start) =>
    Math.abs(c.scale * ((start - best.offset) / best.scale) + c.offset - start) > separation
  )).map((c) => c.matched));
  // 40% of the reference: translations often split or merge lines, so not every English cue has a Hebrew twin.
  const confident = best.matched >= Math.max(8, 0.4 * r.length)
    && best.matched >= runnerUp + Math.max(3, 0.2 * r.length)
    && ((best.scale === 1 && best.offset === 0) || best.matched >= identityMatched * 1.3 + 3);
  return { ...best, identityMatched, confident };
}

export function retime(cues, { scale, offset }) {
  return cues.map((c) => ({ ...c, start: Math.max(0, scale * c.start + offset), end: scale * c.end + offset }));
}
