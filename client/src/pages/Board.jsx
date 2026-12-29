import { useEffect, useMemo, useState } from 'react';
import { useSettings } from '../components.jsx';
import { Row, Poster, Icon, TitleLogo, useAddons, useLibrary, useAsync, Empty } from '../components.jsx';
import { catalogsOf, requiredExtras, fetchResource } from '../lib/addons.js';
import { continueWatching, dismissContinue } from '../lib/store.js';
import { href, morphFrom } from '../lib/router.js';
import { setAmbient } from '../lib/ambient.js';
import { large, fmtLeft } from '../lib/util.js';

const TYPE_LABEL = { movie: 'Movies', series: 'Series', tv: 'Channels', channel: 'Channels' };
export const typeLabel = (t) => TYPE_LABEL[t] || (t ? t[0].toUpperCase() + t.slice(1) : '');

// Home's filters (BobTV's): All / Series / Movies and a fourth one (Settings › Home: Anime or Family).
const isAnimeCat = (a, c) => [a.manifest?.name, c.id, c.name].some((x) => /anime/i.test(x || ''));
const hasGenre = (c, g) => (c.extra || []).some((e) => e.name === 'genre' && (e.options || []).includes(g));
const VIDEO = ['movie', 'series'];
export function homeRows(catalogs, cat) {
  const rows = cat === 'series' ? catalogs.filter(({ addon, catalog }) => catalog.type === 'series' && !isAnimeCat(addon, catalog))
    : cat === 'movies' ? catalogs.filter(({ addon, catalog }) => catalog.type === 'movie' && !isAnimeCat(addon, catalog))
    : cat === 'anime' ? catalogs.filter(({ addon, catalog }) => isAnimeCat(addon, catalog))
    : cat === 'family' ? ['Family', 'Animation'].flatMap((g) => catalogs.filter(({ catalog }) => VIDEO.includes(catalog.type) && hasGenre(catalog, g)).map((r) => ({ ...r, extra: { genre: g } })))
    : catalogs;
  return rows.slice(0, 16);
}
function topRows(rows, cat) {
  const v = rows.filter(({ catalog }) => VIDEO.includes(catalog.type));
  const best = (t) => { const l = v.filter(({ catalog }) => catalog.type === t); return l.find(({ catalog }) => catalog.id === 'top') || l[0]; };
  return cat === 'anime' || cat === 'family' ? v.slice(0, 2) : [best('movie'), best('series')].filter(Boolean);
}
const CAT_LABEL = { all: 'All', series: 'Series', movies: 'Movies', anime: 'Anime', family: 'Family' };
const TOP_LABEL = { all: 'Top 10 this week', series: 'Top 10 series this week', movies: 'Top 10 movies this week', anime: 'Top 10 anime this week', family: 'Top 10 for the family this week' };

/** Big outlined numbers, the poster over each one's side. */
function TopTen({ rows, cat }) {
  const s = useAsync(async () => {
    const lists = await Promise.all(rows.map(({ addon, catalog, extra }) => fetchResource(addon, 'catalog', catalog.type, catalog.id, extra).then((r) => r.metas || []).catch(() => [])));
    const seen = new Set(), out = [];
    for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) { const m = l[i]; if (m?.poster && !seen.has(m.id)) { seen.add(m.id); out.push(m); } }
    return out.slice(0, 10);
  }, [rows.map((r) => r.addon.transportUrl + r.catalog.type + r.catalog.id + JSON.stringify(r.extra || {})).join()]);
  const items = s.data || [];
  if (!s.loading && items.length < 5) return null;
  return (
    <Row title={TOP_LABEL[cat]} loading={s.loading}>
      {items.map((m, i) => <div key={m.id} className="rank"><b className="rank-n">{i + 1}</b><Poster item={m} /></div>)}
    </Row>
  );
}

function CatalogRow({ addon, catalog, extra }) {
  const s = useAsync(() => fetchResource(addon, 'catalog', catalog.type, catalog.id, extra), [addon.transportUrl, catalog.type, catalog.id, JSON.stringify(extra || {})]);
  const items = (s.data?.metas || []).slice(0, 20);
  if (!s.loading && !s.error && !items.length) return null;
  return (
    <Row
      title={(catalog.name || catalog.id) + (extra?.genre ? ` · ${extra.genre}` : '')}
      kind={typeLabel(catalog.type)}
      seeAll={href(['discover', addon.transportUrl, catalog.type, catalog.id])}
      items={items}
      loading={s.loading}
      error={s.error && `${addon.manifest.name}: ${s.error.message}`}
    />
  );
}

/** "S2 E4" from a video id like tt123:2:4. */
const epOf = (id) => { const m = /:(\d+):(\d+)$/.exec(id || ''); return m ? `S${m[1]} E${m[2]}` : ''; };

