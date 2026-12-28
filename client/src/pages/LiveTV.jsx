import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Spinner, Empty, LogoImg } from '../components.jsx';
import LivePlayer from './LivePlayer.jsx';
import { useStore, saveTv, req, currentProfile } from '../lib/store.js';
import { useRoute, go, href } from '../lib/router.js';
import { organize, move, withNumber, ALL, FAV, RECENT } from '../lib/tv.js';
import { playStream } from './Detail.jsx';
import { AddSourceForm } from './Settings.jsx';
import { useRecordings, record, stopRecording, recFor } from '../lib/recordings.js';

// ---------- data hooks
let channelCache = { key: null, p: null };
function useChannels() {
  const sources = useStore((s) => s.iptvSources);
  const key = sources.map((s) => `${s.id}:${s.updatedAt}:${s.enabled}`).join(',');
  const [list, setList] = useState(null);
  useEffect(() => {
    if (channelCache.key !== key) channelCache = { key, p: req('GET', '/api/iptv/channels') };
    let live = true;
    channelCache.p.then((l) => live && setList(l), () => live && setList([]));
    return () => { live = false; };
  }, [key]);
  return list;
}

function useEpg(ids, from, to, refreshMs = 60000) {
  const [result, setResult] = useState({ guide: {}, loading: true });
  const k = ids.join(',');
  useEffect(() => {
    if (!ids.length) return setResult({ guide: {}, loading: false });
    let live = true, timer;
    const load = async () => {
      let next = refreshMs;
      try {
        const r = await req('POST', '/api/iptv/epg', { ids, from: from(), to: to(), withStatus: true });
        if (!live) return;
        setResult(r);
        if (r.loading) next = 1500;
      } catch {
        if (live) setResult((r) => ({ ...r, loading: false }));
      }
      if (live) timer = setTimeout(load, next);
    };
    load();
    return () => { live = false; clearTimeout(timer); };
  }, [k]);
  return result;
}

const nowOf = (list = [], t = Date.now()) => list.find((p) => p.s <= t && t < p.e);
const nextOf = (list = [], t = Date.now()) => list.find((p) => p.s > t);
const hm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const groupLabel = (g) => (g === ALL ? 'All channels' : g === FAV ? 'Favorites' : g === RECENT ? 'Recently watched' : g);

async function playCatchup(ch, p) {
  const r = await req('GET', `/api/iptv/catchup?ch=${encodeURIComponent(ch.id)}&start=${p.s}&end=${p.e}&wall=${encodeURIComponent(p.w)}`);
  playStream({
    stream: { url: r.url, name: ch.name, title: `${p.t} · ${hm(p.s)}`, behaviorHints: { notWebReady: true, proxyHeaders: { request: { 'User-Agent': r.ua, ...r.headers } } } },
    type: 'tv', id: `iptv:c:${ch.id}`, videoId: `iptv:c:${ch.id}`,
  });
}

const Logo = ({ ch, size = 40 }) => {
  const style = { width: size, height: size };
  return <LogoImg src={ch.logo} className="ch-logo" loading="lazy" style={style} fallback={<div className="ch-logo fallback" style={style}>{ch.name.slice(0, 2)}</div>} />;
};

// ---------- page
export default function LiveTV() {
  const { parts, query } = useRoute();
  const sources = useStore((s) => s.iptvSources);
  const tv = useStore((s) => s.tv);
  const kids = !!useStore(() => currentProfile()?.kids);
  const channels = useChannels();
  const [edit, setEdit] = useState(false);
  const org = useMemo(() => organize(channels || [], tv, { kids, edit }), [channels, tv, kids, edit]);
  const g = query.get('g') || ALL;
  const list = org.lists[g] || [];

  if (!sources.length) {
    return (
      <div className="page tv-setup">
        <h1 className="page-title">Set up Live TV</h1>
        <p className="muted">Paste the playlist link your IPTV provider gave you (M3U / m3u8), or sign in with Xtream Codes details. Channels, the TV guide and catch-up are read from it automatically.</p>
        <AddSourceForm />
      </div>
    );
  }
  if (!channels) return <div className="page"><Spinner label="Loading channels…" /></div>;
  if (parts[1] === 'watch') return <Watch org={org} list={list.length ? list : org.lists[ALL]} chId={query.get('ch')} g={g} tv={tv} />;
  if (parts[1] === 'guide') return <Guide key={g} org={org} g={g} />;
  return <Browse org={org} list={list} g={g} tv={tv} edit={edit} setEdit={setEdit} selId={query.get('ch')} />;
}

