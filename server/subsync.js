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

function estimate(ref, target, scale, maxOffset, separation, count = 2) {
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
  // Keep distant runners-up as well as the winning five-bin jitter window.
  for (let peak = 0; peak < count; peak++) {
    let sum = 0, best = -1, bin = radius;
    for (let i = 0; i < votes.length + 2; i++) {
      if (i < votes.length) sum += votes[i];
      if (i >= 5) sum -= votes[i - 5];
      const center = i - 2;
      if (center < 0 || bins.some((b) => Math.abs(center - b) * BIN <= separation)) continue;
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

// Different cuts of one episode (a recap, an ad break, a scene added or cut, a longer opening) need the shift to change
// partway, so a single shift lines up one stretch and leaves the rest off. This finds a run of shifts (with one frame-rate
// scale) that lines up the most lines, paying PENALTY lines for each change; a change only stands where enough lines back
// it. Reference cues may cover only parts of the video (what has been read so far): lines elsewhere keep the nearest shift.
const CHUNK = 40, PENALTY = 8, MIN_SEGMENT = 8;

export function alignPiecewise(ref, target, opts = {}) {
  const none = { scale: 1, offset: 0, segments: [{ from: 0, offset: 0, matched: 0, refCount: 0 }], matched: 0, identityMatched: 0, confident: false };
  if (ref.length < 8 || target.length < 8) return none;
  const r = ref.map((c) => c.start).sort((a, b) => a - b);
  const t = target.map((c) => c.start).sort((a, b) => a - b);
  const tol = opts.tolerance ?? 0.5, maxOffset = opts.maxOffset ?? 600, separation = Math.max(1, 2 * tol);
  const first = (x) => { let lo = 0, hi = r.length; while (lo < hi) { const m = (lo + hi) >> 1; if (r[m] < x) lo = m + 1; else hi = m; } return lo; };
  const hit = (s) => { const j = first(s - tol); return j < r.length && r[j] <= s + tol; };
  const count = (i0, i1, scale, offset) => { let n = 0; for (let i = i0; i <= i1; i++) n += hit(scale * t[i] + offset); return n; };
  // What a line is worth at a shift, against chance: a random shift meets the reference now and then (more often where it
  // is dense), so it earns nothing on average; a line that lands where no reference was read earns nothing either way.
  const gain = (s) => {
    const n = first(s + 30) - first(s - 30);
    if (!n) return 0;
    const p = Math.min(0.9, (n / 60) * 2 * tol);
    return hit(s) ? 1 - p : -p;
  };

  let best = null;
  for (const scale of SCALES) {
    // Candidate shifts: the strongest over the whole file and in every stretch of CHUNK lines (a short stretch with its
    // own shift is lost in the noise of the whole file's votes).
    const offs = [];
    const add = (o) => { if (!offs.some((x) => Math.abs(x - o) < 0.25)) offs.push(o); };
    for (const o of estimate(r, t, scale, maxOffset, separation, 3)) add(o);
    for (let i = 0; i < t.length; i += CHUNK / 2) for (const o of estimate(r, t.slice(i, i + CHUNK), scale, maxOffset, separation, 2)) add(o);
    // Viterbi over the lines in order, each scored by gain() at the shift of its state.
    const K = offs.length, N = t.length, back = new Int32Array(N * K);
    let dp = new Float64Array(K);
    for (let i = 0; i < N; i++) {
      let top = 0;
      for (let k = 1; k < K; k++) if (dp[k] > dp[top]) top = k;
      const next = new Float64Array(K);
      for (let k = 0; k < K; k++) {
        const stay = dp[k], change = dp[top] - PENALTY;
        back[i * K + k] = stay >= change ? k : top;
        next[k] = Math.max(stay, change) + gain(scale * t[i] + offs[k]);
      }
      dp = next;
    }
    let end = 0;
    for (let k = 1; k < K; k++) if (dp[k] > dp[end]) end = k;
    const states = new Int32Array(N);
    for (let i = N - 1, k = end; i >= 0; i--) { states[i] = k; k = back[i * K + k]; }
    const total = dp[end];
    if (!best || total > best.total + 2 || (scale === 1 && total >= best.total - 2)) best = { scale, total, offs, states };
  }

  const { scale, offs, states } = best;
  const runs = () => {
    const out = [];
    for (let i = 0; i < t.length; i++) {
      if (out.length && out.at(-1).k === states[i]) out.at(-1).i1 = i;
      else out.push({ k: states[i], i0: i, i1: i });
    }
    return out;
  };
  // Each stretch is judged on its own lines: it must fit a good share of the reference lines it spans, far above chance,
  // and clearly better than its neighbours' shifts or no shift at all (the largest also better than any other shift).
  const segs = runs();
  const largest = segs.reduce((a, g) => (g.i1 - g.i0 > a.i1 - a.i0 ? g : a));
  const judged = segs.map((g, i) => {
    const offset = offs[g.k], n = g.i1 - g.i0 + 1;
    const matched = count(g.i0, g.i1, scale, offset);
    const lo = scale * t[g.i0] + offset, hi = scale * t[g.i1] + offset;
    const refCount = first(hi + tol) - first(lo - tol);
    const p = Math.min(1, (refCount / Math.max(hi - lo, 30)) * 2 * tol), chance = n * p; // lines a random shift would still meet
    const isIdentity = scale === 1 && Math.abs(offset) <= tol; // already in sync, give or take a frame or two
    let rival = isIdentity ? 0 : count(g.i0, g.i1, 1, 0);
    const rivals = [segs[i - 1], segs[i + 1]].filter(Boolean).map((x) => offs[x.k]);
    if (g === largest) rivals.push(...offs.filter((o) => Math.abs(o - offset) > separation));
    for (const o of rivals) if (Math.abs(o - offset) > tol) rival = Math.max(rival, count(g.i0, g.i1, scale, o)); // a neighbour within tolerance is the same shift
    const strong = matched >= MIN_SEGMENT && matched >= 0.4 * refCount && matched >= chance + 4 * Math.sqrt(chance * (1 - p)) + 3 && matched >= rival + Math.max(3, (g === largest ? 0.2 : 0.1) * refCount);
    return { ...g, offset, matched, refCount, strong, chance, rival };
  });
  if (opts.debug) opts.debug(judged.map((g) => ({ from: (t[g.i0] / 60).toFixed(1), n: g.i1 - g.i0 + 1, off: g.offset.toFixed(2), m: g.matched, ref: g.refCount, chance: g.chance.toFixed(0), rival: g.rival, strong: g.strong })));
  // A change too few lines back is not trusted: those lines take the shift of the neighbour that fits them better
  // (the neighbours keep their own verdict, so one doubtful stretch cannot unravel the rest).
  const strongs = judged.filter((g) => g.strong);
  for (const w of judged) {
    if (w.strong || !strongs.length) continue;
    const nb = [judged.slice(0, judged.indexOf(w)).findLast((g) => g.strong), judged.slice(judged.indexOf(w) + 1).find((g) => g.strong)].filter(Boolean)
      .map((g) => ({ g, n: count(w.i0, w.i1, scale, offs[g.k]) })).sort((a, b) => b.n - a.n)[0].g;
    for (let j = w.i0; j <= w.i1; j++) states[j] = nb.k;
  }
  const final = runs().map((g) => {
    const offset = offs[g.k], matched = count(g.i0, g.i1, scale, offset);
    return { ...g, offset, matched, refCount: first(scale * t[g.i1] + offset + tol) - first(scale * t[g.i0] + offset - tol) };
  });
  const identityMatched = count(0, t.length - 1, 1, 0);
  const segments = final.map((g, i) => {
    // The fitted shift, refined to the median of its matched lines.
    const d = [];
    for (let j = g.i0; j <= g.i1; j++) {
      const s = scale * t[j] + g.offset, k = first(s - tol);
      if (k < r.length && r[k] <= s + tol) d.push(r[k] - scale * t[j]);
    }
    d.sort((a, b) => a - b);
    const offset = d.length ? (d.length % 2 ? d[d.length >> 1] : (d[d.length / 2 - 1] + d[d.length / 2]) / 2) : g.offset;
    return { from: i ? (t[g.i0 - 1] + t[g.i0]) / 2 : 0, offset: Math.round(offset * 1000) / 1000, matched: g.matched, refCount: g.refCount };
  });
  const main = segments.reduce((a, g) => (g.matched > a.matched ? g : a));
  const matched = segments.reduce((a, g) => a + g.matched, 0);
  // Picking the best stretches out of many shifts finds some by luck: the whole must still explain the reference it spans
  // (as one shift had to), and the stretches that stood on their own must carry most of it.
  const covered = first(scale * t.at(-1) + final.at(-1).offset + tol) - first(scale * t[0] + final[0].offset - tol);
  const confident = strongs.length > 0 && matched >= Math.max(MIN_SEGMENT, 0.4 * covered) && strongs.reduce((a, g) => a + g.matched, 0) >= 0.5 * matched;
  return { scale, offset: main.offset, segments, matched, identityMatched, confident };
}

export function retime(cues, { scale, offset, segments }) {
  const at = (s) => (segments ? (segments.findLast((g) => s >= g.from) ?? segments[0]).offset : offset);
  return cues.map((c) => { const o = at(c.start); return { ...c, start: Math.max(0, scale * c.start + o), end: scale * c.end + o }; });
}
