import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Icon, TitleLogo, useAddons, useLibrary } from './components.jsx';
import { getMeta, fetchAll } from './lib/addons.js';
import { getState } from './lib/store.js';
import { href, useRoute, morphFrom, PlayerRoute } from './lib/router.js';
import { fmtTime, episodeLabel, sortVideos, large } from './lib/util.js';
import Player, { isDebrid, sourceOf, playable, warmCheck } from './pages/Player.jsx';
import { rankStreams } from '../../server/rank.js';
import { nextEpisode, listOf } from './pages/Detail.jsx';

// ---- which card is open (one at a time). full: grown into the full-screen player, which owns `hash` then.
let cur = null;
const subs = new Set();
const emit = (v) => { cur = v; subs.forEach((f) => f()); };
export const usePreview = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => cur);
export const previewOwns = (hash) => !!cur?.full && cur.hash === hash;
/** Opens the card for a catalog item, growing out of `el` (the poster that was clicked). */
export const openPreview = (item, el) => emit({ type: item.type, id: item.id || item._id, item, el, on: location.hash, at: Date.now() });

const hasEpisodes = (meta) => meta.videos?.length > 0 && !(meta.videos.length === 1 && meta.videos[0].id === meta.id);
/** What Watch plays: the movie, or the episode in progress / up next (as the details page's Play button). */
export const videoOf = (meta, item) => (hasEpisodes(meta) ? nextEpisode(meta.videos, item)?.id
  : meta.behaviorHints?.defaultVideoId || (meta.videos?.length === 1 ? meta.videos[0].id : meta.id));

// ---- resting on a card for a moment asks for its details and sources and warms the first source up in the engine (a
// torrent starts finding peers), so the card / player opens on something already loading. Addon answers are cached
// (lib/addons.js) and the player reuses them.
const warmed = new Set();
export function prefetch(addons, item) {
  const type = item.type, id = item.id || item._id;
  if (!type || !id || id.startsWith('iptv:') || warmed.has(id)) return;
  warmed.add(id);
  getMeta(addons, type, id).then((meta) => {
    if (meta.background) new Image().src = meta.background;
    const videoId = videoOf(meta, getState().library[id]);
    let done = false;
    return fetchAll(addons, 'stream', type, videoId, null, ({ addon, res }) => {
      const s = !done && res?.streams?.find((x) => x.url || x.infoHash);
      if (!s) return;
      done = true;
      // Wait for ranking before resolving debrid links. The player checks its pick and two backups.
      if (isDebrid({ ...s, _addonName: addon.manifest.name })) return;
      const src = sourceOf(s);
      if (src.url) fetch('/api/alive?' + new URLSearchParams({ url: src.url, ...(src.headers ? { h: JSON.stringify(src.headers) } : {}) })).catch(() => {});
    });
  }).catch(() => warmed.delete(id));
}

// ---- Home: the titles on screen get their sources ready in the background — addon streams (cached by lib/addons.js), the
// automatic pick (server/rank.js, RD scoring) and the engine's check of it (debrid link resolved, error clip caught, first
// bytes in), held for the player — so the card and Watch start at once. Bounded: only tiles in view (after 0.7 s), two at
// a time, a tile scrolled away leaves the queue, each title once per 10 minutes. Streams only: no subtitle addon is asked.
const homeQueue = new Map(), homeDone = new Map();
let homeRunning = 0;
export function homeSee(addons, item, video) {
  const type = item.type, id = item.id || item._id;
  if (!type || !id || id.startsWith('iptv:') || type === 'tv' || type === 'channel') return;
  if (Date.now() - (homeDone.get(id) || 0) < 600000 || homeQueue.has(id)) return;
  homeQueue.set(id, { addons, type, id, video });
  homePump();
}
export const homeGone = (item) => homeQueue.delete(item.id || item._id);
function homePump() {
  while (homeRunning < 2 && homeQueue.size) {
    const [id, job] = homeQueue.entries().next().value;
    homeQueue.delete(id);
    homeDone.set(id, Date.now());
    homeRunning++;
    warmTitle(job).catch(() => homeDone.delete(id)).finally(() => { homeRunning--; homePump(); });
  }
}
async function warmTitle({ addons, type, id, video }) {
  const videoId = video || videoOf(await getMeta(addons, type, id), getState().library[id]);
  if (!videoId) return;
  const got = [];
  await fetchAll(addons, 'stream', type, videoId, null, ({ addon, res }) => {
    if (!res?.streams) return;
    const o = addons.indexOf(addon);
    got.push(...res.streams.filter(playable).map((x, i) => ({ ...x, _addon: addon.transportUrl, _addonName: addon.manifest.name, _o: o, _i: i })));
  });
  const pick = rankStreams(got.sort((a, b) => a._o - b._o || a._i - b._i), { maxRes: getState().settings?.maxQuality || 0 })[0];
  if (pick?.url) await warmCheck(pick); // (a torrent pick is not started for a tile that may never be opened)
}

