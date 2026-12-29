import { useEffect, useState } from 'react';
import { Poster, Row, Icon, useAsync } from '../components.jsx';
import { useStore } from '../lib/store.js';
import { href, useRoute } from '../lib/router.js';
import { ALL } from '../lib/tv.js';

// Streaming services (BobTV's Networks): the public TMDB Stremio addon's watch-provider lists, with IMDb ids.
export const SERVICES = [
  ['nfx', 'Netflix', '#E50914', '#5C0306'], ['amp', 'Prime Video', '#1A98FF', '#0A3A6B'], ['dnp', 'Disney+', '#1E5BC6', '#0A1C45'],
  ['atp', 'Apple TV+', '#4A4A50', '#121214'], ['hbm', 'HBO Max', '#2B4BFF', '#0B1470'], ['hlu', 'Hulu', '#17B86A', '#07452A'],
  ['pmp', 'Paramount+', '#0064FF', '#00205E'], ['pcp', 'Peacock', '#6B4BD8', '#1B1240'], ['cru', 'Crunchyroll', '#F47521', '#6B2A06'], ['dpe', 'Discovery+', '#2175D9', '#0A2850'],
];
// Written out by hand: the addon reads the config in this key order (else it answers with TMDB ids).
const config = (id) => encodeURIComponent(`{"language":"en-US","catalogs":[${['movie', 'series'].map((t) => `{"id":"streaming.${id}","type":"${t}","enabled":true}`).join(',')}],"streaming":["${id}"],"returnImdbId":true}`);
const titles = (id, type) => fetch(`https://tmdb.elfhosted.com/${config(id)}/catalog/${type}/streaming.${id}.json`).then((r) => r.json())
  .then((j) => (j.metas || []).filter((m) => m.id?.startsWith('tt')).map((m) => ({ ...m, type: m.type || type })));

function Service({ id }) {
  const [type, setType] = useState('series');
  const s = useAsync(() => titles(id, type), [id, type]);
  const name = SERVICES.find((x) => x[0] === id)?.[1] || id;
  return (
    <div className="page">
      <h1 className="page-title">{name}</h1>
      <div className="cats inline">{[['series', 'Series'], ['movie', 'Movies']].map(([t, l]) => <button key={t} className={t === type ? 'on' : ''} onClick={() => setType(t)}>{l}</button>)}</div>
      <div className="grid">{(s.data || []).map((m) => <Poster key={m.id} item={m} />)}</div>
    </div>
  );
}

/** Browse (BobTV's): Live TV first (channels, the guide, recordings), then the streaming services and every catalog. */
export default function Browse() {
  const { parts } = useRoute();
  const sources = useStore((s) => s.iptvSources || []);
  const recent = useStore((s) => s.tv?.recent || []);
  const [channels, setChannels] = useState(null);
  useEffect(() => {
    if (!sources.length) return setChannels([]);
    fetch('/api/iptv/channels').then((r) => r.json()).then((all) => {
      const first = recent.map((id) => all.find((c) => c.id === id)).filter(Boolean);
      setChannels([...new Map([...first, ...all].map((c) => [c.id, c])).values()].slice(0, 24));
    }).catch(() => setChannels([]));
  }, [sources.length]);
  if (parts[1]) return <Service id={parts[1]} />;
  const card = (title, sub, to, icon) => <a className="browse-card" href={to}><div><b>{title}</b><span>{sub}</span></div><Icon name={icon} size={26} /></a>;
  return (
    <div className="page browse">
      <h1 className="page-title">Browse</h1>
      {sources.length ? (
        <Row title="Live TV" seeAll={href(['tv'])}>
          {(channels || []).map((c) => (
            <a key={c.id} className="channel-tile" href={href(['tv', 'watch'], { g: ALL, ch: c.id })}>
              <span className="channel-logo">{c.logo ? <img src={c.logo} alt="" loading="lazy" /> : <b>{c.name}</b>}</span><span className="channel-name">{c.name}</span>
            </a>
          ))}
        </Row>
      ) : <section><h2>Live TV</h2>{card('Add your IPTV playlist', 'Settings › IPTV playlists', '#/settings', 'tv')}</section>}
      <section className="browse-cards">
        {sources.length > 0 && card('TV guide', "What's on now and tonight", href(['tv', 'guide'], { g: ALL }), 'calendar')}
        {sources.length > 0 && card('Recordings', 'What you recorded, and what will be', '#/recordings', 'rec')}
        {card('Calendar', 'New and upcoming episodes', '#/calendar', 'calendar')}
        {card('Discover', 'Every catalog of your addons, by genre', '#/discover', 'discover')}
      </section>
      <section>
        <h2>Streaming services</h2>
        <div className="services">
          {SERVICES.map(([id, name, a, b]) => <a key={id} className="service" href={href(['browse', id])} style={{ background: `linear-gradient(${a}, ${b})` }}><img src={`networks/${id}.png`} alt={name} /></a>)}
        </div>
      </section>
    </div>
  );
}