// ---------- browse: groups | channels | preview
function Browse({ org, list, g, tv, edit, setEdit, selId }) {
  const [q, setQ] = useState('');
  const [epgFor, setEpgFor] = useState(null);
  const shown = q ? list.filter((c) => c.name.toLowerCase().includes(q.toLowerCase())) : list;
  const sel = list.find((c) => c.id === selId) || org.lists[ALL].find((c) => c.id === selId) || shown[0];
  const { guide: epg } = useEpg(shown.slice(0, 3000).map((c) => c.id), () => Date.now() - 60000, () => Date.now() + 4 * 3600e3);
  const favs = new Set(tv.favorites);
  const hidden = new Set(tv.hidden), hiddenGroups = new Set(tv.hiddenGroups);
  const select = (c) => go(['tv'], { g, ch: c.id });
  const watch = (c) => {
    saveTv({ recent: [c.id, ...(tv.recent || []).filter((x) => x !== c.id)].slice(0, 30) });
    go(['tv', 'watch'], { g, ch: c.id });
  };
  const toggleFav = (c) => saveTv({ favorites: favs.has(c.id) ? tv.favorites.filter((x) => x !== c.id) : [...(tv.favorites || []), c.id] });

  // --- editing
  const saveList = (ids) => (g === FAV ? saveTv({ favorites: ids }) : g === ALL || g === RECENT ? null : saveTv({ channelOrder: { ...tv.channelOrder, [g]: ids } }));
  const canReorder = g !== ALL && g !== RECENT && !q;
  const moveCh = (from, to) => canReorder && saveList(move(list.map((c) => c.id), from, to));
  const toggleHidden = (c) => saveTv({ hidden: hidden.has(c.id) ? tv.hidden.filter((x) => x !== c.id) : [...(tv.hidden || []), c.id] });
  const setNumber = (c, n) => saveTv({ numbers: withNumber(tv.numbers, c.id, n) });
  const moveGroup = (from, to) => saveTv({ groupOrder: move(org.groups, from, to) });
  const toggleGroup = (name) => saveTv({ hiddenGroups: hiddenGroups.has(name) ? tv.hiddenGroups.filter((x) => x !== name) : [...(tv.hiddenGroups || []), name] });
  const drag = useRef(null);
  const dnd = (kind, i, onMove) => edit && {
    draggable: true,
    onDragStart: (e) => { drag.current = { kind, i }; e.dataTransfer.effectAllowed = 'move'; },
    onDragOver: (e) => { if (drag.current?.kind === kind) e.preventDefault(); },
    onDrop: (e) => { e.preventDefault(); if (drag.current?.kind === kind) onMove(drag.current.i, i); drag.current = null; },
  };

  if (!edit) return <Lineup {...{ org, list, shown, g, tv, q, setQ, sel, epg, favs, select, watch, toggleFav, setEdit, setNumber }} />;
  return (
    <div className={'tv' + (edit ? ' editing' : '')}>
      <div className="tv-toolbar">
        <h1>Live TV</h1>
        <a className="btn" href={href(['tv', 'guide'], { g })}><Icon name="calendar" size={16} />TV guide</a>
        <a className="btn" href="#/recordings"><span className="rec-ico"><Icon name="dot" size={14} /></span>Recordings</a>
        <a className="btn" href="#/settings"><Icon name="plus" size={16} />Playlists</a>
        <button className={'btn' + (edit ? ' active' : '')} onClick={() => setEdit(!edit)}><Icon name={edit ? 'check' : 'gear'} size={16} />{edit ? 'Done' : 'Customize'}</button>
        {edit && <span className="muted small">Drag rows or use the arrows. Hidden items are dimmed. Changes apply to this profile.</span>}
        {edit && g !== ALL && g !== RECENT && g !== FAV && (
          <>
            <button className="btn" onClick={() => saveList([...list].sort((a, b) => a.name.localeCompare(b.name)).map((c) => c.id))}>Sort A–Z</button>
            <button className="btn" onClick={() => { const o = { ...tv.channelOrder }; delete o[g]; saveTv({ channelOrder: o }); }}>Reset order</button>
          </>
        )}
      </div>

      <aside className="tv-groups">
        {[ALL, FAV, RECENT].map((v) => (
          <a key={v} href={href(['tv'], { g: v })} className={'group' + (g === v ? ' on' : '')}>
            <span>{groupLabel(v)}</span><small>{org.lists[v].length}</small>
          </a>
        ))}
        <hr />
        {edit && (
          <div className="group-tools">
            <button className="link-btn" onClick={() => saveTv({ groupOrder: [...org.groups].sort((a, b) => a.localeCompare(b)) })}>Sort A–Z</button>
            <button className="link-btn" onClick={() => saveTv({ groupOrder: [] })}>Reset</button>
          </div>
        )}
        {org.groups.map((name, i) => (
          <div key={name} className={'group' + (g === name ? ' on' : '') + (hiddenGroups.has(name) ? ' hidden' : '')} {...dnd('group', i, moveGroup)}>
            {edit && <span className="handle" aria-hidden="true"><Icon name="grip" size={18} /></span>}
            <a href={href(['tv'], { g: name })}><span>{name}</span><small>{org.lists[name].length}</small></a>
            {edit && (
              <span className="row-tools">
                <button className="icon-btn" disabled={i === 0} onClick={() => moveGroup(i, i - 1)} aria-label={`Move ${name} up`}><Icon name="up" size={16} /></button>
                <button className="icon-btn" disabled={i === org.groups.length - 1} onClick={() => moveGroup(i, i + 1)} aria-label={`Move ${name} down`}><Icon name="down" size={16} /></button>
                <button className="icon-btn" onClick={() => toggleGroup(name)} aria-label={hiddenGroups.has(name) ? `Show ${name}` : `Hide ${name}`}><Icon name={hiddenGroups.has(name) ? 'eyeOff' : 'eye'} size={17} /></button>
              </span>
            )}
          </div>
        ))}
      </aside>

      <section className="tv-channels">
        <div className="tv-search">
          <Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search in ${groupLabel(g)}`} aria-label="Search channels" />
        </div>
        {edit && !canReorder && <p className="muted small pad">Pick a group (or Favorites) to reorder its channels.</p>}
        <ul>
          {shown.map((c, i) => {
            const now = nowOf(epg[c.id]);
            return (
              <li key={c.id} className={'ch-row' + (sel?.id === c.id ? ' on' : '') + (hidden.has(c.id) ? ' hidden' : '')} {...(canReorder ? dnd('ch', i, moveCh) : {})}>
                {edit && canReorder && <span className="handle" aria-hidden="true"><Icon name="grip" size={18} /></span>}
                <button className="ch-main" onClick={() => (edit ? select(c) : sel?.id === c.id ? watch(c) : select(c))} onDoubleClick={() => !edit && watch(c)}>
                  <span className="ch-num">{org.numberOf(c.id) ?? ''}</span>
                  <Logo ch={c} />
                  <span className="ch-text">
                    <b>{c.name}</b>
                    {now ? <small>{now.t}</small> : <small className="muted">{c.group}</small>}
                    {now && <span className="ch-prog"><i style={{ width: `${((Date.now() - now.s) / (now.e - now.s)) * 100}%` }} /></span>}
                  </span>
                  {c.archive > 0 && <span className="catchup" title="Catch-up available"><Icon name="restart" size={15} /></span>}
                </button>
                <button className={'fav' + (favs.has(c.id) ? ' on' : '')} onClick={() => toggleFav(c)} aria-label={favs.has(c.id) ? 'Remove from favorites' : 'Add to favorites'}><Icon name="star" size={17} /></button>
                {edit && (
                  <span className="row-tools">
                    {canReorder && <>
                      <button className="icon-btn" disabled={i === 0} onClick={() => moveCh(i, 0)} aria-label="Move to top"><Icon name="top" size={16} /></button>
                      <button className="icon-btn" disabled={i === 0} onClick={() => moveCh(i, i - 1)} aria-label="Move up"><Icon name="up" size={16} /></button>
                      <button className="icon-btn" disabled={i === shown.length - 1} onClick={() => moveCh(i, i + 1)} aria-label="Move down"><Icon name="down" size={16} /></button>
                    </>}
                    <input key={tv.numbers?.[c.id] || ''} className="num-input" type="number" min="1" placeholder="#" defaultValue={tv.numbers?.[c.id] || ''} onBlur={(e) => setNumber(c, e.target.value)} aria-label={`Channel number for ${c.name}`} />
                    <button className="icon-btn" onClick={() => setEpgFor(c)} aria-label="Match guide channel" title={c.epgMapped ? 'Guide matched manually' : 'Match guide channel'}><Icon name={c.epgMapped ? 'check' : 'calendar'} size={16} /></button>
                    <button className="icon-btn" onClick={() => toggleHidden(c)} aria-label={hidden.has(c.id) ? 'Show channel' : 'Hide channel'}><Icon name={hidden.has(c.id) ? 'eyeOff' : 'eye'} size={17} /></button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {!shown.length && <Empty title={g === FAV ? 'No favorites yet' : 'No channels'}>{g === FAV ? 'Press the star next to a channel to add it.' : null}</Empty>}
      </section>

      <section className="tv-preview">
        {sel ? <Preview ch={sel} number={org.numberOf(sel.id)} custom={tv.numbers?.[sel.id]} onNumber={(n) => setNumber(sel, n)} onWatch={() => watch(sel)} /> : <Empty title="Pick a channel" />}
      </section>

      {epgFor && <EpgMatcher ch={epgFor} onClose={() => setEpgFor(null)} />}
    </div>
  );
}

// ---------- the channel wall (inspired by BobTV's Live TV page): groups as chips, the guide one press away, the channel
// picked playing on a stage with what's on, every channel a logo tile with its programme's progress and name under it.
function Lineup({ org, list, shown, g, tv, q, setQ, sel, epg, favs, select, watch, toggleFav, setEdit, setNumber }) {
  const groups = [ALL, FAV, RECENT, ...org.groups].filter((x) => x === ALL || x === g || org.lists[x]?.length);
  return (
    <div className="lt">
      <h1 className="page-title">Live TV</h1>
      <header className="lt-head">
        <a className="btn primary lt-guide" href={href(['tv', 'guide'], { g })}><Icon name="calendar" size={18} />TV guide</a>
        <nav className="tv-groups lt-chips" aria-label="Channel groups">
          {groups.map((x) => (
            <a key={x} href={href(['tv'], { g: x })} className={'group chip-g' + (g === x ? ' on' : '')} aria-current={g === x ? 'page' : undefined}>
              <span>{groupLabel(x)}</span><small>{org.lists[x]?.length || 0}</small>
            </a>
          ))}
        </nav>
        <label className="lt-search"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search in ${groupLabel(g)}`} aria-label="Search channels" /></label>
        <a className="icon-btn" href="#/settings" aria-label="Playlists" title="Playlists"><Icon name="plus" /></a>
        <button className="icon-btn" onClick={() => setEdit(true)} aria-label="Customize" title="Customize"><Icon name="gear" /></button>
      </header>
      {sel && (
        <section className="tv-preview lt-stage">
          <Preview ch={sel} number={org.numberOf(sel.id)} custom={tv.numbers?.[sel.id]} onNumber={(n) => setNumber(sel, n)} onWatch={() => watch(sel)} />
        </section>
      )}
      <ul className="lt-grid">
        {shown.map((c) => {
          const now = nowOf(epg[c.id]);
          const on = sel?.id === c.id;
          return (
            <li key={c.id} className={'ch-row ch-tile' + (on ? ' on' : '')}>
              <button className="ch-main" onClick={() => (on ? watch(c) : select(c))} onDoubleClick={() => watch(c)} aria-label={`${c.name}${now ? ', now: ' + now.t : ''}`}>
                <span className="tile-art">
                  <TileLogo ch={c} />
                  <span className="ch-num">{org.numberOf(c.id) ?? ''}</span>
                  {c.archive > 0 && <span className="tile-badge" title="Catch-up available"><Icon name="restart" size={15} /></span>}
                  {on && <span className="tile-live">{now ? 'Playing' : 'Live'}</span>}
                </span>
                <span className="tile-prog">{now && <i style={{ width: pct(now) }} />}</span>
                <b>{c.name}</b>
                <small>{now ? now.t : c.group}</small>
              </button>
              <button className={'fav' + (favs.has(c.id) ? ' on' : '')} onClick={() => toggleFav(c)} aria-label={favs.has(c.id) ? 'Remove from favorites' : 'Add to favorites'}><Icon name="star" size={17} /></button>
            </li>
          );
        })}
      </ul>
      {!shown.length && <Empty title={g === FAV ? 'No favorites yet' : 'No channels'}>{g === FAV ? 'Press the star on a channel to add it.' : null}</Empty>}
    </div>
  );
}

