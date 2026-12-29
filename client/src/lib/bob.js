// BobTV's Live TV drawing for the desktop (BobTV desktop LiveUi.kt / GuideGrid.kt, by the same author): logos on fields in their
// own colours, a logo alone for the guide's dark tiles, the colour a programme picture is remembered by. Canvas only.
export const C = { BG: '#07080C', FG: '#F4F5F8', FG2: '#E4E6EE', DIM: '#8C92A3', RED: '#E5323B', LATER: '#14161D', GONE: '#0D0F14', NOW: '#252934', HEAD: '#181B23', HOT_HEAD: '#2C303C', LINE: '#C9CDD8' };
export const FONT = 'Roboto, "Segoe UI", system-ui, sans-serif';

const two = (n) => String(n).padStart(2, '0');
export const clock = (ms) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
export const span = (p) => `${clock(p.s)} – ${clock(p.e)}`;
export const sized = (pic, w, h) => (pic ? `${pic}?dsth=${h}&dstw=${w}&srcmode=0&srcx=0&srcy=0&quality=80&type=1&srcw=1/1&srch=1/1` : '');
export const part = (p, t = Date.now()) => Math.max(0, Math.min(1, (t - p.s) / (p.e - p.s || 1)));

// ---- colours: [r, g, b, a] in 0..1
export const hex = (s, a = 1) => [parseInt(s.slice(1, 3), 16) / 255, parseInt(s.slice(3, 5), 16) / 255, parseInt(s.slice(5, 7), 16) / 255, a];
export const css = ([r, g, b, a = 1]) => `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${+a.toFixed(3)})`;
export const mix = (a, b, k) => (k <= 0 ? a : k >= 1 ? b : a.map((v, i) => v + (b[i] - v) * k));
export const fade = (c, k) => [c[0], c[1], c[2], c[3] * Math.max(0, Math.min(1, k))];
function hsv([r, g, b]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((h * 60 + 360) % 360) / 360, mx ? d / mx : 0, mx];
}
function fromHsv(h, s, v) { // h 0..360
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1), 1];
}
const light = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
/** [c] as a ground for white words: its hue, deep and calm. */
export function shade(c) {
  const [h, s0] = hsv(c), s = Math.min(s0 * 1.15, 0.62);
  const l = light(fromHsv(h * 360, s, 0.27));
  return fromHsv(h * 360, s, Math.max(0.2, Math.min(0.34, (0.27 * 0.18) / Math.max(0.05, l))));
}

function pixels(img, w, h) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const x = cv.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h);
  return { cv, x, d: x.getImageData(0, 0, w, h).data }; // throws when the picture isn't readable (no CORS)
}

/** The colour a picture is remembered by, as a ground. */
export function groundOf(img) {
  try {
    const { d } = pixels(img, 32, 32);
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const c = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255], [, s, v] = hsv(c), k = 0.08 + s * v;
      r += c[0] * k; g += c[1] * k; b += c[2] * k; n += k;
    }
    return shade([r / n, g / n, b / n, 1]);
  } catch { return hex(C.NOW); }
}

/** Loads a picture, readable when its host allows it; null when it doesn't load at all. */
const loaded = new Map();
export function loadImage(src) {
  if (!src) return Promise.resolve(null);
  if (!loaded.has(src)) loaded.set(src, new Promise((res) => {
    const plain = () => { const i = new Image(); i.referrerPolicy = 'no-referrer'; i.onload = () => res({ img: i, readable: false }); i.onerror = () => res(null); i.src = src; };
    const i = new Image(); i.crossOrigin = 'anonymous'; i.referrerPolicy = 'no-referrer';
    i.onload = () => res({ img: i, readable: true }); i.onerror = plain; i.src = src;
  }));
  return loaded.get(src);
}

