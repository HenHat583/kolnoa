import { useMemo } from 'react';
import { Row, Poster, useAddons, useLibrary, useAsync, Empty } from '../components.jsx';
import { catalogsOf, requiredExtras, fetchResource } from '../lib/addons.js';
import { continueWatching, dismissContinue } from '../lib/store.js';
import { href } from '../lib/router.js';

function CatalogRow({ addon, catalog }) {
  const s = useAsync(() => fetchResource(addon, 'catalog', catalog.type, catalog.id), [addon.transportUrl, catalog.type, catalog.id]);
  const items = (s.data?.metas || []).slice(0, 20);
  if (!s.loading && !s.error && !items.length) return null;
  return (
    <Row
      title={`${catalog.name || catalog.id} · ${catalog.type}`}
      seeAll={href(['discover', addon.transportUrl, catalog.type, catalog.id])}
      items={items}
      loading={s.loading}
      error={s.error && `${addon.manifest.name}: ${s.error.message}`}
    />
  );
}

export default function Board() {
  const addons = useAddons();
  const library = useLibrary();
  const cw = useMemo(() => continueWatching(library), [library]);
  const catalogs = catalogsOf(addons).filter(({ catalog }) => requiredExtras(catalog).length === 0);
  return (
    <div className="page board">
      {cw.length > 0 && (
        <Row title="Continue watching" seeAll={href(['library'], { sort: 'lastWatched' })}>
          {cw.map((i) => (
            <Poster
              key={i._id}
              item={{ ...i, subtitle: i.state.upNext ? 'Up next' : undefined }}
              to={href(['detail', i.type, i._id, i.type === 'series' ? i.state.video_id : null])}
              progress={i.state.duration ? i.state.timeOffset / i.state.duration : 0}
              onDismiss={() => dismissContinue(i._id)}
            />
          ))}
        </Row>
      )}
      {catalogs.map(({ addon, catalog }) => <CatalogRow key={addon.transportUrl + catalog.type + catalog.id} addon={addon} catalog={catalog} />)}
      {!catalogs.length && <Empty title="No catalogs">Install an addon that provides catalogs from the <a href="#/addons">Addons</a> page.</Empty>}
    </div>
  );
}
