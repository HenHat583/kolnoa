import { createContext, useContext, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

// The page swap runs inside a view transition: the old page dissolves, the new one rises, and artwork that is on both
// (a card and the title page it opens) travels between its two places. Players are never part of one.
const subs = new Set();
const subscribe = (cb) => { subs.add(cb); return () => subs.delete(cb); };
let held = null;            // the address the old page still shows, while the browser takes its picture
let shown = location.hash;  // the address of the last page drawn
let art = null, last = null, named = null;
// The one element, besides the title page's own backdrop, that carries the travelling picture's name.
const name = (el) => { if (named) named.style.viewTransitionName = named.style.transition = ''; named = el; if (el) el.style.viewTransitionName = 'art'; };

const pathOf = (h) => h.replace(/^#\/?/, '').split('?')[0];
const alone = (p) => /^(player|profiles|tv\/watch)/.test(p);
const entryKey = () => window.navigation?.currentEntry?.key;

/** The artwork that opens into the next page (call right before the address changes). */
export const morphFrom = (el) => { art = el; };

// Back returns to the exact spot: how far down each page was, and how far along each of its rows.
const places = new Map();
let key = entryKey();
export function restorePlace() {
  const p = places.get(entryKey());
  scrollTo({ top: p?.y || 0, behavior: 'instant' });
  if (!p) return;
  const rows = () => document.querySelectorAll('.row-scroll').forEach((el, i) => el.scrollTo({ left: p.rows[i] || 0, behavior: 'instant' }));
  rows();
  setTimeout(() => { rows(); if (Math.abs(scrollY - p.y) > 4) scrollTo({ top: p.y, behavior: 'instant' }); }, 60); // rows that filled in a moment later
}

addEventListener('hashchange', () => {
  const from = pathOf(shown), to = pathOf(location.hash);
  if (!alone(from)) places.set(key, { y: scrollY, rows: [...document.querySelectorAll('.row-scroll')].map((el) => el.scrollLeft) });
  key = entryKey();
  const draw = () => { held = null; shown = location.hash; flushSync(() => subs.forEach((f) => f())); };
  const root = document.documentElement;
  name(null);
  delete root.dataset.swap;
  if (from === to || alone(from) || alone(to) || document.hidden || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { art = null; return draw(); }
  held = shown;
  name(art);
  art = null;
  const t = last = document.startViewTransition(() => {
    name(null);
    draw();
    // Back from a title: its picture returns to the card it came from, when that card is on screen.
    const card = from.startsWith('detail/') && document.querySelector(`.poster[href^="#/${from.split('/').slice(0, 3).join('/')}"] .poster-img > img`);
    const r = card && card.getBoundingClientRect();
    root.dataset.swap = ''; // the new page has a name of its own (styles.css): each keeps its place
    if (!r || r.top > innerHeight || r.bottom < 0 || r.left > innerWidth || r.right < 0) return;
    name(card);
    card.loading = 'eager';
    card.style.transition = 'none';
    card.classList.add('in');
    return Promise.race([card.decode().catch(() => {}), new Promise((f) => setTimeout(f, 200))]); // or it lands on an empty card
  });
  t.ready.catch(() => {}); // skipped when the next one starts: not an error
  t.finished.catch(() => {}).then(() => { if (last === t) { delete root.dataset.swap; name(null); } });
});

// The preview card plays the title in a real player before the address bar points at it: that player reads its query
// (and whether it is still the small, muted preview) from here.
export const PlayerRoute = createContext(null);
export const usePlayerRoute = () => useContext(PlayerRoute);

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => held ?? location.hash);
  const [path, qs = ''] = hash.replace(/^#\/?/, '').split('?');
  return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(qs), hash };
}

export const href = (parts, query) => {
  const q = query && new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '')).toString();
  return '#/' + parts.filter((p) => p != null).map(encodeURIComponent).join('/') + (q ? '?' + q : '');
};

export const go = (parts, query) => { location.hash = href(parts, query); };
