import { useEffect, useMemo, useState } from 'react';
import { Row, Poster, Icon, TitleLogo, useAddons, useLibrary, useAsync, Empty } from '../components.jsx';
import { catalogsOf, requiredExtras, fetchResource } from '../lib/addons.js';
import { continueWatching, dismissContinue } from '../lib/store.js';
import { href, morphFrom } from '../lib/router.js';
import { setAmbient } from '../lib/ambient.js';
import { large, fmtLeft } from '../lib/util.js';

const TYPE_LABEL = { movie: 'Movies', series: 'Series', tv: 'Channels', channel: 'Channels' };
export const typeLabel = (t) => TYPE_LABEL[t] || (t ? t[0].toUpperCase() + t.slice(1) : '');

function CatalogRow({ addon, catalog }) {
  const s = useAsync(() => fetchResource(addon, 'catalog', catalog.type, catalog.id), [addon.transportUrl, catalog.type, catalog.id]);
  const items = (s.data?.metas || []).slice(0, 20);
  if (!s.loading && !s.error && !items.length) return null;
  return (
    <Row
      title={catalog.name || catalog.id}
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
  const catalogs = catalogsOf(addons).filter(({ catalog }) => requiredExtras(catalog).length === 0);
  const featured = catalogs.find(({ catalog }) => ['movie', 'series'].includes(catalog.type));
  return (
    <div className="page board">
      {featured && <Hero addon={featured.addon} catalog={featured.catalog} />}
      <div className="board-rows">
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
        {catalogs.map(({ addon, catalog }) => <CatalogRow key={addon.transportUrl + catalog.type + catalog.id} addon={addon} catalog={catalog} />)}
      </div>
      {!catalogs.length && <Empty title="No catalogs">Install an addon that provides catalogs from the <a href="#/addons">Addons</a> page.</Empty>}
    </div>
  );
}
