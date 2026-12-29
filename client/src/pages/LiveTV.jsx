import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Spinner, Empty, LogoImg } from '../components.jsx';
import LivePlayer from './LivePlayer.jsx';
import { useStore, saveTv, req, currentProfile } from '../lib/store.js';
import { useRoute, go, href } from '../lib/router.js';
import { organize, move, withNumber, ALL, FAV, RECENT } from '../lib/tv.js';
import { playStream } from './Detail.jsx';
import { AddSourceForm } from './Settings.jsx';
import { useRecordings, record, stopRecording, recFor } from '../lib/recordings.js';
import { part, span as bobSpan, clock as bobClock, guideTimes } from '../lib/bob.js';
import { GuideGrid, GuideArt, GuideWay, BobLogo } from './BobGuide.jsx';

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

// ---------- the channel page, as BobTV's on the PC (LiveUi.kt LivePage): "Live TV", the guide and the groups as chips, every channel
// a logo on a field in its own colours with its programme's red progress, its name and what is on. A click watches it. Kolnoa's
// own: right click (or the ★ on hover) for favourites, number, the channel's programmes, catch-up and recording; Customize.
function Lineup({ org, list, shown, g, tv, q, setQ, sel, epg, favs, select, watch, toggleFav, setEdit, setNumber }) {
  const groups = [ALL, FAV, RECENT, ...org.groups].filter((x) => x === ALL || x === g || org.lists[x]?.length);
  const last = tv.recent?.[0];
  const [menu, setMenu] = useState(null); // { c, x, y }
  const [info, setInfo] = useState(null);
  useMinute();
  return (
    <div className="bob-live">
      <h1 className="bob-heading">Live TV</h1>
      <div className="bob-chips">
        <a className="bob-glass" href={href(['tv', 'guide'], { g })}>TV guide</a>
        <span className="bob-sp" />
        {groups.map((x) => <a key={x} href={href(['tv'], { g: x })} className={'bob-chip' + (g === x ? ' on' : '')} aria-current={g === x ? 'page' : undefined}>{x === ALL ? 'All' : groupLabel(x)}</a>)}
        <span className="bob-sp" />
        <a className="bob-glass" href="#/settings">Playlists</a>
        <label className="bob-search"><Icon name="search" size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search channels" /></label>
        <button className="bob-chip" onClick={() => setEdit(true)}>Customize</button>
      </div>
      <ul className="bob-tiles">
        {shown.map((c) => (
          <BobTile key={c.id} c={c} now={nowOf(epg[c.id])} line={epg._lines?.[c.id]} current={c.id === last} fav={favs.has(c.id)} number={org.numberOf(c.id)}
            onClick={() => watch(c)} onMenu={(x, y) => setMenu({ c, x, y })} onFav={() => toggleFav(c)} />
        ))}
      </ul>
      {!shown.length && <Empty title={g === FAV ? 'No favorites yet' : 'No channels'}>{g === FAV ? 'Right-click a channel to add it.' : null}</Empty>}
      {menu && (
        <div className="bob-menu-back" onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }}>
          <div className="bob-menu" style={{ left: Math.min(menu.x, innerWidth - 260), top: Math.min(menu.y, innerHeight - 220) }} onClick={(e) => e.stopPropagation()}>
            <b>{menu.c.name}</b>
            <button onClick={() => { setMenu(null); watch(menu.c); }}>Watch</button>
            <button onClick={() => { setMenu(null); setInfo(menu.c); }}>Programmes, catch-up and recording</button>
            <button onClick={() => { setMenu(null); toggleFav(menu.c); }}>{favs.has(menu.c.id) ? 'Remove from favorites' : 'Add to favorites'}</button>
          </div>
        </div>
      )}
      {info && (
        <div className="modal" onClick={() => setInfo(null)}>
          <div className="dialog bob-chinfo" onClick={(e) => e.stopPropagation()}>
            <Preview ch={info} number={org.numberOf(info.id)} custom={tv.numbers?.[info.id]} onNumber={(n) => setNumber(info, n)} onWatch={() => watch(info)} />
            <div className="actions"><button className="btn" onClick={() => setInfo(null)}>Close</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Redraws what depends on the time (BobTV: every 20 s). */
function useMinute() { const [, set] = useState(0); useEffect(() => { const t = setInterval(() => set((n) => n + 1), 20_000); return () => clearInterval(t); }, []); }

function BobTile({ c, now, line, current, fav, number, onClick, onMenu, onFav }) {
  return (
    <li className={'bob-tile' + (current ? ' current' : '')} data-num={number ?? ''}>
      <button onClick={onClick} onContextMenu={(e) => { e.preventDefault(); onMenu(e.clientX, e.clientY); }} aria-label={`${c.name}${now ? ', now: ' + now.t : ''}`}>
        <span className="bob-card">
          <BobLogo src={c.logo} name={c.name} />
          {now && <span className="bob-prog"><i style={{ width: `${part(now) * 100}%` }} /></span>}
          {c.archive > 0 && <span className="bob-badge" title="Catch-up"><Icon name="restart" size={13} /></span>}
        </span>
        <b>{c.name}</b>
        <small>{now?.t || line || ''}</small>
      </button>
      <button className={'bob-fav' + (fav ? ' on' : '')} onClick={onFav} aria-label={fav ? 'Remove from favorites' : 'Add to favorites'} title={number ? `Channel ${number}` : ''}><Icon name="star" size={15} /></button>
    </li>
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

// ---------- full-screen watching with zapping, BobTV's player on the PC (bobtv.lua): the channel, LIVE, what is on and next, the red
// progress, the channel buttons, TV guide and the channel list. Keys: ↑↓ zap · digits jump to a number (0 alone = last channel) ·
// Enter or C = the channel list · G = the TV guide.
const pct = (p) => `${((Date.now() - p.s) / (p.e - p.s)) * 100}%`;
function Watch({ org, list, chId, g, tv }) {
  const idx = Math.max(0, list.findIndex((c) => c.id === chId));
  const ch = list[idx] || org.lists[ALL].find((c) => c.id === chId);
  const { guide: epg } = useEpg(ch ? [ch.id] : [], () => Date.now() - 24 * 3600e3, () => Date.now() + 6 * 3600e3);
  const [digits, setDigits] = useState('');
  const [picker, setPicker] = useState(false);
  const pickerKey = useRef();
  const n = list.length;
  useMinute();
  const zapTo = (c, grp = g) => c && location.replace(href(['tv', 'watch'], { g: grp, ch: c.id }));
  const zap = (d) => n && zapTo(list[(idx + d + n) % n]);
  // Last channel: the one before this.
  const hist = useRef({ cur: null, last: null });
  if (ch && hist.current.cur !== ch.id) hist.current = { cur: ch.id, last: hist.current.cur };
  const last = () => {
    const c = org.lists[ALL].find((x) => x.id === hist.current.last);
    c && zapTo(c, list.includes(c) ? g : ALL);
  };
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
      Enter: !inControls && (() => setPicker(true)), c: () => setPicker(true),
      g: () => go(['tv', 'guide'], { g }), l: last, LastChannel: last,
      Escape: () => (inControls ? document.activeElement.blur() : !document.fullscreenElement && back()), Backspace: () => back(),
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
  const next = nextOf(epg[ch.id]);

  return (
    <div className="watch">
      <LivePlayer key={ch.id} ch={ch} full title={ch.name} subtitle={now?.t} onBack={back} onZap={zap} onGuide={() => go(['tv', 'guide'], { g })}
        onChannels={() => setPicker((v) => !v)} onLast={hist.current.last ? last : null}
        recording={!!recNow} onRecord={() => (recNow ? stopRecording(recNow.id) : record(ch, now))}
        epg={epg[ch.id]} archive={ch.archive > 0}
        bob={{ name: ch.name, logo: ch.logo, number: org.numberOf(ch.id), now: now && [bobSpan(now), now.t], next: next && [`Next  ${bobClock(next.s)}`, next.t], part: now ? part(now) : -1 }} />
      {digits && <div className="digits"><small>Channel</small>{digits}</div>}
      {picker && <ChannelPicker org={org} g={list.includes(ch) ? g : ALL} chId={ch.id} keyRef={pickerKey} onClose={() => setPicker(false)} onPick={(c, grp) => { setPicker(false); zapTo(c, grp); }} />}
    </div>
  );
}

// The channels over the playing video, as BobTV's player lists them (bobtv.lua): what is on each with its red progress, the one
// playing marked red. ↑↓ move, Enter or a click changes to it, Esc closes.
function ChannelPicker({ org, g, chId, keyRef, onPick, onClose }) {
  const list = org.lists[g] || [];
  const [sel, setSel] = useState(() => Math.max(0, list.findIndex((c) => c.id === chId)));
  const { guide: epg } = useEpg(list.slice(0, 1000).map((c) => c.id), () => Date.now() - 60000, () => Date.now() + 3 * 3600e3);
  const lRef = useRef();
  useEffect(() => { lRef.current?.querySelector('.on')?.scrollIntoView({ block: 'center' }); }, []);
  useEffect(() => { lRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }, [sel]);
  const step = (d) => setSel((i) => Math.max(0, Math.min(list.length - 1, i + d)));
  keyRef.current = (e) => {
    const fn = { ArrowUp: () => step(-1), ArrowDown: () => step(1), PageUp: () => step(-8), PageDown: () => step(8), Enter: () => list[sel] && onPick(list[sel], g), Escape: onClose, Backspace: onClose, c: onClose }[e.key];
    if (fn) { e.preventDefault(); fn(); }
  };
  return (
    <div className="bob-chl-back" onClick={onClose}>
      <ul className="bob-chl" ref={lRef} onClick={(e) => e.stopPropagation()}>
        {list.map((c, i) => {
          const now = nowOf(epg[c.id]);
          return (
            <li key={c.id}>
              <button className={(i === sel ? 'on' : '') + (c.id === chId ? ' playing' : '')} onClick={() => onPick(c, g)} onMouseEnter={() => setSel(i)}>
                <b>{c.name}</b>
                <small dir="auto">{now?.t || epg._lines?.[c.id] || ''}</small>
                {now && <span className="bob-chl-prog"><i style={{ width: `${part(now) * 100}%` }} /></span>}
              </button>
            </li>
          );
        })}
        {!list.length && <li className="muted">One moment…</li>}
      </ul>
    </div>
  );
}

// ---------- the TV guide, as BobTV's on the PC (GuideGrid.kt GuidePage): the programme looked at large at the top with its picture
// running out into the page, Horizontal / Vertical, Now / Tonight / Tomorrow, the groups; the guide below (BobGuide.jsx).
// Kolnoa's own: a past programme of a catch-up channel plays from its start; a later one can be recorded from the head.
function Guide({ org, g }) {
  const rows = useMemo(() => (org.lists[g] || []).slice(0, 400), [org, g]);
  const groups = [ALL, FAV, RECENT, ...org.groups].filter((x) => x === ALL || x === g || org.lists[x]?.length);
  const back = rows.some((c) => c.archive > 0) ? 24 * 3600e3 : 0;
  const ids = useMemo(() => rows.map((c) => c.id), [rows]);
  const { guide } = useEpg(ids, () => Date.now() - back - 3 * 3600e3, () => Date.now() + 49 * 3600e3, 5 * 60000);
  const epg = useMemo(() => { const o = { ...guide }; delete o._lines; return o; }, [guide]);
  const tv = useStore((s) => s.tv);
  const [columns, setColumns] = useState(GuideWay.columns);
  const [look, setLook] = useState(null); // { c, p }
  const [jump, setJump] = useState([0, 0]);
  const [stands, setStands] = useState([0, true]);
  const recs = useRecordings();
  useMinute();
  const lastId = rows.find((c) => c.id === tv.recent?.[0])?.id || rows[0]?.id;
  const firstC = rows.find((c) => c.id === lastId);
  const at = look && rows.includes(look.c) ? look : firstC && { c: firstC, p: nowOf(epg[firstC.id]) };
  const now = Date.now();
  const i = at?.p;
  const past = i && i.e <= now, later = i && i.s > now;
  const canCatch = past && at.c.archive > 0 && now - i.s < at.c.archive * 864e5;
  const r = later && recFor(recs, at.c.id, i);
  const open = (c, p) => {
    if (!p || (p.s <= Date.now() && Date.now() < p.e)) return go(['tv', 'watch'], { g, ch: c.id });
    if (p.e <= Date.now()) return c.archive > 0 && Date.now() - p.s < c.archive * 864e5 ? playCatchup(c, p) : go(['tv', 'watch'], { g, ch: c.id });
    setLook({ c, p, pinned: true }); // (on the way up to Record the pointer crosses other rows: this one stays)
  };
  const standsAt = (t, live) => setStands((s) => (s[0] === t && s[1] === live ? s : [t, live]));
  return (
    <div className="bob-guide">
      <GuideArt pic={i?.p || ''} />
      <div className="bob-ghead">
        {at ? (
          <>
            <h1 dir="auto">{i?.t || at.c.name}</h1>
            <div className="bob-where">{i ? `${at.c.name}  ·  ${bobSpan(i)}  ·  ${i.s <= now && now < i.e ? `${Math.max(1, Math.ceil((i.e - now) / 60000))} min left` : `${Math.round((i.e - i.s) / 60000)} min`}` : 'Live now'}</div>
            <p dir="auto">{i?.d || guide._lines?.[at.c.id] || ''}</p>
          </>
        ) : <h1>TV guide</h1>}
      </div>
      <div className="bob-chips">
        <button className={'bob-chip' + (!columns ? ' on' : '')} onClick={() => { setColumns(false); GuideWay.columns = false; }}>Horizontal</button>
        <button className={'bob-chip' + (columns ? ' on' : '')} onClick={() => { setColumns(true); GuideWay.columns = true; }}>Vertical</button>
        <span className="bob-sp wide" />
        {guideTimes().map(([name, t]) => (
          <button key={name} className={'bob-chip' + ((t === 0 ? stands[1] : !stands[1] && Math.abs(t - stands[0]) < 25 * 60000) ? ' on' : '')} onClick={() => { setJump((j) => [t, j[1] + 1]); setLook(null); }}>{name}</button>
        ))}
        {canCatch && <><span className="bob-sp wide" /><button className="bob-glass" onClick={() => playCatchup(at.c, i)}>Watch from the start</button></>}
        {later && <><span className="bob-sp wide" />{r ? <button className="bob-glass on" onClick={() => stopRecording(r.id)}>Recording set · cancel</button> : <button className="bob-glass" onClick={() => record(at.c, i)}>Record</button>}</>}
      </div>
      <div className="bob-chips groups">
        {groups.map((v) => <a key={v} href={href(['tv', 'guide'], { g: v })} className={'bob-chip' + (g === v ? ' on' : '')}>{v === ALL ? 'All channels' : groupLabel(v)}</a>)}
      </div>
      {rows.length ? <GuideGrid key={columns + g} channels={rows} columns={columns} epg={epg} lines={guide._lines} back={back} lastId={lastId} jump={jump} onStands={standsAt}
        look={(c, p) => setLook((o) => (o?.pinned || (o?.c === c && o?.p === p) ? o : { c, p }))} open={open} onEnter={() => setLook((o) => (o?.pinned ? { ...o, pinned: false } : o))} />
        : <Empty title="No channels" />}
    </div>
  );
}
