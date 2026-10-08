import { useState } from 'react';
import { Icon, Spinner, Select, Empty, useAddons, useAsync } from '../components.jsx';
import { COLLECTIONS, baseOf, normalizeUrl } from '../lib/addons.js';
import { installAddon, uninstallAddon, moveAddon } from '../lib/store.js';
import { useRoute, go } from '../lib/router.js';

const loadCollection = (url) => fetch(url).then((r) => r.json());

function AddonCard({ addon, installed, index, count }) {
  const { manifest, transportUrl } = addon;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const configurable = manifest.behaviorHints?.configurable || manifest.behaviorHints?.configurationRequired;
  const needsConfig = manifest.behaviorHints?.configurationRequired && !installed;
  const act = async (fn) => {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div className="addon-card">
      <div className="addon-logo">{manifest.logo ? <img src={manifest.logo} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : <Icon name="addons" />}</div>
      <div className="addon-body">
        <div className="addon-name"><b>{manifest.name}</b><small>v{manifest.version}</small></div>
        <p>{manifest.description}</p>
        <div className="chips">{(manifest.types || []).map((t) => <span key={t} className="chip small">{t}</span>)}</div>
        {err && <p className="error small">{err}</p>}
      </div>
      <div className="addon-actions">
        {installed ? (
          <>
            {!addon.flags?.protected && <button className="btn danger" disabled={busy} onClick={() => act(() => uninstallAddon(transportUrl))}><Icon name="trash" size={16} />Uninstall</button>}
            {configurable && <a className="btn" href={`${baseOf(transportUrl)}/configure`} target="_blank" rel="noreferrer"><Icon name="gear" size={16} />Configure</a>}
            <button className="btn" onClick={() => navigator.clipboard.writeText(transportUrl)}><Icon name="copy" size={16} />Copy URL</button>
            <div className="reorder">
              <button className="icon-btn" disabled={index === 0} onClick={() => moveAddon(transportUrl, -1)} aria-label="Move up"><Icon name="up" size={18} /></button>
              <button className="icon-btn" disabled={index === count - 1} onClick={() => moveAddon(transportUrl, 1)} aria-label="Move down"><Icon name="down" size={18} /></button>
            </div>
          </>
        ) : needsConfig ? (
          <a className="btn primary" href={`${baseOf(transportUrl)}/configure`} target="_blank" rel="noreferrer"><Icon name="gear" size={16} />Configure</a>
        ) : (
          <button className="btn primary" disabled={busy} onClick={() => act(() => installAddon(transportUrl, manifest))}><Icon name="plus" size={16} />Install</button>
        )}
      </div>
    </div>
  );
}

export default function Addons() {
  const installed = useAddons();
  const { query } = useRoute();
  const tab = query.get('tab') || 'installed';
  const type = query.get('type') || '';
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [installState, setInstallState] = useState({});
  const col = useAsync(() => (tab === 'installed' ? null : loadCollection(COLLECTIONS[tab])), [tab]);

  const installedUrls = new Set(installed.map((a) => a.transportUrl));
  const list = tab === 'installed' ? installed : (col.data || []);
  const types = [...new Set(list.flatMap((a) => a.manifest.types || []))].sort();
  const t = text.toLowerCase();
  const shown = list.filter((a) => (!type || a.manifest.types?.includes(type)) && (!t || `${a.manifest.name} ${a.manifest.description}`.toLowerCase().includes(t)));

  const install = async (e) => {
    e.preventDefault();
    if (!url.trim()) return;
    setInstallState({ busy: true });
    try { await installAddon(normalizeUrl(url)); setUrl(''); setInstallState({ ok: true }); }
    catch (err) { setInstallState({ error: err.message }); }
  };

  return (
    <div className="page addons">
      <form className="install-url" onSubmit={install}>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste addon URL (https://…/manifest.json or stremio://…)" aria-label="Addon URL" />
        <button className="btn primary" disabled={installState.busy}><Icon name="plus" size={16} />Install</button>
        {installState.error && <span className="error small">{installState.error}</span>}
        {installState.ok && <span className="ok small">Installed</span>}
      </form>
      <div className="filters">
        <div className="tabs">
          {[['installed', 'Installed'], ['official', 'Official'], ['community', 'Community']].map(([k, label]) => (
            <button key={k} className={'tab' + (tab === k ? ' on' : '')} onClick={() => go(['addons'], { tab: k })}>{label}</button>
          ))}
        </div>
        <Select label="Type" value={type} options={[{ value: '', label: 'All' }, ...types.map((x) => ({ value: x, label: x }))]} onChange={(v) => go(['addons'], { tab, type: v })} />
        <input className="text-filter" value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter…" aria-label="Filter addons" />
      </div>
      {tab !== 'installed' && col.loading && <Spinner />}
      {col.error && <p className="error">{col.error.message}</p>}
      <div className="addon-list">
        {shown.map((a) => (
          <AddonCard key={a.transportUrl} addon={a} installed={installedUrls.has(a.transportUrl)} index={installed.findIndex((x) => x.transportUrl === a.transportUrl)} count={installed.length} />
        ))}
      </div>
      {!shown.length && !(tab !== 'installed' && col.loading) && <Empty icon="addons" title="No addons" />}
    </div>
  );
}