/** Mounted once by the app shell, so the player inside a card survives the card growing into the full-screen player. */
export function PreviewHost() {
  const p = usePreview();
  const { hash } = useRoute();
  // Back from the full-screen player, or on to another page, closes the card (in the same frame the page changes).
  useLayoutEffect(() => { if (p && hash !== (p.full ? p.hash : p.on)) emit(null); }, [hash]);
  return p ? <PreviewCard key={p.at} p={p} /> : null;
}

const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// How to draw box `f` exactly over box `r`: scaled to cover it, clipped to its shape and corners. The card grows out of the
// poster this way, and the picture in the card grows into the whole screen.
function over(r, f, radius) {
  const k = Math.max(r.width / f.width, r.height / f.height);
  const x = Math.max(0, (f.width - r.width / k) / 2), y = Math.max(0, (f.height - r.height / k) / 2);
  return {
    frame: { transform: `translate(${r.left + r.width / 2 - (f.left + f.width / 2)}px, ${r.top + r.height / 2 - (f.top + f.height / 2)}px) scale(${k})`, clipPath: `inset(${y}px ${x}px round ${radius / k}px)` },
    seen: { left: x + 'px', top: y + 'px', width: f.width - 2 * x + 'px', height: f.height - 2 * y + 'px' }, // (a picture does not stretch between left and right)
    fill: Math.max((f.width + 320) / (f.width - 2 * x), (f.height + 320) / (f.height - 2 * y)), // from there up to all of f and the 160 px of shadow around it
  };
}

// Watch: the card is already the full-screen player (same <video>, still playing). It starts drawn over the card's picture
// and opens out to the screen while the room around goes dark.
function portal(el, r) {
  if (!r) return;
  if (still()) { const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 }); return () => fade.cancel(); }
  el.animate([over(r, el.getBoundingClientRect(), 20).frame, { transform: 'none', clipPath: 'inset(0px 0px round 0px)' }], { duration: 480, easing: token('--spring-slow') });
  el.parentElement?.animate([{ backgroundColor: 'rgba(6,7,9,.72)' }, { backgroundColor: '#000' }], { duration: 380, easing: 'ease-out' });
}

