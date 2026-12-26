import { useEffect, useRef, useState } from 'react';
import { href, useRoute, go } from './lib/router.js';
import { useStore, currentProfile } from './lib/store.js';
import { useNotifications } from './lib/series.js';
import { episodeLabel } from './lib/util.js';
import { setAmbient, useAmbient } from './lib/ambient.js';
import { openPreview, prefetch } from './Preview.jsx';

const P = {
  home: <path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  discover: <><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /></>,
  library: <path d="M6 3h12v18l-6-4-6 4z" />,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  addons: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><path d="M16.5 13v7M13 16.5h7" /></>,
  settings: <><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" /></>,
  bell: <><path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  play: <path d="M7 4.5v15l13-7.5z" fill="currentColor" />,
  pause: <><rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" /><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" /></>,
  back: <path d="M15 18l-6-6 6-6" />,
  forward: <path d="M9 18l6-6-6-6" />,
  volume: <><path d="M11 5L6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></>,
  mute: <><path d="M11 5L6 9H3v6h3l5 4z" /><path d="M16 9l5 6M21 9l-5 6" /></>,
  fullscreen: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  subtitles: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 15h4M13 15h4M7 11h2M11 11h6" /></>,
  audio: <><path d="M4 15v-3a8 8 0 0 1 16 0v3" /><rect x="3" y="14" width="4" height="6" rx="1.5" /><rect x="17" y="14" width="4" height="6" rx="1.5" /></>,
  next: <><path d="M5 4.5v15l11-7.5z" fill="currentColor" /><path d="M19 5v14" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  star: <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z" fill="currentColor" stroke="none" />,
  speed: <><path d="M4 18a8 8 0 1 1 16 0" /><path d="M12 18l4-6" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></>,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  up: <path d="M6 15l6-6 6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></>,
  film: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></>,
  rec: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" fill="currentColor" /></>,
  tv: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M8 2l4 4 4-4" /></>,
  rewind: <path d="M11 6l-7 6 7 6zM20 6l-7 6 7 6z" fill="currentColor" />,
  back10: <><path d="M4.5 13a8 8 0 1 0 2.3-6.2" /><path d="M6.5 2.8v4.4h4.4" /><text x="12.6" y="16.4" fontSize="7.4" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">10</text></>,
  fwd10: <><path d="M19.5 13a8 8 0 1 1-2.3-6.2" /><path d="M17.5 2.8v4.4h-4.4" /><text x="11.4" y="16.4" fontSize="7.4" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">10</text></>,
  contain: <><rect x="2" y="5" width="20" height="14" rx="2" /><rect x="6.5" y="8.5" width="11" height="7" rx="1" fill="currentColor" stroke="none" opacity=".55" /></>,
  cover: <><rect x="2" y="5" width="20" height="14" rx="2" /><rect x="2" y="5" width="20" height="14" rx="2" fill="currentColor" stroke="none" opacity=".55" /><path d="M5 2.5h-2.5v2.5M19 2.5h2.5v2.5M5 21.5h-2.5v-2.5M19 21.5h2.5v-2.5" /></>,
  fill: <><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M6 12h12M6 12l2.4-2.4M6 12l2.4 2.4M18 12l-2.4-2.4M18 12l-2.4 2.4" /></>,
  ffwd: <path d="M13 6l7 6-7 6zM4 6l7 6-7 6z" fill="currentColor" />,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h0M4 12h0M4 18h0" />,
  swap: <path d="M4 8h14l-4-4M20 16H6l4 4" />,
};

