import { Poster, Select, Empty, useLibrary } from '../components.jsx';
import { useRoute, go } from '../lib/router.js';

const SORTS = [
  { value: 'lastWatched', label: 'Last watched', fn: (a, b) => new Date(b.state.lastWatched || 0) - new Date(a.state.lastWatched || 0) },
  { value: 'added', label: 'Recently added', fn: (a, b) => new Date(b._ctime) - new Date(a._ctime) },
  { value: 'name', label: 'A–Z', fn: (a, b) => a.name.localeCompare(b.name) },
  { value: 'watched', label: 'Times watched', fn: (a, b) => b.state.timesWatched - a.state.timesWatched },
];

export default function Library() {
  const library = useLibrary();
  const { query } = useRoute();
  const items = Object.values(library).filter((i) => !i.removed);
  const types = [...new Set(items.map((i) => i.type))];
  const type = query.get('type') || '';
  const sort = SORTS.find((s) => s.value === query.get('sort')) || SORTS[0];
  const shown = items.filter((i) => !type || i.type === type).sort(sort.fn);
  const set = (k, v) => go(['library'], { type, sort: sort.value, [k]: v });

  return (
    <div className="page">
      <h1 className="page-title">My List</h1>
      <div className="filters">
        <Select label="Type" value={type} options={[{ value: '', label: 'All' }, ...types.map((t) => ({ value: t, label: t }))]} onChange={(v) => set('type', v)} />
        <Select label="Sort" value={sort.value} options={SORTS} onChange={(v) => set('sort', v)} />
        <span className="muted small">{shown.length} items</span>
      </div>
      {shown.length
        ? <div className="grid">{shown.map((i) => <Poster key={i._id} item={i} progress={i.state.duration ? i.state.timeOffset / i.state.duration : 0} />)}</div>
        : <Empty icon="library" title="Your library is empty">Add movies and series with the “Add to library” button on their page.</Empty>}
    </div>
  );
}
