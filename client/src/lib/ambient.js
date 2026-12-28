// Room light: whatever artwork the user is on (focused poster, featured title, detail page) tints the whole screen.
// The <Ambient> layer blurs the art itself; --glow carries its dominant colour where the art itself is not shown.
import { useSyncExternalStore } from 'react';

let art = null;
let timer = 0;
const subs = new Set();
const colors = new Map(); // url -> "r, g, b" | null (art that can't be read: no CORS)

/** Points the room light at a piece of artwork. Rapid changes (sweeping along a row) settle before the light moves. */
export function setAmbient(url) {
  if (!url || url === art) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    art = url;
    subs.forEach((f) => f());
    glowOf(url).then((c) => { if (art === url && c) document.documentElement.style.setProperty('--glow', c); });
  }, 160);
}

/** Light the room in a plain colour (a profile's colour on the profile screen). */
export function setGlowHex(hex) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex || '');
  if (m) document.documentElement.style.setProperty('--glow', m.slice(1).map((x) => parseInt(x, 16)).join(', '));
}

export const useAmbient = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => art);

/** Average colour of the art, pushed to a lit, saturated version so it reads as light rather than mud. */
function glowOf(url) {
  if (colors.has(url)) return Promise.resolve(colors.get(url));
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      let c = null;
      try {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 12;
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, 12, 12);
        const d = g.getImageData(0, 0, 12, 12).data;
        let r = 0, gr = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const w = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) + 8; // favour coloured pixels over greys
          r += d[i] * w; gr += d[i + 1] * w; b += d[i + 2] * w; n += w;
        }
        c = lit(r / n, gr / n, b / n);
      } catch { /* tainted canvas: no CORS on this host */ }
      colors.set(url, c);
      resolve(c);
    };
    img.onerror = () => { colors.set(url, null); resolve(null); };
    img.src = url;
  });
}

/** How a logo survives a dark room: 'ink' when it is all dark lettering (turned light), 'plate' when only part of it is
 * (it gets a light plate), '' when it is fine. `img` must be CORS-readable. */
export function inkOf(img) {
  try {
    const cv = document.createElement('canvas');
    cv.width = 48; cv.height = 24;
    const g = cv.getContext('2d');
    g.drawImage(img, 0, 0, 48, 24);
    const d = g.getImageData(0, 0, 48, 24).data;
    let n = 0, dark = 0, bright = 0;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255, l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      n += a;
      if (l > 100) bright += a; else if (a > 0.5 && l < 60) dark++;
    }
    if (!n || n > 48 * 24 * 0.8) return ''; // a picture with a background of its own
    return bright / n < 0.03 && dark / n > 0.5 ? 'ink' : dark / n > 0.3 ? 'plate' : '';
  } catch { return ''; }
}

function lit(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max - min < 10) return '170, 170, 190'; // greyscale art: soft white light
  const k = 235 / max; // brighten to near full value
  const mid = (max + min) / 2;
  const sat = (v) => Math.round(Math.min(255, Math.max(0, (mid + (v - mid) * 1.35) * k))); // and push saturation a little
  return `${sat(r)}, ${sat(g)}, ${sat(b)}`;
}
