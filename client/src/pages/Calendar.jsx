import { Icon, Spinner, Empty, useLibrary } from '../components.jsx';
import { useSeriesVideos } from '../lib/series.js';
import { useRoute, go, href } from '../lib/router.js';
import { episodeLabel } from '../lib/util.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const ymd = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export default function Calendar() {
  const { query } = useRoute();
  const library = useLibrary();
  const videos = useSeriesVideos();
  const today = new Date();
  const [y, m] = (query.get('month') || `${today.getFullYear()}-${today.getMonth() + 1}`).split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // Monday-first
  const nav = (d) => { const n = new Date(y, m - 1 + d, 1); go(['calendar'], { month: `${n.getFullYear()}-${n.getMonth() + 1}` }); };

  const hasSeries = Object.values(library).some((i) => !i.removed && i.type === 'series');
  const inMonth = (videos || []).filter(({ date }) => date.getFullYear() === y && date.getMonth() === m - 1);
  const byDay = new Map();
  for (const e of inMonth) byDay.set(ymd(e.date), [...(byDay.get(ymd(e.date)) || []), e]);

  return (
    <div className="page calendar">
      <div className="cal-head">
        <button className="icon-btn" onClick={() => nav(-1)} aria-label="Previous month"><Icon name="back" /></button>
        <h1>{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h1>
        <button className="icon-btn" onClick={() => nav(1)} aria-label="Next month"><Icon name="forward" /></button>
        <button className="btn" onClick={() => go(['calendar'])}>Today</button>
      </div>
      {!hasSeries && <Empty icon="calendar" title="No series in your library">Add series to your library to see their upcoming episodes here.</Empty>}
      {hasSeries && !videos && <Spinner label="Loading episodes…" />}
      {hasSeries && videos && (
        <>
          <div className="cal-grid">
            {WEEKDAYS.map((d) => <div key={d} className="cal-wd">{d}</div>)}
            {Array.from({ length: lead }, (_, i) => <div key={'x' + i} className="cal-day blank" />)}
            {Array.from({ length: days }, (_, i) => {
              const d = new Date(y, m - 1, i + 1);
              const list = byDay.get(ymd(d)) || [];
              return (
                <div key={i} className={'cal-day' + (ymd(d) === ymd(today) ? ' today' : '') + (list.length ? ' has' : '')}>
                  <span className="cal-num">{i + 1}</span>
                  {list.map(({ item, video }) => (
                    <a key={video.id} href={href(['detail', 'series', item._id, video.id])} className="cal-ep" title={`${item.name} ${episodeLabel(video)}`}>
                      <img src={item.poster} alt="" loading="lazy" />
                      <span>{item.name} <b>{episodeLabel(video)}</b></span>
                    </a>
                  ))}
                </div>
              );
            })}
          </div>
          <ul className="cal-list">
            {inMonth.map(({ item, video, date }) => (
              <li key={video.id}>
                <a href={href(['detail', 'series', item._id, video.id])}>
                  <time>{date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</time>
                  <b>{item.name}</b> <span>{episodeLabel(video)} · {video.title || video.name}</span>
                </a>
              </li>
            ))}
            {!inMonth.length && <li className="muted">No episodes this month.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