export const Icon = ({ name, size = 22, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>{P[name]}</svg>
);

export const Spinner = ({ label }) => (
  <div className="spinner-wrap"><div className="spinner" />{label && <span>{label}</span>}</div>
);

export const Empty = ({ icon = 'film', title, children }) => (
  <div className="empty"><Icon name={icon} size={40} /><h3>{title}</h3>{children && <p>{children}</p>}</div>
);

const NAV = [
  ['', 'home', 'Board'], ['tv', 'tv', 'Live TV'], ['recordings', 'rec', 'Recordings'], ['discover', 'discover', 'Discover'], ['library', 'library', 'Library'],
  ['calendar', 'calendar', 'Calendar'], ['addons', 'addons', 'Addons'], ['settings', 'settings', 'Settings'],
];

export function NavBar() {
  const { parts } = useRoute();
  const cur = parts[0] || '';
  const update = useStore((s) => ['available', 'downloading', 'ready'].includes(s.server.update?.status));
  return (
    <nav className="nav">
      <a className="logo" href="#/" aria-label="Kolnoa home"><span>K</span></a>
      {NAV.map(([path, icon, label]) => (
        <a key={label} href={'#/' + path} className={'nav-item' + (cur === path ? ' active' : '')}>
          <Icon name={icon} /><span>{label}</span>
          {update && label === 'Settings' && <i className="dot" title="Update available" />}
        </a>
      ))}
      <ProfileButton />
    </nav>
  );
}

function ProfileButton() {
  const p = useStore(() => currentProfile());
  if (!p) return null;
  return (
    <a className="nav-item profile-btn" href="#/profiles" title="Switch profile">
      <span className="avatar mini" style={{ background: p.color }}>{p.avatar}</span><span>{p.name}</span>
    </a>
  );
}

export function TopBar() {
  const { parts, query } = useRoute();
  const [q, setQ] = useState(parts[0] === 'search' ? query.get('q') || '' : '');
  useEffect(() => { if (parts[0] === 'search') setQ(query.get('q') || ''); }, [parts[0], query.get('q')]);
  return (
    <header className="topbar">
      <form className="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) go(['search'], { q: q.trim() }); }}>
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search movies & series" aria-label="Search" />
      </form>
      <Notifications />
    </header>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const { items, unread, markRead } = useNotifications();
  const ref = useRef();
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="notif" ref={ref}>
      <button className="icon-btn" aria-label="Notifications" onClick={() => { setOpen(!open); if (!open) markRead(); }}>
        <Icon name="bell" />{unread > 0 && <span className="badge">{unread}</span>}
      </button>
      {open && (
        <div className="popover notif-list">
          <h4>New episodes</h4>
          {items.length === 0 && <p className="muted">Nothing new from series in your library.</p>}
          {items.map(({ item, video }) => (
            <a key={video.id} href={href(['detail', item.type, item._id, video.id])} onClick={() => setOpen(false)} className="notif-row">
              <img src={video.thumbnail || item.poster} alt="" loading="lazy" />
              <div><b>{item.name}</b><span>{episodeLabel(video)} · {video.title || video.name}</span><small>{new Date(video.released || video.firstAired).toLocaleDateString()}</small></div>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function Poster({ item, progress, onDismiss, to }) {
  const [broken, setBroken] = useState(false);
  const shape = item.posterShape || 'poster';
  const id = item.id || item._id;
  const link = to || (id.startsWith('iptv:c:') ? href(['tv', 'watch'], { ch: id.slice(7) }) : href(['detail', item.type, id]));
  const addons = useAddons();
  const rest = useRef();
  const card = !to && !id.startsWith('iptv:'); // catalog titles open the preview card; channels and given links go straight there
  // Resting on it for 3 s: its details and sources are fetched and the first source warmed up, ready for the card.
  const enter = () => { setAmbient(item.background || item.poster); clearTimeout(rest.current); if (card) rest.current = setTimeout(() => prefetch(addons, item), 3000); };
  const leave = () => clearTimeout(rest.current);
  const open = (e) => { if (!card || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); prefetch(addons, item); openPreview(item, e.currentTarget); };
  return (
    <a className={`poster ${shape}`} href={link} title={item.name} onMouseEnter={enter} onFocus={enter} onMouseLeave={leave} onBlur={leave} onClick={open}>
      <div className="poster-img">
        {item.poster && !broken
          ? <img src={item.poster} alt="" loading="lazy" onError={() => setBroken(true)} />
          : <div className="poster-fallback"><span>{item.name}</span></div>}
        {progress > 0 && <div className="progress"><i style={{ width: `${Math.min(100, progress * 100)}%` }} /></div>}
        {onDismiss && (
          <button className="dismiss" aria-label="Remove from continue watching" onClick={(e) => { e.preventDefault(); onDismiss(); }}><Icon name="x" size={16} /></button>
        )}
        <div className="poster-play"><Icon name="play" size={28} /></div>
      </div>
      <div className="poster-title">{item.name}</div>
      {item.subtitle && <div className="poster-sub">{item.subtitle}</div>}
    </a>
  );
}

export function Row({ title, kind, seeAll, items, loading, error, children }) {
  const ref = useRef();
  const [edges, setEdges] = useState({ start: true, end: false });
  const measure = () => { const el = ref.current; if (el) setEdges({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 }); };
  useEffect(measure, [loading, items?.length, children]);
  const page = (dir) => ref.current?.scrollBy({ left: dir * (ref.current.clientWidth - 120), behavior: 'smooth' });
  return (
    <section className="row">
      <div className="row-head">
        <h2>{title}{kind && <span className="row-kind">{kind}</span>}</h2>
        {seeAll && <a href={seeAll} className="see-all">See all <Icon name="forward" size={16} /></a>}
      </div>
      {error ? <p className="muted small">{error}</p> : (
        <div className="row-track">
          {!edges.start && <button className="row-arrow prev" tabIndex={-1} aria-label="Scroll back" onClick={() => page(-1)}><Icon name="back" size={26} /></button>}
          <div className="row-scroll" ref={ref} onScroll={measure}>
            {loading ? Array.from({ length: 9 }, (_, i) => <div key={i} className="poster skeleton"><div className="poster-img" /><div className="poster-title">&nbsp;</div></div>)
              : children || items.map((m) => <Poster key={m.id} item={m} />)}
          </div>
          {!edges.end && !loading && <button className="row-arrow next" tabIndex={-1} aria-label="Scroll forward" onClick={() => page(1)}><Icon name="forward" size={26} /></button>}
        </div>
      )}
    </section>
  );
}

export function Select({ label, value, options, onChange }) {
  return (
    <label className="select">
      {label && <span>{label}</span>}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
      </select>
    </label>
  );
}

export function useAsync(fn, deps) {
  const [s, setS] = useState({ loading: true });
  useEffect(() => {
    let live = true;
    setS({ loading: true });
    Promise.resolve().then(fn).then((data) => live && setS({ data }), (error) => live && setS({ error }));
    return () => { live = false; };
  }, deps);
  return s;
}

export const useAddons = () => useStore((s) => s.addons);
export const useLibrary = () => useStore((s) => s.library);
export const useSettings = () => useStore((s) => s.settings);

export function useOnScreen(cb) {
  const ref = useRef();
  const cbRef = useRef(cb);
  cbRef.current = cb;
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => e.isIntersecting && cbRef.current(), { rootMargin: '600px' });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return ref;
}

// Dust in the projector light: fixed seeds so the layout is stable between renders.
const MOTES = Array.from({ length: 16 }, (_, i) => ({ x: (i * 41 + 7) % 100, d: -((i * 3.7) % 30), t: 22 + ((i * 7) % 16), s: 2 + (i % 3), dx: ((i % 5) - 2) * 3 }));

/**
 * The room light behind every screen: the current artwork, blurred and dimmed (two layers that crossfade),
 * a slow beam of light in its colour, and a little dust drifting up through it.
 */
export function Ambient() {
  const url = useAmbient();
  const [s, setS] = useState({ urls: [null, null], front: 0 });
  useEffect(() => {
    if (url) setS(({ urls, front }) => { const b = 1 - front; const u = [...urls]; u[b] = url; return { urls: u, front: b }; });
  }, [url]);
  return (
    <div className="ambient" aria-hidden="true">
      {s.urls.map((u, k) => <div key={k} className={'ambient-art' + (k === s.front && u ? ' on' : '')} style={u ? { backgroundImage: `url("${u}")` } : undefined} />)}
      <div className="ambient-beam" />
      <div className="motes">{MOTES.map((m, i) => <i key={i} style={{ '--x': m.x + '%', '--d': m.d + 's', '--t': m.t + 's', '--s': m.s + 'px', '--dx': m.dx + 'vw' }} />)}</div>
    </div>
  );
}