function PreviewCard({ p }) {
  const addons = useAddons();
  const library = useLibrary();
  const [meta, setMeta] = useState(null);
  const [err, setErr] = useState(null);
  const [panel, setPanel] = useState(null);
  const card = useRef(), watchBtn = useRef(), before = useRef(null), closing = useRef(false);
  useEffect(() => { getMeta(addons, p.type, p.id).then(setMeta, setErr); }, []);

  // Open: the poster itself lifts off its row and unfolds into the card; close folds it back into its place.
  const tile = () => { const t = p.el?.isConnected && (p.el.querySelector('.poster-img') || p.el); const b = t && t.getBoundingClientRect(); return b?.width ? b : null; };
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    if (p.full) return portal(el, before.current);
    // Straight into its final shape: a fade and a small scale, never the poster's tall shape morphing into the wide card.
    if (still()) return;
    el.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: token('--spring-slow') });
    const r = tile();
    if (r) p.el.dataset.away = '';
    return () => { delete p.el?.dataset.away; };
  }, [p.full]);
  useEffect(() => { if (!p.full) setTimeout(() => watchBtn.current?.focus({ preventScroll: true }), 60); }, [!!meta, p.full]);

  const close = () => {
    if (closing.current || p.full) return;
    closing.current = true;
    const el = card.current;
    const a = el.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], { duration: 180, easing: token('--ease-move'), fill: 'forwards' });
    el.parentElement.animate([{ backgroundColor: 'transparent' }], { duration: 200, fill: 'forwards' });
    a.finished.then(() => emit(null));
    p.el?.focus?.({ preventScroll: true }); // the remote comes back to the poster
  };
  useEffect(() => {
    if (p.full) return;
    const on = (e) => { if (['Escape', 'Backspace', 'GoBack', 'BrowserBack'].includes(e.key) && e.target.tagName !== 'INPUT') { e.preventDefault(); e.stopPropagation(); close(); } };
    addEventListener('keydown', on, true);
    return () => removeEventListener('keydown', on, true);
  }, [p.full]);

  const item = library[p.id];
  // Fixed for this card: progress saved while it plays must not move it on to the next episode mid-play.
  const pin = useRef(null);
  if (meta && !pin.current) pin.current = videoOf(meta, item);
  const videoId = pin.current;
  // The card open: its Hebrew is translated ahead by the engine when no addon has Hebrew for it (like its sources).
  useEffect(() => {
    if (!videoId || !/^(he|heb|iw)$/i.test(getState().settings?.subtitlesLanguage || '')) return;
    fetch('/api/subtitles/translate/warm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: p.type, id: videoId, title: meta?.name }) }).catch(() => {});
  }, [videoId]);
  const query = useMemo(() => videoId && new URLSearchParams({ type: p.type, id: p.id, video: videoId }), [videoId]);
  const target = videoId && href(['player'], { type: p.type, id: p.id, video: videoId });
  const ep = meta && hasEpisodes(meta) ? sortVideos(meta.videos).find((v) => v.id === videoId) : null;
  const resume = item?.state.video_id === videoId && item.state.timeOffset > 0 ? item.state.timeOffset : 0;
  const genres = meta ? (listOf(meta, 'genres', 'Genres').length ? listOf(meta, 'genres', 'Genres') : meta.genre || []) : [];
  const cast = meta ? listOf(meta, 'cast', 'Cast') : [];
  const bg = meta?.background || p.item.background || p.item.poster;

  // Watch: the card becomes the player, which is already playing (muted in the card, from the resume point).
  const watch = (withPanel) => {
    if (!target) return;
    before.current = card.current.querySelector('.pv-media').getBoundingClientRect();
    setPanel(withPanel ? (ep ? 'episodes' : 'about') : null);
    emit({ ...p, full: true, hash: target });
    location.hash = target;
  };
  const browse = () => {
    closing.current = true;
    morphFrom(card.current.querySelector('.pv-media'));
    location.hash = href(['detail', p.type, p.id]);
  };

  return (
    <div className={'modal pv' + (p.full ? ' full' : '')} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={card} className="pv-card" role="dialog" aria-modal="true" aria-label={meta?.name || p.item.name}>
        <div className="pv-media">
          {bg && <img className="pv-bg" src={large(bg)} alt="" />}{/* until the title's first frame: never an empty black box */}
          {query && (
            <PlayerRoute.Provider value={{ query, preview: !p.full, panel }}>
              <Player />
            </PlayerRoute.Provider>
          )}
          {!p.full && <>
            <div className="pv-fade" />
            <button className="pv-hit" tabIndex={-1} aria-label="Watch with the episode list" onClick={() => watch(true)} />
            <button className="icon-btn pv-close" onClick={close} aria-label="Close"><Icon name="x" /></button>
          </>}
        </div>
        {!p.full && (
          <div className="pv-body">
            <TitleLogo src={(meta || p.item).logo} name={meta?.name || p.item.name} className="pv-logo" tag="h2" />
            {meta ? <>
              <div className="meta-line">
                {meta.imdbRating && <span className="rating"><Icon name="star" size={14} />{meta.imdbRating}</span>}
                {[meta.releaseInfo, meta.runtime, genres.slice(0, 3).join(', ')].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
              </div>
              {ep && <p className="pv-ep"><b>{episodeLabel(ep)}</b> {ep.title || ep.name}{ep.overview || ep.description ? <span> {ep.overview || ep.description}</span> : null}</p>}
              {meta.description && <p className="pv-desc">{meta.description}</p>}
              {cast.length > 0 && <p className="pv-cast"><span>Starring</span> {cast.slice(0, 4).join(', ')}</p>}
            </> : err ? <p className="error small">{err.message}</p> : <div className="pv-skel"><i /><i /><i /></div>}
            <div className="actions">
              <button ref={watchBtn} className="btn primary big" onClick={() => watch(false)} aria-disabled={!target}>
                <Icon name="play" size={20} />{resume ? `Resume${ep ? ' ' + episodeLabel(ep) : ''} · ${fmtTime(resume)}` : `Watch${ep ? ' ' + episodeLabel(ep) : ''}`}
              </button>
              <button className="btn big" onClick={browse}><Icon name="info" size={18} />Browse</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
