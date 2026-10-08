import { useState } from 'react';
import { Icon, Select, useSettings, useAddons, useLibrary } from '../components.jsx';
import { saveSettings, installAddon, importLibrary, useStore } from '../lib/store.js';
import { LANGS, langName } from '../lib/util.js';

const langOptions = [{ value: '', label: 'None' }, ...LANGS.map((l) => ({ value: l, label: langName(l) }))];

const Toggle = ({ label, checked, onChange }) => (
  <label className="toggle"><span>{label}</span><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /><i /></label>
);
const Range = ({ label, value, min, max, step, unit = '', onChange }) => (
  <label className="range-row"><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} style={{ '--p': `${((value - min) / (max - min)) * 100}%` }} /><b>{value}{unit}</b></label>
);

export default function Settings() {
  const s = useSettings();
  const server = useStore((x) => x.server);
  return (
    <div className="page settings">
      <section>
        <h2>Player</h2>
        <Toggle label="Autoplay next episode" checked={s.autoplayNext} onChange={(v) => saveSettings({ autoplayNext: v })} />
        <Select label="Seek step" value={String(s.seekStep)} options={['5', '10', '15', '30'].map((v) => ({ value: v, label: `${v} seconds` }))} onChange={(v) => saveSettings({ seekStep: +v })} />
        <Select label="Preferred audio language" value={s.audioLanguage} options={[{ value: '', label: 'File default' }, ...langOptions.slice(1)]} onChange={(v) => saveSettings({ audioLanguage: v })} />
        <Select label="Transcoding encoder" value={s.encoder} options={[{ value: 'auto', label: 'Auto (GPU if available)' }, { value: 'nvenc', label: 'NVIDIA NVENC' }, { value: 'libx264', label: 'CPU (x264)' }]} onChange={(v) => saveSettings({ encoder: v })} />
      </section>
      <section>
        <h2>Subtitles</h2>
        <Select label="Default language" value={s.subtitlesLanguage} options={langOptions} onChange={(v) => saveSettings({ subtitlesLanguage: v })} />
        <Select label="Fallback language" value={s.subtitlesSecondary} options={langOptions} onChange={(v) => saveSettings({ subtitlesSecondary: v })} />
        <Range label="Size" value={s.subtitlesSize} min={50} max={200} step={10} unit="%" onChange={(v) => saveSettings({ subtitlesSize: v })} />
        <Range label="Background opacity" value={s.subtitlesBackground} min={0} max={100} step={10} unit="%" onChange={(v) => saveSettings({ subtitlesBackground: v })} />
        <label className="range-row"><span>Text color</span><input type="color" value={s.subtitlesColor} onChange={(e) => saveSettings({ subtitlesColor: e.target.value })} /></label>
        <Toggle label="Text outline" checked={s.subtitlesOutline} onChange={(v) => saveSettings({ subtitlesOutline: v })} />
        <div className="sub-preview" style={{ fontSize: `calc(${s.subtitlesSize / 100} * 26px)`, color: s.subtitlesColor, background: s.subtitlesBackground ? `rgba(0,0,0,${s.subtitlesBackground / 100})` : 'transparent', textShadow: s.subtitlesOutline ? '0 0 3px #000, 1px 1px 2px #000' : 'none' }}>
          <div dir="auto">שלום, זו דוגמה לכתובית.</div><div>This is a subtitle preview.</div>
        </div>
      </section>
      <section>
        <h2>Streaming server</h2>
        <p className="muted">Open Kolnoa on a TV, phone or another computer on your network:</p>
        <ul className="lan">{(server.lan || []).map((u) => <li key={u}><a href={u}>{u}</a></li>)}</ul>
        <p className="muted small">Active torrents: {server.torrents ?? 0}. Idle torrents and their downloaded data are removed after 10 minutes.</p>
      </section>
      <StremioImport />
    </div>
  );
}

const stremio = async (method, body) => {
  const r = await fetch(`/api/stremio/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message || d.error);
  return d.result;
};

const convertItem = (i) => ({
  _id: i._id, type: i.type, name: i.name, poster: i.poster, posterShape: i.posterShape || 'poster', background: i.background,
  removed: !!i.removed, temp: !!i.temp, _ctime: i._ctime, _mtime: i._mtime,
  state: {
    lastWatched: i.state?.lastWatched || null, timeOffset: (i.state?.timeOffset || 0) / 1000, duration: (i.state?.duration || 0) / 1000,
    video_id: i.state?.video_id || null, watched: i.state?.flaggedWatched && i.type === 'movie' ? [i._id] : [],
    timesWatched: i.state?.timesWatched || 0, upNext: false, lastStream: null,
  },
});

function StremioImport() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [st, setSt] = useState({});
  const addons = useAddons();
  const library = useLibrary();

  const run = async (e) => {
    e.preventDefault();
    setSt({ busy: true, log: 'Signing in…' });
    try {
      const { authKey } = await stremio('login', { type: 'Login', email, password, facebook: false });
      setSt({ busy: true, log: 'Importing addons…' });
      const { addons: remote } = await stremio('addonCollectionGet', { type: 'AddonCollectionGet', authKey, update: true });
      let added = 0;
      for (const a of remote) {
        if (addons.some((x) => x.transportUrl === a.transportUrl)) continue;
        await installAddon(a.transportUrl, a.manifest);
        added++;
      }
      setSt({ busy: true, log: 'Importing library…' });
      const items = (await stremio('datastoreGet', { authKey, collection: 'libraryItem', ids: [], all: true }))
        .filter((i) => !i.removed || i.state?.timeOffset > 0)
        .map(convertItem)
        .filter((i) => !library[i._id] || new Date(library[i._id]._mtime) < new Date(i._mtime));
      if (items.length) await importLibrary(items);
      await stremio('logout', { type: 'Logout', authKey }).catch(() => {});
      setSt({ done: `Imported ${added} addons and ${items.length} library items.` });
      setPassword('');
    } catch (err) {
      setSt({ error: err.message });
    }
  };

  return (
    <section>
      <h2>Import from Stremio</h2>
      <p className="muted">One-time copy of your Stremio account's addons and library. Your password is sent only to Stremio's API and is not stored.</p>
      <form className="import-form" onSubmit={run}>
        <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Stremio email" aria-label="Stremio email" required />
        <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" aria-label="Stremio password" required />
        <button className="btn primary" disabled={st.busy}><Icon name="down" size={16} />Import</button>
      </form>
      {st.log && <p className="muted small">{st.log}</p>}
      {st.done && <p className="ok">{st.done}</p>}
      {st.error && <p className="error">{st.error}</p>}
    </section>
  );
}
