import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Icon, useAddons, useLibrary } from './components.jsx';
import { getMeta, fetchAll } from './lib/addons.js';
import { getState } from './lib/store.js';
import { href, useRoute, PlayerRoute } from './lib/router.js';
import { fmtTime, episodeLabel, sortVideos } from './lib/util.js';
import Player, { sourceOf } from './pages/Player.jsx';
import { nextEpisode, listOf } from './pages/Detail.jsx';

// ---- which card is open (one at a time). full: grown into the full-screen player, which owns `hash` then.
let cur = null;
const subs = new Set();
const emit = (v) => { cur = v; subs.forEach((f) => f()); };
export const usePreview = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => cur);
export const previewOwns = (hash) => !!cur?.full && cur.hash === hash;
/** Opens the card for a catalog item, growing out of `el` (the poster that was clicked). */
export const openPreview = (item, el) => emit({ type: item.type, id: item.id || item._id, item, el, rect: el?.getBoundingClientRect(), at: Date.now() });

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
    return fetchAll(addons, 'stream', type, videoId, null, ({ res }) => {
      const s = !done && res?.streams?.find((x) => x.url || x.infoHash);
      if (!s) return;
      done = true;
      const src = sourceOf(s);
      if (src.url) fetch('/api/alive?' + new URLSearchParams({ url: src.url, ...(src.headers ? { h: JSON.stringify(src.headers) } : {}) })).catch(() => {});
    });
  }).catch(() => warmed.delete(id));
}

/** Mounted once by the app shell, so the player inside a card survives the card growing into the full-screen player. */
export function PreviewHost() {
  const p = usePreview();
  const { hash } = useRoute();
  // Back from the full-screen player (or any other way out) closes the card.
  useEffect(() => { if (p?.full && hash !== p.hash) emit(null); }, [hash]);
  return p ? <PreviewCard key={p.at} p={p} /> : null;
}

const EASE = 'cubic-bezier(.2,.9,.25,1)';
// The transform that puts box `f` where `r` is (centre to centre, uniform scale): like an app folder opening from its icon.
const from = (r, f) => `translate(${r.left + r.width / 2 - (f.left + f.width / 2)}px, ${r.top + r.height / 2 - (f.top + f.height / 2)}px) scale(${r.width / f.width})`;

// Watch: the small picture that is playing in the card grows into the whole screen, like stepping through a portal. The
// card is already the full-screen player (same <video>, still playing); it starts drawn exactly over the card's picture,
// clipped to it with the card's rounded corners, and opens out to the screen while the room around goes dark.
const PORTAL_EASE = 'cubic-bezier(.32,.72,0,1)', PORTAL_MS = 520;
function portal(el, r) {
  if (!r) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE });
    return () => fade.cancel();
  }
  const f = el.getBoundingClientRect();
  const k = Math.max(r.width / f.width, r.height / f.height); // covers the card's picture...
  const ix = Math.max(0, (f.width - r.width / k) / 2), iy = Math.max(0, (f.height - r.height / k) / 2); // ...clipped to it
  el.animate([
    { transform: `translate(${r.left + r.width / 2 - (f.left + f.width / 2)}px, ${r.top + r.height / 2 - (f.top + f.height / 2)}px) scale(${k})`, clipPath: `inset(${iy}px ${ix}px round ${18 / k}px)` },
    { transform: 'none', clipPath: 'inset(0px 0px round 0px)' },
  ], { duration: PORTAL_MS, easing: PORTAL_EASE });
  el.parentElement?.animate([{ backgroundColor: 'rgba(5,5,8,.6)' }, { backgroundColor: '#000' }], { duration: PORTAL_MS * 0.8, easing: 'ease-out' });
}

function PreviewCard({ p }) {
  const addons = useAddons();
  const library = useLibrary();
  const [meta, setMeta] = useState(null);
  const [err, setErr] = useState(null);
  const [panel, setPanel] = useState(null);
  const card = useRef(), watchBtn = useRef(), before = useRef(null), closing = useRef(false);
  useEffect(() => { getMeta(addons, p.type, p.id).then(setMeta, setErr); }, []);

  // Open: grow out of the poster. Watch: the portal (portal()).
  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    if (p.full) return portal(el, before.current);
    const r = p.rect;
    if (!r) return;
    el.animate([{ transform: from(r, el.getBoundingClientRect()), opacity: 0.3, borderRadius: '20px' }, { transform: 'none', opacity: 1 }], { duration: 460, easing: EASE });
  }, [p.full]);
  useEffect(() => { if (!p.full) setTimeout(() => watchBtn.current?.focus({ preventScroll: true }), 60); }, [!!meta, p.full]);

  const close = () => {
    if (closing.current || p.full) return;
    closing.current = true;
    const el = card.current, r = p.rect;
    const a = r ? el.animate([{ transform: 'none', opacity: 1 }, { transform: from(r, el.getBoundingClientRect()), opacity: 0 }], { duration: 300, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' })
      : el.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.96)' }], { duration: 200, fill: 'forwards' });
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
    const el = card.current;
    closing.current = true;
    el.animate([{ transform: 'none' }, { transform: 'scale(1.04)', opacity: 0 }], { duration: 240, easing: EASE, fill: 'forwards' })
      .finished.then(() => { location.hash = href(['detail', p.type, p.id]); emit(null); });
  };

  return (
    <div className={'modal pv' + (p.full ? ' full' : '')} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={card} className="pv-card" role="dialog" aria-modal="true" aria-label={meta?.name || p.item.name}>
        <div className="pv-media">
          {bg && <img className="pv-bg" src={bg} alt="" />}{/* until the title's first frame: never an empty black box */}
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
            {meta?.logo ? <img className="pv-logo" src={meta.logo} alt={meta.name} /> : <h2>{meta?.name || p.item.name}</h2>}
            {meta ? <>
              <div className="meta-line">
                {meta.releaseInfo && <span>{meta.releaseInfo}</span>}
                {meta.runtime && <span>{meta.runtime}</span>}
                {meta.imdbRating && <span className="rating"><Icon name="star" size={14} /> {meta.imdbRating}</span>}
                {genres.slice(0, 3).map((g) => <span key={g}>{g}</span>)}
              </div>
              {ep && <p className="pv-ep"><b>{episodeLabel(ep)}</b> {ep.title || ep.name}{ep.overview || ep.description ? <span> — {ep.overview || ep.description}</span> : null}</p>}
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
