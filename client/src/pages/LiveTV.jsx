import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Spinner, Empty } from '../components.jsx';
import LivePlayer from './LivePlayer.jsx';
import { useStore, saveTv, req, currentProfile } from '../lib/store.js';
import { useRoute, go, href } from '../lib/router.js';
import { organize, move, ALL, FAV, RECENT } from '../lib/tv.js';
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
  const [data, setData] = useState({});
  const k = ids.join(',');
  useEffect(() => {
    if (!ids.length) return setData({});
    let live = true;
    const load = () => req('POST', '/api/iptv/epg', { ids, from: from(), to: to() }).then((d) => live && setData(d), () => {});
    load();
    const iv = setInterval(load, refreshMs);
    return () => { live = false; clearInterval(iv); };
  }, [k]);
  return data;
}

const nowOf = (list = [], t = Date.now()) => list.find((p) => p.s <= t && t < p.e);
const nextOf = (list = [], t = Date.now()) => list.find((p) => p.s > t);
const hm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const groupLabel = (g) => (g === ALL ? 'All channels' : g === FAV ? '★ Favorites' : g === RECENT ? 'Recently watched' : g);

async function playCatchup(ch, p) {
  const r = await req('GET', `/api/iptv/catchup?ch=${encodeURIComponent(ch.id)}&start=${p.s}&end=${p.e}&wall=${encodeURIComponent(p.w)}`);
  playStream({
    stream: { url: r.url, name: ch.name, title: `${p.t} · ${hm(p.s)}`, behaviorHints: { notWebReady: true, proxyHeaders: { request: { 'User-Agent': r.ua, ...r.headers } } } },
    type: 'tv', id: `iptv:c:${ch.id}`, videoId: `iptv:c:${ch.id}`,
  });
}

const Logo = ({ ch, size = 40 }) => {
  const [bad, setBad] = useState(false);
  return ch.logo && !bad
    ? <img className="ch-logo" src={ch.logo} alt="" loading="lazy" style={{ width: size, height: size }} onError={() => setBad(true)} />
    : <div className="ch-logo fallback" style={{ width: size, height: size }}>{ch.name.slice(0, 2)}</div>;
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
  if (parts[1] === 'guide') return <Guide org={org} g={g} />;
  return <Browse org={org} list={list} g={g} tv={tv} edit={edit} setEdit={setEdit} selId={query.get('ch')} />;
}

