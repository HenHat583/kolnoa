import { useEffect, useRef, useState } from 'react';
import { Poster, Select, Spinner, Empty, useAddons, useOnScreen } from '../components.jsx';
import { catalogsOf, extrasOf, fetchResource } from '../lib/addons.js';
import { useRoute, go } from '../lib/router.js';

const browsable = (catalog) => extrasOf(catalog).every((e) => !e.isRequired || (e.options?.length && e.name !== 'search'));

export default function Discover() {
  const addons = useAddons();
  const { parts, query } = useRoute();
  const all = catalogsOf(addons).filter(({ catalog }) => browsable(catalog));
  const types = [...new Set(all.map(({ catalog }) => catalog.type))];
  const type = parts[2] || types[0];
  const ofType = all.filter(({ catalog }) => catalog.type === type);
  const sel = ofType.find(({ addon, catalog }) => addon.transportUrl === parts[1] && catalog.id === parts[3]) || ofType[0];

  const extras = sel ? extrasOf(sel.catalog).filter((e) => e.options?.length && e.name !== 'search' && e.name !== 'skip') : [];
  const extraValues = Object.fromEntries(extras.map((e) => [e.name, query.get(e.name) || (e.isRequired ? e.options[0] : '')]));

  const [items, setItems] = useState([]);
  const [state, setState] = useState({ loading: true, done: false, error: null });
  const key = sel ? JSON.stringify([sel.addon.transportUrl, type, sel.catalog.id, extraValues]) : '';

  const gen = useRef(0);
  const loadPage = async (skip, reset) => {
    if (!sel) return;
    const g = reset ? ++gen.current : gen.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const { metas = [] } = await fetchResource(sel.addon, 'catalog', type, sel.catalog.id, { ...extraValues, skip: skip || undefined });
      if (g !== gen.current) return;
      setItems((prev) => {
        const base = reset ? [] : prev;
        const seen = new Set(base.map((m) => m.id));
        return [...base, ...metas.filter((m) => !seen.has(m.id))];
      });
      const canPage = extrasOf(sel.catalog).some((e) => e.name === 'skip');
      setState({ loading: false, done: !metas.length || !canPage, error: null });
    } catch (error) {
      if (g === gen.current) setState({ loading: false, done: true, error });
    }
  };

  useEffect(() => { setItems([]); loadPage(0, true); }, [key]);
  const sentinel = useOnScreen(() => { if (!state.loading && !state.done) loadPage(items.length); });

  const nav = (t, s, ex) => go(['discover', s.addon.transportUrl, t, s.catalog.id], ex);
  if (!all.length) return <div className="page"><Empty title="Nothing to discover">Install catalog addons on the <a href="#/addons">Addons</a> page.</Empty></div>;

  return (
    <div className="page discover">
      <h1 className="page-title">Discover</h1>
      <div className="filters">
        <Select label="Type" value={type} options={types} onChange={(t) => nav(t, all.find(({ catalog }) => catalog.type === t), {})} />
        <Select
          label="Catalog"
          value={sel ? `${sel.addon.transportUrl}|${sel.catalog.id}` : ''}
          options={ofType.map(({ addon, catalog }) => ({ value: `${addon.transportUrl}|${catalog.id}`, label: `${catalog.name || catalog.id} (${addon.manifest.name})` }))}
          onChange={(v) => nav(type, ofType.find(({ addon, catalog }) => `${addon.transportUrl}|${catalog.id}` === v), {})}
        />
        {extras.map((e) => (
          <Select
            key={e.name}
            label={e.name[0].toUpperCase() + e.name.slice(1)}
            value={extraValues[e.name]}
            options={[...(e.isRequired ? [] : [{ value: '', label: 'All' }]), ...e.options.map((o) => ({ value: o, label: o }))]}
            onChange={(v) => nav(type, sel, { ...extraValues, [e.name]: v })}
          />
        ))}
      </div>
      {state.error && <p className="error">{state.error.message}</p>}
      <div className="grid">{items.map((m) => <Poster key={m.id} item={m} />)}</div>
      {state.loading && <Spinner />}
      {!state.loading && !items.length && !state.error && <Empty title="No results" />}
      <div ref={sentinel} className="load-more">
        {!state.loading && !state.done && <button className="btn" onClick={() => loadPage(items.length)}>Load more</button>}
      </div>
    </div>
  );
}