// ---- logos (LiveUi.kt: ChannelLogo, Logos.make, bareLogo)
const DEEP = [hex('#262A36'), hex('#12141B')];
/** A logo and the field it stands on, in the logo's own colours. */
function make(img, readable) {
  const out = { img, whole: false, top: DEEP[0], bottom: DEEP[1], accent: null, ground: null };
  if (!readable) return out;
  let d;
  try { d = pixels(img, 24, 24).d; } catch { return out; }
  const at = (x, y) => { const i = (y * 24 + x) * 4; return [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, d[i + 3] / 255]; };
  const corners = [at(0, 0), at(23, 0), at(0, 23), at(23, 23)];
  const aspect = (img.naturalWidth || img.width) / (img.naturalHeight || img.height);
  if (corners.every((c) => c[3] > 0.94)) {
    const spread = (k) => Math.max(...corners.map((c) => c[k])) - Math.min(...corners.map((c) => c[k]));
    const one = Math.max(spread(0), spread(1), spread(2)) < 0.16;
    return { ...out, whole: one ? aspect >= 1.6 && aspect <= 1.95 : aspect >= 1.3 && aspect <= 2.3, top: corners[0], bottom: corners[0] };
  }
  let n = 0, r = 0, g = 0, b = 0;
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) { const c = at(x, y); if (c[3] > 0.5) { n++; r += c[0]; g += c[1]; b += c[2]; } }
  if (!n) return out;
  r /= n; g /= n; b /= n;
  if (0.3 * r + 0.59 * g + 0.11 * b < 0.42) return { ...out, top: hex('#F7F8FB'), bottom: hex('#D6DAE4') };
  const [h, s] = hsv([r, g, b]);
  return { ...out, top: fromHsv(h * 360, Math.min(1, s * 1.2), 0.34), bottom: fromHsv(h * 360, Math.min(1, s * 1.2), 0.11) };
}

/** A logo by itself, to stand on a dark ground: a plain background taken out, the empty edge cut off, dark letters that stood on nothing made light. */
function bare(img) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const sc = Math.min(1, 440 / Math.max(w, h)), W = Math.max(1, Math.round(w * sc)), H = Math.max(1, Math.round(h * sc));
  const { cv, x, d } = pixels(img, W, H);
  const px = new Uint8ClampedArray(d);
  const al = (i) => px[i * 4 + 3], rgb = (i) => [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
  const set = (i, a, r, g, b) => { px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = a; };
  const trimmed = () => {
    let l = W, t = H, r = -1, u = -1;
    for (let y = 0; y < H; y++) for (let x2 = 0; x2 < W; x2++) if (al(y * W + x2) > 24) { if (x2 < l) l = x2; if (x2 > r) r = x2; if (y < t) t = y; if (y > u) u = y; }
    if (r < l) return img;
    x.putImageData(new ImageData(px, W, H), 0, 0);
    const o = document.createElement('canvas'); o.width = r - l + 1; o.height = u - t + 1;
    o.getContext('2d').drawImage(cv, l, t, o.width, o.height, 0, 0, o.width, o.height);
    return o;
  };
  const N = W * H, corners = [0, W - 1, W * (H - 1), N - 1];
  if (corners.every((i) => al(i) > 240)) {
    if ([0, 1, 2].some((k) => Math.max(...corners.map((i) => rgb(i)[k])) - Math.min(...corners.map((i) => rgb(i)[k])) >= 40)) return img;
    const g = rgb(0), lightG = Math.max(...g) > 110;
    if (lightG && Math.min(...g) < 215) return img;
    const from = lightG ? 0.05 : 0.16;
    for (let i = 0; i < N; i++) {
      const c = rgb(i);
      let a = 0;
      for (let k = 0; k < 3; k++) a = Math.max(a, c[k] > g[k] ? (c[k] - g[k]) / (255 - g[k]) : lightG && c[k] < g[k] ? (g[k] - c[k]) / g[k] : 0);
      if (a <= from) { set(i, 0, 0, 0, 0); continue; }
      const own = Math.max(0, Math.min(1, (a - 0.3) / 0.4));
      const un = (k) => Math.max(0, Math.min(255, ((c[k] - g[k]) / a + g[k]) * (1 - own) + c[k] * own));
      set(i, ((a - from) / (1 - from)) * (1 - own) * 255 + own * 255, un(0), un(1), un(2));
    }
    if (!lightG) return trimmed();
  }
  // dark patches, one by one: what is around them decides
  const dark = (i) => al(i) > 60 && Math.max(...rgb(i)) < 122;
  const seen = new Uint8Array(N), patch = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (seen[s] || !dark(s)) continue;
    let n = 0, at = 0, open = 0, shut = 0;
    seen[s] = 1; patch[n++] = s;
    while (at < n) {
      const i = patch[at++];
      for (let dd = 0; dd < 4; dd++) {
        const nx = (i % W) + (dd === 0 ? 1 : dd === 1 ? -1 : 0), ny = ((i / W) | 0) + (dd === 2 ? 1 : dd === 3 ? -1 : 0);
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) { open++; continue; }
        const j = ny * W + nx;
        if (seen[j]) continue;
        if (dark(j)) { seen[j] = 1; patch[n++] = j; } else if (al(j) <= 60) open++; else shut++;
      }
    }
    if (open < shut) continue;
    for (let k = 0; k < n; k++) {
      const i = patch[k], [hh, ss] = hsv(rgb(i).map((v) => v / 255)), c = fromHsv(hh * 360, ss * 0.3, 0.97);
      set(i, al(i), c[0] * 255, c[1] * 255, c[2] * 255);
    }
  }
  // deep blues and reds get enough light to be seen
  for (let i = 0; i < N; i++) {
    if (al(i) < 8) continue;
    const c = rgb(i), hi = Math.max(...c);
    if (hi < 50 || hi - Math.min(...c) < hi * 0.35) continue;
    const l = (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) / 255;
    if (l >= 0.36) continue;
    const k = ((0.36 - l) / (1 - l)) * 0.9, up = (v) => v + (255 - v) * k;
    set(i, al(i), up(c[0]), up(c[1]), up(c[2]));
  }
  return trimmed();
}