// ---------- browse: groups | channels | preview
function Browse({ org, list, g, tv, edit, setEdit, selId }) {
  const [q, setQ] = useState('');
  const [epgFor, setEpgFor] = useState(null);
  const shown = q ? list.filter((c) => c.name.toLowerCase().includes(q.toLowerCase())) : list;
  const sel = list.find((c) => c.id === selId) || org.lists[ALL].find((c) => c.id === selId) || shown[0];
  const epg = useEpg(shown.slice(0, 3000).map((c) => c.id), () => Date.now() - 60000, () => Date.now() + 4 * 3600e3);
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
  const setNumber = (c, n) => { const numbers = { ...tv.numbers }; n ? (numbers[c.id] = +n) : delete numbers[c.id]; saveTv({ numbers }); };
  const moveGroup = (from, to) => saveTv({ groupOrder: move(org.groups, from, to) });
  const toggleGroup = (name) => saveTv({ hiddenGroups: hiddenGroups.has(name) ? tv.hiddenGroups.filter((x) => x !== name) : [...(tv.hiddenGroups || []), name] });
  const drag = useRef(null);
  const dnd = (kind, i, onMove) => edit && {
    draggable: true,
    onDragStart: (e) => { drag.current = { kind, i }; e.dataTransfer.effectAllowed = 'move'; },
    onDragOver: (e) => { if (drag.current?.kind === kind) e.preventDefault(); },
    onDrop: (e) => { e.preventDefault(); if (drag.current?.kind === kind) onMove(drag.current.i, i); drag.current = null; },
  };

  return (
    <div className={'tv' + (edit ? ' editing' : '')}>
      <div className="tv-toolbar">
        <h1>Live TV</h1>
        <a className="btn" href={href(['tv', 'guide'], { g })}><Icon name="calendar" size={16} />TV guide</a>
        <a className="btn" href="#/recordings"><span className="rec-ico">●</span>Recordings</a>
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
            {edit && <span className="handle" aria-hidden="true">⋮⋮</span>}
            <a href={href(['tv'], { g: name })}><span>{name}</span><small>{org.lists[name].length}</small></a>
            {edit && (
              <span className="row-tools">
                <button className="icon-btn" disabled={i === 0} onClick={() => moveGroup(i, i - 1)} aria-label={`Move ${name} up`}><Icon name="up" size={16} /></button>
                <button className="icon-btn" disabled={i === org.groups.length - 1} onClick={() => moveGroup(i, i + 1)} aria-label={`Move ${name} down`}><Icon name="down" size={16} /></button>
                <button className="icon-btn" onClick={() => toggleGroup(name)} aria-label={hiddenGroups.has(name) ? `Show ${name}` : `Hide ${name}`}>{hiddenGroups.has(name) ? '🙈' : '👁'}</button>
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
                {edit && canReorder && <span className="handle" aria-hidden="true">⋮⋮</span>}
                <button className="ch-main" onClick={() => (edit ? select(c) : sel?.id === c.id ? watch(c) : select(c))} onDoubleClick={() => !edit && watch(c)}>
                  <span className="ch-num">{org.numberOf(c.id) ?? ''}</span>
                  <Logo ch={c} />
                  <span className="ch-text">
                    <b>{c.name}</b>
                    {now ? <small>{now.t}</small> : <small className="muted">{c.group}</small>}
                    {now && <span className="ch-prog"><i style={{ width: `${((Date.now() - now.s) / (now.e - now.s)) * 100}%` }} /></span>}
                  </span>
                  {c.archive > 0 && <span className="chip small" title="Catch-up available">⏪</span>}
                </button>
                <button className={'fav' + (favs.has(c.id) ? ' on' : '')} onClick={() => toggleFav(c)} aria-label={favs.has(c.id) ? 'Remove from favorites' : 'Add to favorites'}>★</button>
                {edit && (
                  <span className="row-tools">
                    {canReorder && <>
                      <button className="icon-btn" disabled={i === 0} onClick={() => moveCh(i, 0)} aria-label="Move to top">⤒</button>
                      <button className="icon-btn" disabled={i === 0} onClick={() => moveCh(i, i - 1)} aria-label="Move up"><Icon name="up" size={16} /></button>
                      <button className="icon-btn" disabled={i === shown.length - 1} onClick={() => moveCh(i, i + 1)} aria-label="Move down"><Icon name="down" size={16} /></button>
                    </>}
                    <input className="num-input" type="number" min="1" placeholder="#" defaultValue={tv.numbers?.[c.id] || ''} onBlur={(e) => setNumber(c, e.target.value)} aria-label={`Channel number for ${c.name}`} />
                    <button className="icon-btn" onClick={() => setEpgFor(c)} aria-label="Match guide channel" title={c.epgMapped ? 'Guide matched manually' : 'Match guide channel'}>{c.epgMapped ? '🗓✓' : '🗓'}</button>
                    <button className="icon-btn" onClick={() => toggleHidden(c)} aria-label={hidden.has(c.id) ? 'Show channel' : 'Hide channel'}>{hidden.has(c.id) ? '🙈' : '👁'}</button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {!shown.length && <Empty title={g === FAV ? 'No favorites yet' : 'No channels'}>{g === FAV ? 'Tap ★ next to a channel to add it.' : null}</Empty>}
      </section>

      <section className="tv-preview">
        {sel ? <Preview ch={sel} number={org.numberOf(sel.id)} onWatch={() => watch(sel)} /> : <Empty title="Pick a channel" />}
      </section>

      {epgFor && <EpgMatcher ch={epgFor} onClose={() => setEpgFor(null)} />}
    </div>
  );
}

function Preview({ ch, number, onWatch }) {
  const epg = useEpg([ch.id], () => Date.now() - Math.max(1, ch.archive || 0) * 864e5, () => Date.now() + 24 * 3600e3, 120000);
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
        ) : <p className="muted small">No guide data for this channel{ch.epgMapped ? '' : ' — use Customize → 🗓 to match it'}.</p>}
        {next && <div className="prog-next muted small">Next: {hm(next.s)} {next.t}</div>}
        <div className="actions">
          <button className="btn primary" onClick={onWatch}><Icon name="fullscreen" size={16} />Watch full screen</button>
          {recNow
            ? <button className="btn active" onClick={() => stopRecording(recNow.id)}>■ Stop recording</button>
            : <button className="btn" onClick={() => record(ch, now)}><span className="rec-ico">●</span>Record{now ? ' this programme' : ' 1 hour'}</button>}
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
                {canCatch && <button className="link-btn" onClick={() => playCatchup(ch, p)}>⏪ Watch</button>}
                {!past && (r
                  ? <button className="link-btn rec-on" onClick={() => stopRecording(r.id)} title="Cancel recording">● {r.status === 'recording' ? 'REC' : 'Set'}</button>
                  : <button className="link-btn rec-ico" onClick={() => record(ch, p)} aria-label={`Record ${p.t}`} title="Record">●</button>)}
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
          {ch.epgMapped && <li><button onClick={() => pick(null)}>✕ Remove manual match</button></li>}
          {shown.map((e) => <li key={e.id}><button onClick={() => pick(e.id)}><b>{e.name}</b> <small className="muted">{e.id} · {e.count} programmes</small></button></li>)}
          {list && !shown.length && <li className="muted">No guide channels match. Clear the search to see all {list.length}.</li>}
        </ul>
        <div className="actions"><button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

// ---------- full-screen watching with zapping
function Watch({ org, list, chId, g }) {
  const idx = Math.max(0, list.findIndex((c) => c.id === chId));
  const ch = list[idx] || org.lists[ALL].find((c) => c.id === chId);
  const epg = useEpg(ch ? [ch.id] : [], () => Date.now() - 60000, () => Date.now() + 6 * 3600e3);
  const [digits, setDigits] = useState('');
  const [banner, setBanner] = useState(true);
  const zapTo = (c) => c && location.replace(href(['tv', 'watch'], { g, ch: c.id }));
  const zap = (d) => list.length && zapTo(list[(idx + d + list.length) % list.length]);
  useEffect(() => { setBanner(true); const t = setTimeout(() => setBanner(false), 5000); return () => clearTimeout(t); }, [ch?.id]);
  useEffect(() => {
    if (!digits) return;
    const t = setTimeout(() => { zapTo(org.byNumber(+digits)); setDigits(''); }, 1500);
    return () => clearTimeout(t);
  }, [digits]);
  const keyRef = useRef();
  keyRef.current = (e) => {
    if (e.defaultPrevented || e.target.tagName === 'INPUT') return;
    if (/^\d$/.test(e.key)) { setDigits((d) => (d + e.key).slice(-4)); return; }
    const fn = {
      ArrowUp: () => zap(-1), PageUp: () => zap(-1), ArrowDown: () => zap(1), PageDown: () => zap(1), ChannelUp: () => zap(-1), ChannelDown: () => zap(1),
      Enter: () => setBanner((b) => !b), i: () => setBanner((b) => !b), g: () => go(['tv', 'guide'], { g }),
      Escape: () => (document.activeElement?.closest('.live-controls') ? document.activeElement.blur() : !document.fullscreenElement && back()), Backspace: () => back(),
    }[e.key];
    if (fn) { e.preventDefault(); fn(); }
  };
  useEffect(() => { const on = (e) => keyRef.current(e); addEventListener('keydown', on); return () => removeEventListener('keydown', on); }, []);
  const recs = useRecordings();
  const back = () => go(['tv'], { g, ch: ch?.id });
  if (!ch) return <Empty title="Channel not found"><a href="#/tv">Back to Live TV</a></Empty>;
  const now = nowOf(epg[ch.id]), next = nextOf(epg[ch.id]);
  const recNow = recFor(recs, ch.id);

  return (
    <div className="watch">
      <LivePlayer key={ch.id} ch={ch} full title={`${org.numberOf(ch.id) ?? ''} ${ch.name}`} subtitle={now?.t} onBack={back} onZap={zap} onGuide={() => go(['tv', 'guide'], { g })}
        recording={!!recNow} onRecord={() => (recNow ? stopRecording(recNow.id) : record(ch, now))}
        onStartOver={ch.archive > 0 && now ? () => playCatchup(ch, now) : null} />
      {digits && <div className="digits">{digits}</div>}
      {banner && (
        <div className="channel-banner">
          <Logo ch={ch} size={64} />
          <div>
            <div><span className="ch-num">{org.numberOf(ch.id)}</span> <b>{ch.name}</b> <small className="muted">{groupLabel(g)}</small></div>
            {now && <div><time>{hm(now.s)}–{hm(now.e)}</time> {now.t}<span className="ch-prog wide"><i style={{ width: `${((Date.now() - now.s) / (now.e - now.s)) * 100}%` }} /></span></div>}
            {next && <div className="muted small">Next {hm(next.s)} · {next.t}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- EPG grid
const PPM = 5; // pixels per minute
const MAX_ROWS = 300;
function Guide({ org, g }) {
  const start = useMemo(() => { const d = new Date(); d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0); return d.getTime() - 3600e3; }, []);
  const end = start + 12 * 3600e3;
  const groups = [ALL, FAV, RECENT, ...org.groups];
  const rows = (org.lists[g] || []).slice(0, MAX_ROWS);
  const epg = useEpg(rows.map((c) => c.id), () => start, () => end, 5 * 60000);
  const [info, setInfo] = useState(null);
  const scroller = useRef();
  useEffect(() => { scroller.current && (scroller.current.scrollLeft = ((Date.now() - start) / 60000) * PPM - 120); }, []);
  const x = (t) => ((Math.max(start, Math.min(end, t)) - start) / 60000) * PPM;
  const ticks = Array.from({ length: 24 }, (_, i) => start + i * 1800e3);
  const open = (c, p) => {
    if (p.s <= Date.now() && Date.now() < p.e) return go(['tv', 'watch'], { g, ch: c.id });
    setInfo({ c, p });
  };

  return (
    <div className="guide">
      <div className="tv-toolbar">
        <a className="icon-btn" href={href(['tv'], { g })} aria-label="Back to Live TV"><Icon name="back" /></a>
        <h1>TV guide</h1>
        <select value={g} onChange={(e) => go(['tv', 'guide'], { g: e.target.value })} aria-label="Group">
          {groups.map((x) => <option key={x} value={x}>{groupLabel(x)} ({org.lists[x].length})</option>)}
        </select>
        {(org.lists[g] || []).length > MAX_ROWS && <span className="muted small">Showing the first {MAX_ROWS} channels — pick a group to narrow it.</span>}
      </div>
      <div className="guide-scroll" ref={scroller}>
        <div className="guide-grid" style={{ width: 200 + x(end) }}>
          <div className="guide-head">
            <div className="guide-corner" />
            <div className="guide-times" style={{ width: x(end) }}>
              {ticks.map((t) => <span key={t} style={{ left: x(t) }}>{hm(t)}</span>)}
            </div>
          </div>
          {rows.map((c) => (
            <div key={c.id} className="guide-row">
              <a className="guide-ch" href={href(['tv', 'watch'], { g, ch: c.id })}><span className="ch-num">{org.numberOf(c.id)}</span><Logo ch={c} size={28} /><span>{c.name}</span></a>
              <div className="guide-track" style={{ width: x(end) }}>
                {(epg[c.id] || []).map((p) => (
                  <button key={p.s} className={'guide-prog' + (p.s <= Date.now() && Date.now() < p.e ? ' now' : '') + (p.e <= Date.now() ? ' past' : '')}
                    style={{ left: x(p.s), width: Math.max(2, x(p.e) - x(p.s) - 2) }} onClick={() => open(c, p)} title={`${hm(p.s)}–${hm(p.e)} ${p.t}`}>
                    <b>{p.t}</b><small>{hm(p.s)}</small>
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="guide-now" style={{ left: 200 + x(Date.now()) }} />
        </div>
      </div>
      {info && (
        <div className="modal" onClick={() => setInfo(null)}>
          <div className="dialog" onClick={(e) => e.stopPropagation()}>
            <small className="muted">{info.c.name} · {new Date(info.p.s).toLocaleDateString([], { weekday: 'long' })} {hm(info.p.s)}–{hm(info.p.e)}</small>
            <h3>{info.p.t}</h3>
            {info.p.d && <p>{info.p.d}</p>}
            <div className="actions">
              {info.p.e <= Date.now() && info.c.archive > 0 && <button className="btn primary" onClick={() => playCatchup(info.c, info.p)}>⏪ Watch from start</button>}
              {info.p.e > Date.now() && <button className="btn" onClick={() => record(info.c, info.p).then(() => setInfo(null))}><span className="rec-ico">●</span>Record</button>}
              <button className="btn" onClick={() => go(['tv', 'watch'], { g, ch: info.c.id })}>Watch channel live</button>
              <button className="btn" onClick={() => setInfo(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
