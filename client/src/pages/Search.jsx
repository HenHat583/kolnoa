import { Row, Empty, useAddons, useAsync } from '../components.jsx';
import { catalogsOf, extrasOf, fetchResource } from '../lib/addons.js';
import { useRoute } from '../lib/router.js';

function SearchRow({ addon, catalog, q }) {
  const s = useAsync(() => fetchResource(addon, 'catalog', catalog.type, catalog.id, { search: q }), [addon.transportUrl, catalog.id, catalog.type, q]);
  const items = s.data?.metas || [];
  if (!s.loading && !s.error && !items.length) return null;
  return <Row title={`${catalog.name || catalog.id} · ${catalog.type}`} items={items} loading={s.loading} error={s.error && `${addon.manifest.name}: ${s.error.message}`} />;
}

export default function Search() {
  const addons = useAddons();
  const q = useRoute().query.get('q') || '';
  const catalogs = catalogsOf(addons).filter(({ catalog }) => extrasOf(catalog).some((e) => e.name === 'search')
    && extrasOf(catalog).every((e) => !e.isRequired || e.name === 'search'));
  if (!q) return <div className="page"><Empty icon="search" title="Search">Type a title in the search bar.</Empty></div>;
  return (
    <div className="page">
      <h1 className="page-title">Results for “{q}”</h1>
      {catalogs.map(({ addon, catalog }) => <SearchRow key={addon.transportUrl + catalog.type + catalog.id} addon={addon} catalog={catalog} q={q} />)}
      {!catalogs.length && <Empty icon="search" title="No searchable catalogs">Install an addon with search support.</Empty>}
    </div>
  );
}
