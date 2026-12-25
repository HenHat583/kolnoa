import { useEffect, useMemo, useState } from 'react';
import { Icon, Spinner, Empty, useAddons, useLibrary, useAsync } from '../components.jsx';
import { getMeta } from '../lib/addons.js';
import { addToLibrary, removeFromLibrary, setWatched } from '../lib/store.js';
import { useRoute, go, href } from '../lib/router.js';
import { b64, fmtTime, episodeLabel, releasedOf, sortVideos } from '../lib/util.js';

export const trailerOf = (meta) => meta.trailerStreams?.[0]?.ytId || meta.trailers?.find((t) => t.type === 'Trailer')?.source || meta.trailers?.[0]?.source;
export const linksOf = (meta, cat) => (meta.links || []).filter((l) => l.category === cat).map((l) => l.name);
const ENT = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', '#39': "'" };
export const listOf = (meta, field, cat) => {
  const v = meta[field];
  // Cinemeta sends some names HTML-escaped ("Judith O&apos;Dea").
  return (Array.isArray(v) && v.length ? v : linksOf(meta, cat)).map((s) => String(s).replace(/&(amp|apos|quot|lt|gt|#39);/g, (_, e) => ENT[e]));
};

export const playStream = ({ stream, addon, type, id, videoId, t }) => {
  if (stream.externalUrl && !stream.url && !stream.infoHash && !stream.ytId) return window.open(stream.externalUrl, '_blank', 'noopener');
  go(['player'], { type, id, video: videoId, t, s: b64({ ...stream, _addon: addon?.transportUrl, _addonName: addon?.manifest.name }) });
};
// The player picks the source itself (see Player.jsx); t=0 starts over.
const playerHref = (type, id, videoId, t) => href(['player'], { type, id, video: videoId, t });

export default function Detail() {
  const addons = useAddons();
  const library = useLibrary();
  const { parts } = useRoute();
  const [, type, id, videoId] = parts;
  useEffect(() => { if (id?.startsWith('iptv:c:')) location.replace(href(['tv', 'watch'], { ch: id.slice(7) })); }, [id]);
  const s = useAsync(() => getMeta(addons, type, id), [type, id, addons.length]);
  const [trailer, setTrailer] = useState(null);
  const [logoBroken, setLogoBroken] = useState(false);
  const meta = s.data;
  const item = library[id];

  if (s.loading) return <div className="page"><Spinner /></div>;
  if (s.error) return <div className="page"><Empty title="Couldn't load details">{s.error.message}</Empty></div>;

  const hasEpisodes = meta.videos?.length > 0 && !(meta.videos.length === 1 && meta.videos[0].id === meta.id);
  const movieVideo = meta.behaviorHints?.defaultVideoId || (meta.videos?.length === 1 ? meta.videos[0].id : meta.id);
  const activeVideo = hasEpisodes ? videoId : movieVideo;
  const nextEp = hasEpisodes ? nextEpisode(meta.videos, item, videoId) : null;
  const watched = new Set(item?.state.watched || []);
  const inLib = item && !item.removed;
  const genres = listOf(meta, 'genres', 'Genres').length ? listOf(meta, 'genres', 'Genres') : meta.genre || [];
  const cast = listOf(meta, 'cast', 'Cast');
  const directors = listOf(meta, 'director', 'Directors');
  const writers = listOf(meta, 'writer', 'Writers');
  const imdb = (meta.links || []).find((l) => l.category === 'imdb') || (meta.imdb_id && { url: `https://www.imdb.com/title/${meta.imdb_id}` });
  const ytTrailer = trailerOf(meta);

  return (
    <div className="detail">
      {meta.background && <div className="detail-bg" style={{ backgroundImage: `url("${meta.background}")` }} />}
      <div className="detail-info">
        {meta.logo && !logoBroken ? <img className="detail-logo" src={meta.logo} alt={meta.name} onError={() => setLogoBroken(true)} /> : <h1>{meta.name}</h1>}
        <div className="meta-line">
          {meta.runtime && <span>{meta.runtime}</span>}
          {meta.releaseInfo && <span>{meta.releaseInfo}</span>}
          {meta.imdbRating && <span className="rating"><Icon name="star" size={14} /> {meta.imdbRating}</span>}
          {meta.status && <span>{meta.status}</span>}
        </div>
        {genres.length > 0 && <div className="chips">{genres.map((g) => <span key={g} className="chip">{g}</span>)}</div>}
        {meta.description && <p className="description">{meta.description}</p>}
        <dl className="credits">
          {cast.length > 0 && <><dt>Cast</dt><dd>{cast.slice(0, 8).join(', ')}</dd></>}
          {directors.length > 0 && <><dt>Directors</dt><dd>{directors.join(', ')}</dd></>}
          {writers.length > 0 && <><dt>Writers</dt><dd>{writers.slice(0, 5).join(', ')}</dd></>}
        </dl>
        <div className="actions">
          {!hasEpisodes && <PlayButtons type={type} id={meta.id} videoId={movieVideo} item={item} />}
          {nextEp && <PlayButtons type={type} id={meta.id} videoId={nextEp.id} item={item} label={episodeLabel(nextEp)} />}
          <button className={'btn' + (inLib ? ' active' : '')} onClick={() => (inLib ? removeFromLibrary(id) : addToLibrary(meta))}>
            <Icon name={inLib ? 'check' : 'plus'} size={18} />{inLib ? 'In library' : 'Add to library'}
          </button>
          {ytTrailer && <button className="btn" onClick={() => setTrailer(ytTrailer)}><Icon name="play" size={16} />Trailer</button>}
          {!hasEpisodes && (
            <button className={'btn' + (watched.has(movieVideo) ? ' active' : '')} onClick={() => setWatched(meta, [movieVideo], !watched.has(movieVideo))}>
              <Icon name="check" size={18} />{watched.has(movieVideo) ? 'Watched' : 'Mark watched'}
            </button>
          )}
          {imdb && <a className="btn" href={imdb.url} target="_blank" rel="noreferrer"><Icon name="external" size={16} />IMDb</a>}
        </div>
      </div>
      {hasEpisodes && <aside className="detail-side"><Episodes meta={meta} item={item} focus={activeVideo} /></aside>}
      {trailer && (
        <div className="modal" onClick={() => setTrailer(null)}>
          <iframe title="Trailer" src={`https://www.youtube-nocookie.com/embed/${trailer}?autoplay=1`} allow="autoplay; fullscreen" allowFullScreen />
        </div>
      )}
    </div>
  );
}

/** The episode the Play button offers: the one asked for, the one in progress or up next, else the first unwatched one out. */
export function nextEpisode(videos, item, wanted) {
  const list = sortVideos(videos);
  const watched = new Set(item?.state.watched || []);
  const out = (v) => !releasedOf(v) || new Date(releasedOf(v)) <= Date.now();
  return list.find((v) => v.id === wanted)
    || list.find((v) => v.id === item?.state.video_id && !watched.has(v.id) && (item.state.timeOffset > 0 || item.state.upNext))
    || list.find((v) => (v.season ?? 0) !== 0 && !watched.has(v.id) && out(v))
    || list[0];
}

function PlayButtons({ type, id, videoId, item, label }) {
  const resume = item?.state.video_id === videoId && item.state.timeOffset > 0 ? item.state.timeOffset : 0;
  const what = label ? ` ${label}` : '';
  return (
    <>
      <a className="btn primary big" href={playerHref(type, id, videoId)}><Icon name="play" size={20} />{resume ? `Resume${what} · ${fmtTime(resume)}` : `Play${what}`}</a>
      {resume > 0 && <a className="btn" href={playerHref(type, id, videoId, 0)}>Start over</a>}
    </>
  );
}

function Episodes({ meta, item, focus }) {
  const videos = useMemo(() => sortVideos(meta.videos), [meta]);
  const seasons = [...new Set(videos.map((v) => v.season ?? 0))].sort((a, b) => (a === 0) - (b === 0) || a - b);
  const current = videos.find((v) => v.id === (focus || item?.state.video_id));
  const [season, setSeason] = useState(current?.season ?? seasons[0]);
  useEffect(() => { setSeason(current?.season ?? seasons[0]); }, [meta.id]);
  const list = videos.filter((v) => (v.season ?? 0) === season);
  const watched = new Set(item?.state.watched || []);
  const now = Date.now();
  const allWatched = list.length > 0 && list.every((v) => watched.has(v.id));

  return (
    <div className="episodes">
      <div className="episodes-head">
        <select value={season} onChange={(e) => setSeason(+e.target.value)} aria-label="Season">
          {seasons.map((s) => <option key={s} value={s}>{s === 0 ? 'Specials' : `Season ${s}`}</option>)}
        </select>
        <button className="link-btn" onClick={() => setWatched(meta, list.map((v) => v.id), !allWatched)}>{allWatched ? 'Unmark season' : 'Mark season watched'}</button>
      </div>
      <ul>
        {list.map((v) => {
          const future = releasedOf(v) && new Date(releasedOf(v)) > now;
          const isCur = item?.state.video_id === v.id && item.state.timeOffset > 0;
          return (
            <li key={v.id} className={'episode' + (future ? ' future' : '') + (watched.has(v.id) ? ' watched' : '')}>
              <a href={playerHref(meta.type, meta.id, v.id)}>
                <div className="ep-thumb">
                  {v.thumbnail ? <img src={v.thumbnail} alt="" loading="lazy" /> : <Icon name="film" />}
                  {isCur && <div className="progress"><i style={{ width: `${(item.state.timeOffset / item.state.duration) * 100}%` }} /></div>}
                </div>
                <div className="ep-text">
                  <b>{v.episode ?? v.number}. {v.title || v.name || `Episode ${v.episode ?? v.number}`}</b>
                  {releasedOf(v) && <small>{new Date(releasedOf(v)).toLocaleDateString()}{future ? ' · upcoming' : ''}</small>}
                  {v.overview && <p>{v.overview}</p>}
                </div>
              </a>
              <button className={'watch-toggle' + (watched.has(v.id) ? ' on' : '')} aria-label={watched.has(v.id) ? 'Mark unwatched' : 'Mark watched'} onClick={() => setWatched(meta, [v.id], !watched.has(v.id))}>
                <Icon name="check" size={16} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
