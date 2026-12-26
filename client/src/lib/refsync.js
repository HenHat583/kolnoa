// ---- reference subtitle timings for sync, kept per video and track (localStorage): starts read so far and the spans of
// the video they cover.
const REF = 'kolnoa.ref.';
export function refKey(stream, src, index) {
  const id = src.torrent ? `${src.torrent}/${stream?.fileIdx ?? ''}` : stream?.behaviorHints?.filename || (src.url || '').split('?')[0];
  let h = 5381;
  for (const ch of `${id}#${index}`) h = (Math.imul(h, 33) ^ ch.charCodeAt(0)) >>> 0;
  return REF + h.toString(36);
}
export function refLoad(key) {
  try { const v = JSON.parse(localStorage.getItem(key)); if (v?.starts && v?.spans) return v; } catch {}
  return { starts: [], spans: [] };
}
export function refSave(key, store) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...store, t: Date.now() }));
    const all = Object.keys(localStorage).filter((k) => k.startsWith(REF));
    if (all.length > 40) all.map((k) => [k, JSON.parse(localStorage.getItem(k))?.t || 0]).sort((a, b) => a[1] - b[1]).slice(0, all.length - 40).forEach(([k]) => localStorage.removeItem(k));
  } catch {} // full storage: sync still works, it just isn't remembered
}
export function refAdd(store, [a, b], cues) {
  const starts = new Set(store.starts.map((x) => Math.round(x * 20)));
  for (const c of cues) if (!starts.has(Math.round(c.start * 20))) store.starts.push(Math.round(c.start * 100) / 100);
  store.starts.sort((x, y) => x - y);
  const spans = [...store.spans, [a, b]].sort((x, y) => x[0] - y[0]), merged = [];
  for (const sp of spans) { if (merged.length && sp[0] <= merged.at(-1)[1] + 1) merged.at(-1)[1] = Math.max(merged.at(-1)[1], sp[1]); else merged.push([...sp]); }
  store.spans = merged;
}
// The next stretch of the video's own track to read, or null: where the playhead is if it has not been read; then any
// gap where the found shift changes (read sparsely, the change is somewhere in it); then ahead of the playhead.
export function nextRead(spans, pos, { win, ahead, step, end, boundaries = [] }) {
  if (pos >= end) return null;
  const at = (x) => spans.find(([a, b]) => x >= a - 1 && x < b);
  if (!at(pos)) return [Math.max(0, pos - 20), Math.min(end, Math.max(0, pos - 20) + win)];
  for (const b of boundaries) {
    if (b < pos - 60 || at(b)) continue;
    const before = spans.filter(([, e]) => e <= b).at(-1), after = spans.find(([a]) => a > b);
    const from = before ? before[1] : Math.max(0, b - win);
    return [from, Math.min(after ? after[0] : end, from + win)];
  }
  let frontier = at(pos)[1];
  for (const [a, b] of spans) if (a <= frontier + step && b > frontier) frontier = b;
  if (frontier >= pos + ahead || frontier >= end) return null;
  const from = frontier + step - win;
  return [from, Math.min(end, from + win)];
}
