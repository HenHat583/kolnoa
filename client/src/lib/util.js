import { useState } from 'react';

export const b64 = (obj) => {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const unb64 = (str) => {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0))));
};

export const fmtTime = (sec) => {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(s).padStart(2, '0')}`;
};

/** "20 min left", "1 h 5 min left". */
export const fmtLeft = (sec) => { const m = Math.max(1, Math.round(sec / 60)); return `${m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min ` : ''}` : `${m} min `}left`; };

// metahub serves the same art in several sizes; a picture that fills the screen wants the large one.
export const large = (url) => url?.replace('/background/medium/', '/background/large/');
/** A title's 16:9 art. Library items saved from a catalog may carry only a poster; IMDb ids have a backdrop at metahub. */
export const backdropOf = (m) => m.background || (/^tt\d+$/.test(m.id || m._id) ? `https://images.metahub.space/background/medium/${m.id || m._id}/img` : null);

export const fmtBytes = (n) => {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
};

// ISO 639-2/B codes that BCP47 doesn't know → their /T equivalents.
const B2T = { ger: 'deu', fre: 'fra', chi: 'zho', cze: 'ces', dut: 'nld', gre: 'ell', per: 'fas', rum: 'ron', alb: 'sqi', arm: 'hye', baq: 'eus', bur: 'mya', geo: 'kat', ice: 'isl', mac: 'mkd', mao: 'mri', may: 'msa', slo: 'slk', tib: 'bod', wel: 'cym', pob: 'pt-BR', scc: 'srp', scr: 'hrv', iw: 'he' };
const names = new Intl.DisplayNames(['en'], { type: 'language' });
export const langName = (code) => {
  if (!code) return 'Unknown';
  const c = String(code).toLowerCase();
  try { return names.of(B2T[c] || c) || code; } catch { return code; }
};
// One key per language for any spelling: 'he', 'heb', 'iw', 'he-IL', 'Hebrew' → 'hebrew' (a name isn't a code: it passes through).
const langKey = (code) => {
  const c = String(code || '').toLowerCase();
  return c && c !== 'und' ? String(langName((B2T[c] || c).split(/[-_]/)[0])).toLowerCase() : null;
};
export const sameLang = (a, b) => !!langKey(a) && langKey(a) === langKey(b);

export const LANGS = ['heb', 'eng', 'ara', 'rus', 'fre', 'ger', 'spa', 'ita', 'por', 'pob', 'jpn', 'kor', 'chi', 'tur', 'pol', 'dut', 'swe', 'nor', 'dan', 'fin', 'gre', 'hun', 'rum', 'cze', 'ukr', 'per', 'hin', 'tha', 'vie', 'ind'];

export const episodeLabel = (v) => (v && v.season != null ? `S${v.season}E${v.episode ?? v.number}` : '');

export const releasedOf = (v) => v.released || v.firstAired;

export const sortVideos = (videos = []) => [...videos].sort((a, b) =>
  (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0) || new Date(releasedOf(a) || 0) - new Date(releasedOf(b) || 0));

export const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const debounce = (fn, ms) => {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

// Picture mode, shared by both players and remembered: letterbox, crop to fill the screen, or stretch.
export const FITS = [['contain', 'Fit', 'The whole picture; black bars where its shape differs from the screen'], ['cover', 'Fill', 'Fills the screen; the edges are cropped'], ['fill', 'Stretch', 'Fills the screen; the picture is stretched']];
export function usePictureFit() {
  const [fit, setFit] = useState(() => { try { return localStorage.getItem('kolnoa:fit') || 'contain'; } catch { return 'contain'; } });
  const set = (f) => { setFit(f); try { localStorage.setItem('kolnoa:fit', f); } catch {} };
  return [fit, set, () => set(FITS[(FITS.findIndex(([k]) => k === fit) + 1) % FITS.length][0])];
}