const logos = new Map(), alone = new Map();
/** The logo on its field (the channel page, the player). */
export function logoOf(src) {
  if (!logos.has(src)) logos.set(src, loadImage(src).then((l) => l && make(l.img, l.readable)));
  return logos.get(src);
}
/** The logo alone, for the guide's dark tiles: with the colour it is known by. */
export function bareOf(src) {
  if (!alone.has(src)) alone.set(src, loadImage(src).then((l) => {
    if (!l) return null;
    if (!l.readable) return make(l.img, false);
    let c = l.img;
    try { c = bare(l.img); } catch {}
    const m = make(c, true);
    try {
      const { d } = pixels(c, 24, 24);
      const at = (x, y) => (y * 24 + x) * 4;
      if ([at(0, 0), at(23, 0), at(0, 23), at(23, 23)].every((i) => d[i + 3] / 255 > 0.94)) m.ground = m.top;
      let sx = 0, sy = 0, many = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 128) continue;
        const [h, s, v] = hsv([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]), k = s * v;
        if (k < 0.25) continue;
        many += k; sx += Math.cos(h * 2 * Math.PI) * k; sy += Math.sin(h * 2 * Math.PI) * k;
      }
      if (many > 12 && Math.hypot(sx, sy) > many * 0.35) m.accent = fromHsv(((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360, 0.8, 0.9);
    } catch {}
    return m;
  }));
  return alone.get(src);
}

const rr = (x, X, Y, w, h, r) => { x.beginPath(); x.roundRect ? x.roundRect(X, Y, w, h, r) : x.rect(X, Y, w, h); };
export { rr as roundRect };

/** A logo on its field (LiveUi.kt logo()): every logo covers about the same area, a whole picture fills a field of about its shape. */
export function drawLogo(x, l, X, Y, w, h, round) {
  const g = x.createLinearGradient(X, Y, X + w, Y + h);
  g.addColorStop(0, css(l?.top || DEEP[0])); g.addColorStop(1, css(l?.bottom || DEEP[1]));
  x.fillStyle = g; rr(x, X, Y, w, h, round); x.fill();
  const b = l?.img;
  if (!b) return;
  const bw = b.naturalWidth || b.width, bh = b.naturalHeight || b.height;
  const fills = l.whole && (w / h) / (bw / bh) >= 0.75 && (w / h) / (bw / bh) <= 1.33;
  const k = fills ? Math.max(w / bw, h / bh) : l.whole ? Math.min(w / bw, h / bh) : Math.min(Math.sqrt((w * h * 0.24) / (bw * bh)), (w * 0.74) / bw, (h * 0.62) / bh, 2.4);
  const lw = bw * k, lh = bh * k;
  x.save();
  if (fills) { rr(x, X, Y, w, h, round); x.clip(); }
  x.imageSmoothingQuality = 'high';
  x.drawImage(b, X + (w - lw) / 2, Y + (h - lh) / 2, lw, lh);
  x.restore();
}

/** The times the guide jumps to: now, tonight at nine and tomorrow at nine. */
export function guideTimes() {
  const nine = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(21, 0, 0, 0); return d.getTime(); };
  const tonight = nine(0);
  return [['Now', 0], ...(tonight > Date.now() ? [['Tonight', tonight]] : []), ['Tomorrow', nine(1)]];
}