const TileLogo = ({ ch }) => <LogoImg src={ch.logo} className="tile-logo" loading="lazy" fallback={<span className="tile-logo fallback">{ch.name.replace(/\(.*$/, '').trim().slice(0, 3)}</span>} />;

function Preview({ ch, number, custom, onNumber, onWatch }) {
  const { guide: epg } = useEpg([ch.id], () => Date.now() - Math.max(1, ch.archive || 0) * 864e5, () => Date.now() + 24 * 3600e3, 120000);
  const list = epg[ch.id] || [];
  const now = nowOf(list), next = nextOf(list);
  const recs = useRecordings();
  const recNow = recFor(recs, ch.id);
  const listRef = useRef();
  useEffect(() => {
    const ul = listRef.current, li = ul?.querySelector('.now');
    if (li) ul.scrollTop = li.offsetTop - ul.offsetTop - ul.clientHeight / 2; // scroll the list only, not the page
  }, [list.length]);
  return (
    <div className="preview">
      <LivePlayer key={ch.id} ch={ch} onExpand={onWatch} recording={!!recNow} onRecord={() => (recNow ? stopRecording(recNow.id) : record(ch, now))} />
      <div className="preview-info">
        <div className="preview-title"><span className="ch-num">{number}</span><b>{ch.name}</b></div>
        {now ? (
          <>
            <div className="prog-now"><time>{hm(now.s)}–{hm(now.e)}</time> <b>{now.t}</b></div>
            {now.d && <p className="muted small clamp3">{now.d}</p>}
          </>
        ) : <p className="muted small">No guide data for this channel{ch.epgMapped ? '' : ': match it under Customize'}.</p>}
        {next && <div className="prog-next muted small">Next: {hm(next.s)} {next.t}</div>}
        <div className="actions">
          <button className="btn primary" onClick={onWatch}><Icon name="fullscreen" size={16} />Watch full screen</button>
          {recNow
            ? <button className="btn active" onClick={() => stopRecording(recNow.id)}><Icon name="stop" size={16} />Stop recording</button>
            : <button className="btn" onClick={() => record(ch, now)}><span className="rec-ico"><Icon name="dot" size={14} /></span>Record{now ? ' this programme' : ' 1 hour'}</button>}
          <label className="num-edit" title="Your own number for this channel: the number keys jump to it. Empty = automatic.">
            Number
            <input key={ch.id + ':' + (custom || '')} className="num-input" type="number" min="1" placeholder={String(number ?? '#')} defaultValue={custom || ''}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={(e) => +e.target.value !== +(custom || 0) && onNumber(e.target.value)} aria-label={`Channel number for ${ch.name}`} />
          </label>
        </div>
      </div>
      {list.length > 0 && (
        <ul className="schedule" ref={listRef}>
          {list.map((p) => {
            const past = p.e <= Date.now(), cur = p === now;
            const canCatch = past && ch.archive > 0 && Date.now() - p.s < ch.archive * 864e5;
            const r = !past && recFor(recs, ch.id, p);
            return (
              <li key={p.s} className={(cur ? 'now' : '') + (past ? ' past' : '')}>
                <time>{new Date(p.s).toLocaleDateString([], { weekday: 'short' })} {hm(p.s)}</time>
                <span>{p.t}</span>
                {canCatch && <button className="link-btn" onClick={() => playCatchup(ch, p)}><Icon name="restart" size={14} />Watch</button>}
                {!past && (r
                  ? <button className="link-btn rec-on" onClick={() => stopRecording(r.id)} title="Cancel recording"><Icon name="dot" size={12} />{r.status === 'recording' ? 'REC' : 'Set'}</button>
                  : <button className="link-btn rec-ico" onClick={() => record(ch, p)} aria-label={`Record ${p.t}`} title="Record"><Icon name="dot" size={14} /></button>)}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function EpgMatcher({ ch, onClose }) {
  const [list, setList] = useState(null);
  const [q, setQ] = useState(ch.name);
  useEffect(() => { req('GET', '/api/iptv/epg-channels').then(setList, () => setList([])); }, []);
  const pick = async (id) => {
    await req('PUT', '/api/iptv/epg-map', { [ch.id]: id });
    channelCache = { key: null, p: null };
    location.reload();
  };
  const t = q.toLowerCase();
  const shown = (list || []).filter((e) => !t || e.name.toLowerCase().includes(t) || e.id.toLowerCase().includes(t)).slice(0, 200);
  return (
    <div className="modal" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <h3>Guide channel for “{ch.name}”</h3>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search guide channels" aria-label="Search guide channels" />
        {!list && <Spinner />}
        <ul className="pick-list">
          {ch.epgMapped && <li><button onClick={() => pick(null)}>Remove manual match</button></li>}
          {shown.map((e) => <li key={e.id}><button onClick={() => pick(e.id)}><b>{e.name}</b> <small className="muted">{e.id} · {e.count} programmes</small></button></li>)}
          {list && !shown.length && <li className="muted">No guide channels match. Clear the search to see all {list.length}.</li>}
        </ul>
        <div className="actions"><button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

// ---------- full-screen watching with zapping
// Remote / keyboard: ↑↓ zap · digits jump to a number (0 alone = last channel) · Enter = channel list over the video ·
// after a zap the mini-guide shows at the bottom: ◀ ▶ browse what's on the other channels, Enter watches the one shown.
const pct = (p) => `${((Date.now() - p.s) / (p.e - p.s)) * 100}%`;
function Watch({ org, list, chId, g, tv }) {
  const idx = Math.max(0, list.findIndex((c) => c.id === chId));
  const ch = list[idx] || org.lists[ALL].find((c) => c.id === chId);
  const { guide: epg } = useEpg(ch ? [ch.id] : [], () => Date.now() - 24 * 3600e3, () => Date.now() + 6 * 3600e3);
  const [digits, setDigits] = useState('');
  const [banner, setBanner] = useState(true);
  const [browse, setBrowse] = useState(0); // mini-guide: how many channels away from the one playing
  const [picker, setPicker] = useState(false);
  const pickerKey = useRef();
  const n = list.length;
  const shown = browse && n ? list[(((idx + browse) % n) + n) % n] : ch;
  const { guide: shownEpg } = useEpg(browse && shown ? [shown.id] : [], () => Date.now() - 60000, () => Date.now() + 6 * 3600e3);
  const zapTo = (c, grp = g) => c && location.replace(href(['tv', 'watch'], { g: grp, ch: c.id }));
  const zap = (d) => n && zapTo(list[(idx + d + n) % n]);
  // Last channel: the one before this.
  const hist = useRef({ cur: null, last: null });
  if (ch && hist.current.cur !== ch.id) hist.current = { cur: ch.id, last: hist.current.cur };
  const last = () => {
    const c = org.lists[ALL].find((x) => x.id === hist.current.last);
    c && zapTo(c, list.includes(c) ? g : ALL);
  };
  useEffect(() => { setBanner(true); setBrowse(0); }, [ch?.id]);
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => { setBanner(false); setBrowse(0); }, browse ? 8000 : 5000);
    return () => clearTimeout(t);
  }, [banner, browse, ch?.id]);
  // What's watched is what the app reopens on (and Recently watched): saved once the zapping settles.
  useEffect(() => {
    if (!ch) return;
    const t = setTimeout(() => saveTv({ recent: [ch.id, ...(tv.recent || []).filter((x) => x !== ch.id)].slice(0, 30) }), 3000);
    return () => clearTimeout(t);
  }, [ch?.id]);
  useEffect(() => {
    if (!digits) return;
    const t = setTimeout(() => { digits === '0' ? last() : zapTo(org.byNumber(+digits)); setDigits(''); }, 1500);
    return () => clearTimeout(t);
  }, [digits]);
  const keyRef = useRef();
  keyRef.current = (e) => {
    if (e.defaultPrevented || e.target.tagName === 'INPUT') return;
    if (picker) return pickerKey.current?.(e);
    if (/^\d$/.test(e.key)) { e.preventDefault(); setDigits((d) => (d + e.key).slice(-4)); return; }
    const inControls = document.activeElement?.closest('.live-controls');
    const fn = {
      ArrowUp: () => zap(-1), PageUp: () => zap(-1), ArrowDown: () => zap(1), PageDown: () => zap(1), ChannelUp: () => zap(-1), ChannelDown: () => zap(1),
      ArrowLeft: banner && !inControls && (() => setBrowse((b) => b - 1)), ArrowRight: banner && !inControls && (() => setBrowse((b) => b + 1)),
      Enter: !inControls && (() => (browse ? zapTo(shown) : setPicker(true))),
      i: () => setBanner((b) => !b), g: () => go(['tv', 'guide'], { g }), l: last, LastChannel: last,
      Escape: () => (inControls ? document.activeElement.blur() : banner ? (setBanner(false), setBrowse(0)) : !document.fullscreenElement && back()), Backspace: () => back(),
    }[e.key];
    if (fn) { e.preventDefault(); fn(); }
  };
  // Capture phase: runs before the player's own keys, which skip whatever this handled.
  useEffect(() => { const on = (e) => keyRef.current(e); addEventListener('keydown', on, true); return () => removeEventListener('keydown', on, true); }, []);
  const recs = useRecordings();
  const back = () => go(['tv'], { g, ch: ch?.id });
  if (!ch) return <Empty title="Channel not found"><a href="#/tv">Back to Live TV</a></Empty>;
  const now = nowOf(epg[ch.id]);
  const recNow = recFor(recs, ch.id);
  const info = browse ? shownEpg[shown.id] : epg[ch.id];
  const sNow = nowOf(info), sNext = nextOf(info);

  return (
    <div className="watch">
      <LivePlayer key={ch.id} ch={ch} full art={<div className="osd-art small"><TileLogo ch={ch} /></div>} title={`${org.numberOf(ch.id) ?? ''} ${ch.name}`} subtitle={now?.t} onBack={back} onZap={zap} onGuide={() => go(['tv', 'guide'], { g })}
        onChannels={() => setPicker(true)} onLast={hist.current.last ? last : null}
        recording={!!recNow} onRecord={() => (recNow ? stopRecording(recNow.id) : record(ch, now))}
        epg={epg[ch.id]} archive={ch.archive > 0} />
      {digits && <div className="digits"><small>Channel</small>{digits}</div>}
      {banner && !picker && shown && (
        // The info card, in the Live TV page's language: the logo on its lit tile, LIVE, the name, what's on and its progress.
        <div className={'mini-guide osd' + (browse ? ' browsing' : '')} key={shown.id}>
          <button className="icon-btn osd-step" onClick={() => setBrowse((b) => b - 1)} aria-label="What's on the previous channel"><Icon name="back" /></button>
          <div className="osd-art"><TileLogo ch={shown} /><span className="ch-num">{org.numberOf(shown.id)}</span></div>
          <div className="mg-text">
            <div className="osd-kicker"><span className="osd-live">Live</span><small>{groupLabel(g)}</small>{sNow && <small>{hm(sNow.s)}–{hm(sNow.e)}</small>}</div>
            <div className="osd-name"><b>{shown.name}</b></div>
            {sNow ? <div className="osd-now">{sNow.t}</div> : <div className="muted small">No guide for this channel</div>}
            {sNow && <span className="tile-prog osd-prog"><i style={{ width: pct(sNow) }} /></span>}
            {sNext && <div className="muted small">Next {hm(sNext.s)} · {sNext.t}</div>}
            <div className="muted small hint">{browse ? 'Enter: watch this channel · Esc: back' : 'Left and right: what’s on other channels · Enter: channel list · 0: last channel'}</div>
          </div>
          {browse !== 0 && <button className="btn primary" onClick={() => zapTo(shown)}>Watch</button>}
          <button className="icon-btn osd-step" onClick={() => setBrowse((b) => b + 1)} aria-label="What's on the next channel"><Icon name="forward" /></button>
        </div>
      )}
      {picker && <ChannelPicker org={org} g={list.includes(ch) ? g : ALL} chId={ch.id} keyRef={pickerKey} onClose={() => setPicker(false)} onPick={(c, grp) => { setPicker(false); zapTo(c, grp); }} />}
    </div>
  );
}

// Channel list over the playing video: groups | channels with what's on. ↑↓ move, ←→ between the columns, Enter picks, Esc closes.
function ChannelPicker({ org, g, chId, keyRef, onPick, onClose }) {
  const groups = [ALL, FAV, RECENT, ...org.groups].filter((x) => x === ALL || org.lists[x]?.length);
  const at = (x) => Math.max(0, (org.lists[x] || []).findIndex((c) => c.id === chId));
  const [grp, setGrp] = useState(g);
  const [sel, setSel] = useState(() => at(g));
  const [col, setCol] = useState('ch');
  const list = org.lists[grp] || [];
  const gi = Math.max(0, groups.indexOf(grp));
  const { guide: epg } = useEpg(list.slice(0, 1000).map((c) => c.id), () => Date.now() - 60000, () => Date.now() + 3 * 3600e3);
  const pickGroup = (x) => { setGrp(x); setSel(at(x)); };
  const gRef = useRef(), lRef = useRef();
  useEffect(() => { lRef.current?.querySelector('.on')?.scrollIntoView({ block: 'center' }); }, [grp]);
  useEffect(() => { lRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); gRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }, [sel, gi]);
  const step = (d) => (col === 'ch' ? setSel((i) => Math.max(0, Math.min(list.length - 1, i + d))) : pickGroup(groups[Math.max(0, Math.min(groups.length - 1, gi + Math.sign(d)))]));
  keyRef.current = (e) => {
    const fn = {
      ArrowUp: () => step(-1), ArrowDown: () => step(1), PageUp: () => step(-10), PageDown: () => step(10),
      ArrowLeft: () => setCol('groups'), ArrowRight: () => setCol('ch'),
      Enter: () => (col === 'groups' ? setCol('ch') : list[sel] && onPick(list[sel], grp)),
      Escape: onClose, Backspace: onClose,
    }[e.key];
    if (fn) { e.preventDefault(); fn(); }
  };
  return (
    <div className="ch-picker" onClick={onClose}>
      <div className="ch-picker-panel" onClick={(e) => e.stopPropagation()}>
        <ul className={'ch-picker-groups' + (col === 'groups' ? ' active' : '')} ref={gRef}>
          {groups.map((x) => (
            <li key={x}><button className={x === grp ? 'on' : ''} onClick={() => { pickGroup(x); setCol('ch'); }}><span>{groupLabel(x)}</span><small>{org.lists[x].length}</small></button></li>
          ))}
        </ul>
        <ul className={'ch-picker-list' + (col === 'ch' ? ' active' : '')} ref={lRef}>
          {list.map((c, i) => {
            const now = nowOf(epg[c.id]);
            return (
              <li key={c.id}>
                <button className={(i === sel ? 'on' : '') + (c.id === chId ? ' playing' : '')} onClick={() => onPick(c, grp)}>
                  <span className="ch-num">{org.numberOf(c.id)}</span>
                  <span className="osd-art mini"><TileLogo ch={c} /></span>
                  <span className="ch-text">
                    <b>{c.name}</b>
                    {now ? <small>{hm(now.s)} {now.t}</small> : <small className="muted">{c.group}</small>}
                    {now && <span className="ch-prog"><i style={{ width: pct(now) }} /></span>}
                  </span>
                </button>
              </li>
            );
          })}
          {!list.length && <li className="muted">No channels here</li>}
        </ul>
      </div>
    </div>
  );
}

// ---------- EPG grid (BobTV-inspired): the programme under the pointer / remote large at the top with what it can do, jumps
// to now / tonight / tomorrow evening, groups as chips, one red line through all channels at the time it is now, and what
// it crosses lit. Now = watch, past = catch-up, later = record.
const PPM = 5; // pixels per minute
const MAX_ROWS = 300;
const CH_W = 220;
const at9 = (days) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(21, 0, 0, 0); return d.getTime(); };
function Guide({ org, g }) {
  const start = useMemo(() => { const d = new Date(); d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0); return d.getTime() - 2 * 3600e3; }, []);
  const end = useMemo(() => { const d = new Date(at9(1)); d.setHours(24, 0, 0, 0); return d.getTime(); }, []); // to the end of tomorrow
  const groups = [ALL, FAV, RECENT, ...org.groups].filter((x) => x === ALL || x === g || org.lists[x]?.length);
  const rows = (org.lists[g] || []).slice(0, MAX_ROWS);
  const { guide: epg, loading } = useEpg(rows.map((c) => c.id), () => start, () => end, 5 * 60000);
  const [sel, setSel] = useState(null); // { c, p } shown large at the top
  const [nowT, setNowT] = useState(Date.now());
  useEffect(() => { const iv = setInterval(() => setNowT(Date.now()), 30000); return () => clearInterval(iv); }, []);
  const scroller = useRef();
  const x = (t) => ((Math.max(start, Math.min(end, t)) - start) / 60000) * PPM;
  const jump = (t, smooth = true) => {
    const c = rows.find((row) => nowOf(epg[row.id], t));
    setSel(smooth && c ? { c, p: nowOf(epg[c.id], t) } : null);
    scroller.current?.scrollTo({ left: Math.max(0, x(t) - 140), behavior: smooth ? 'smooth' : 'auto' });
  };
  useEffect(() => { jump(Date.now(), false); }, []);
  const ticks = Array.from({ length: Math.ceil((end - start) / 1800e3) }, (_, i) => start + i * 1800e3).filter((t) => t < nowT - 20 * 60000 || t > nowT + 5 * 60000); // room for the red time
  const any = rows.some((c) => epg[c.id]?.length);
  // Until something is pointed at: what's on now on the first channel that has a guide.
  const shown = sel || (() => { for (const c of rows) { const p = nowOf(epg[c.id], nowT); if (p) return { c, p }; } return rows[0] && { c: rows[0], p: null }; })();
  // Crossing other rows on the way to Record or Watch from the start must not change the chosen programme.
  const open = (c, p) => (p.s <= Date.now() && Date.now() < p.e ? go(['tv', 'watch'], { g, ch: c.id }) : setSel({ c, p, pinned: true }));
  const day = (t) => new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });

  return (
    <div className="guide">
      <div className="tv-toolbar guide-bar">
        <a className="icon-btn" href={href(['tv'], { g })} aria-label="Back to Live TV"><Icon name="back" /></a>
        <h1>TV guide</h1>
        <div className="guide-jumps" role="group" aria-label="Jump to">
          <button className="chip-g on-now" onClick={() => jump(Date.now())}>Now</button>
          <button className="chip-g" onClick={() => jump(at9(0))}>Tonight 21:00</button>
          <button className="chip-g" onClick={() => jump(at9(1))}>Tomorrow 21:00</button>
        </div>
        {(org.lists[g] || []).length > MAX_ROWS && <span className="muted small">First {MAX_ROWS} channels: pick a group to narrow it.</span>}
      </div>
      <nav className="lt-chips guide-groups" aria-label="Channel groups">
        {groups.map((v) => <a key={v} href={href(['tv', 'guide'], { g: v })} className={'group chip-g' + (g === v ? ' on' : '')}><span>{groupLabel(v)}</span><small>{org.lists[v]?.length || 0}</small></a>)}
      </nav>
      {shown && <GuideHero {...shown} g={g} />}
      {!any && (
        <div className="guide-empty">
          {loading ? <><Spinner /> <span>Reading the TV guide…</span></>
            : <span>No guide for these channels yet. Kolnoa reads it from your playlist, or from a public guide for its country; you can also paste a guide (XMLTV) link in <a href="#/settings">Settings → Playlists</a>.</span>}
        </div>
      )}
      <div className="guide-scroll" ref={scroller}>
        <div className="guide-grid" style={{ width: CH_W + x(end) }}>
          <div className="guide-head">
            <div className="guide-corner">{day(nowT)}</div>
            <div className="guide-times" style={{ width: x(end) }}>
              {ticks.map((t) => <span key={t} className={new Date(t).getHours() === 0 && new Date(t).getMinutes() === 0 ? 'day' : ''} style={{ left: x(t) }}>{new Date(t).getHours() === 0 && new Date(t).getMinutes() === 0 ? day(t) : hm(t)}</span>)}
              {nowT > start && nowT < end && <span className="guide-now-tag" style={{ left: x(nowT) }}>{hm(nowT)}</span>}
            </div>
          </div>
          {rows.map((c) => (
            <div key={c.id} className="guide-row">
              <a className="guide-ch" href={href(['tv', 'watch'], { g, ch: c.id })}><span className="ch-num">{org.numberOf(c.id)}</span><Logo ch={c} size={34} /><span>{c.name}</span></a>
              <div className="guide-track" style={{ width: x(end) }}>
                {(epg[c.id] || []).map((p) => {
                  const now = p.s <= nowT && nowT < p.e;
                  return (
                    <button key={p.s} className={'guide-prog' + (now ? ' now' : '') + (p.e <= nowT ? ' past' : '') + (shown?.p === p ? ' sel' : '')}
                      style={{ left: x(p.s), width: Math.max(2, x(p.e) - x(p.s) - 3) }}
                      onClick={() => open(c, p)} onMouseEnter={() => { if (!sel?.pinned) setSel({ c, p }); }} onFocus={() => setSel({ c, p })} title={`${hm(p.s)}–${hm(p.e)} ${p.t}`}>
                      <b>{p.t}</b><small>{hm(p.s)}–{hm(p.e)}</small>
                      {now && <i className="guide-prog-bar" style={{ width: pct(p) }} />}
                    </button>
                  );
                })}
                {!loading && !epg[c.id]?.length && <a className="guide-prog none" href={href(['tv', 'watch'], { g, ch: c.id })} style={{ left: x(nowT), width: 420 }}><b>No guide · watch live</b></a>}
              </div>
            </div>
          ))}
          <div className="guide-now" style={{ left: CH_W + x(nowT) }} />
        </div>
      </div>
    </div>
  );
}

/** The programme pointed at, large: channel, when, what, and what it can do (watch / from the start / record). */
function GuideHero({ c, p, g }) {
  const recs = useRecordings();
  const t = Date.now();
  const now = p && p.s <= t && t < p.e, past = p && p.e <= t;
  const canCatch = past && c.archive > 0 && t - p.s < c.archive * 864e5;
  const r = p && !past && recFor(recs, c.id, p);
  return (
    <section className="guide-hero" key={c.id + ':' + (p?.s || 0)}>
      <Logo ch={c} size={72} />
      <div className="gh-text">
        <small className="muted">{c.name}{p && ` · ${new Date(p.s).toLocaleDateString([], { weekday: 'long' })} ${hm(p.s)}–${hm(p.e)}`}{now && <span className="live-badge">ON NOW</span>}</small>
        <h2>{p?.t || 'Live'}</h2>
        {p?.d && <p className="clamp3">{p.d}</p>}
        {now && <span className="ch-prog wide gh-prog"><i style={{ width: pct(p) }} /></span>}
      </div>
      <div className="actions">
        {(!p || now) && <button className="btn primary" onClick={() => go(['tv', 'watch'], { g, ch: c.id })}><Icon name="play" size={16} />Watch live</button>}
        {canCatch && <button className="btn primary" onClick={() => playCatchup(c, p)}><Icon name="restart" size={17} />Watch from the start</button>}
        {past && !canCatch && <button className="btn" onClick={() => go(['tv', 'watch'], { g, ch: c.id })}>Watch channel live</button>}
        {p && !past && (r ? <button className="btn active" onClick={() => stopRecording(r.id)}><Icon name="dot" size={14} />{r.status === 'recording' ? 'Recording · stop' : 'Recording set · cancel'}</button>
          : <button className="btn" onClick={() => record(c, p)}><span className="rec-ico"><Icon name="dot" size={14} /></span>Record</button>)}
      </div>
    </section>
  );
}