/** The first catalog's top titles with artwork, one at a time: backdrop, logo, a line of facts, Play and More info. */
function Hero({ addon, catalog }) {
  const s = useAsync(() => fetchResource(addon, 'catalog', catalog.type, catalog.id), [addon.transportUrl, catalog.type, catalog.id]);
  const items = useMemo(() => (s.data?.metas || []).filter((m) => m.background && m.description).slice(0, 6), [s.data]);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || items.length < 2) return;
    const t = setTimeout(() => setI((x) => (x + 1) % items.length), 9000);
    return () => clearTimeout(t);
  }, [i, paused, items.length]);
  const lit = items.length ? large(items[i % items.length].background) : null;
  // The room light follows the poster under the mouse / focus; the rotating hero only takes it back when nothing is picked.
  useEffect(() => { if (lit && !document.querySelector('.poster:hover, .poster:focus-visible')) setAmbient(lit); }, [lit]);
  if (!items.length) return s.loading ? <div className="hero hero-skeleton" /> : null;
  const cur = i % items.length;
  const m = items[cur];
  const facts = [m.releaseInfo, m.runtime, ...(m.genres || []).slice(0, 3)].filter(Boolean);
  const play = m.type === 'movie' ? href(['player'], { type: 'movie', id: m.id, video: m.behaviorHints?.defaultVideoId || m.id }) : href(['detail', m.type, m.id]);
  return (
    <section className="hero" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setPaused(false)} aria-roledescription="carousel" aria-label="Featured">
      {items.map((x, k) => <div key={x.id} className={'hero-bg' + (k === cur ? ' on' : '')} style={{ backgroundImage: `url("${large(x.background)}")` }} />)}
      <div className="hero-body" key={m.id}>
        <TitleLogo src={m.logo} name={m.name} className="hero-logo" tagClass="hero-title" />
        <div className="hero-facts">
          {m.imdbRating && <span className="rating"><Icon name="star" size={14} />{m.imdbRating}</span>}
          {facts.map((f) => <span key={f}>{f}</span>)}
        </div>
        <p className="hero-desc">{m.description}</p>
        <div className="actions">
          <a className="btn primary big" href={play}><Icon name={m.type === 'movie' ? 'play' : 'list'} size={20} />{m.type === 'movie' ? 'Play' : 'Episodes'}</a>
          <a className="btn big" href={href(['detail', m.type, m.id])} onClick={(e) => morphFrom(e.currentTarget.closest('.hero').querySelector('.hero-bg.on'))}><Icon name="info" size={20} />More info</a>
        </div>
      </div>
      {items.length > 1 && (
        <div className="hero-steps" role="tablist">
          {items.map((x, k) => (
            <button key={x.id} role="tab" aria-selected={k === cur} aria-label={x.name} className={k === cur ? (paused ? 'on held' : 'on') : k < cur ? 'done' : ''} onClick={() => setI(k)}><i /></button>
          ))}
        </div>
      )}
    </section>
  );
}

export default function Board() {
  const addons = useAddons();
  const library = useLibrary();
  const cw = useMemo(() => continueWatching(library), [library]);
  const settings = useSettings();
  const cats = ['all', 'series', 'movies', settings.tab4 === 'family' ? 'family' : 'anime'];
  const [cat, setCat] = useState('all');
  const all = catalogsOf(addons).filter(({ catalog }) => requiredExtras(catalog).length === 0);
  const catalogs = homeRows(all, cats.includes(cat) ? cat : 'all');
  const tops = topRows(catalogs, cat);
  const featured = tops[0] || catalogs.find(({ catalog }) => ['movie', 'series'].includes(catalog.type));
  const top = <TopTen key={'top' + cat} rows={tops} cat={cat} />;
  return (
    <div className="page board">
      <div className="cats" role="tablist">{cats.map((c) => <button key={c} role="tab" aria-selected={c === cat} className={c === cat ? 'on' : ''} onClick={() => setCat(c)}>{CAT_LABEL[c]}</button>)}</div>
      {featured && <Hero key={cat} addon={featured.addon} catalog={featured.catalog} />}
      <div className="board-rows">
        {cat !== 'all' && top}
        {cw.length > 0 && (
          <Row wide title="Continue watching" seeAll={href(['library'], { sort: 'lastWatched' })}>
            {cw.map((i) => (
              <Poster
                key={i._id}
                wide
                item={{ ...i, subtitle: epOf(i.state.video_id) }}
                left={i.state.upNext ? 'Up next' : i.state.duration > i.state.timeOffset ? fmtLeft(i.state.duration - i.state.timeOffset) : ''}
                to={href(['detail', i.type, i._id, i.type === 'series' ? i.state.video_id : null])}
                progress={i.state.duration ? i.state.timeOffset / i.state.duration : 0}
                onDismiss={() => dismissContinue(i._id)}
              />
            ))}
          </Row>
        )}
        {cat === 'all' && top}
        {catalogs.map(({ addon, catalog, extra }) => <CatalogRow key={addon.transportUrl + catalog.type + catalog.id + (extra?.genre || '')} addon={addon} catalog={catalog} extra={extra} />)}
      </div>
      {!catalogs.length && <Empty title="No catalogs">Install an addon that provides catalogs from the <a href="#/addons">Addons</a> page.</Empty>}
    </div>
  );
}
