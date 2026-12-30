import { useEffect, useState } from 'react';
import { Icon, Select, Spinner, useSettings } from '../components.jsx';
import {
  saveSettings, saveServer, translateApi, useStore, currentProfile, accountLinkCreate, accountLinkPoll, accountLogout, accountSync, importStremioLibrary,
  addSource, updateSource, removeSource, refreshSource, checkUpdate, downloadUpdate, pollUpdate, installUpdate, recordingsBusy,
} from '../lib/store.js';
import { LANGS, langName } from '../lib/util.js';
import { Avatar } from './Profiles.jsx';
import { notesFor } from '../UpdatePopup.jsx';

const langOptions = [{ value: '', label: 'None' }, ...LANGS.map((l) => ({ value: l, label: langName(l) }))];

const Toggle = ({ label, checked, onChange }) => (
  <label className="toggle"><span>{label}</span><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /><i /></label>
);
const Range = ({ label, value, min, max, step, unit = '', onChange }) => (
  <label className="range-row"><span>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} style={{ '--p': `${((value - min) / (max - min)) * 100}%` }} /><b>{value}{unit}</b></label>
);
const useAction = () => {
  const [st, setSt] = useState({});
  const run = async (fn, ok) => {
    setSt({ busy: true });
    try { const r = await fn(); setSt({ ok: typeof ok === 'function' ? ok(r) : ok }); } catch (e) { setSt({ error: e.message }); }
  };
  return [st, run];
};
const Status = ({ st }) => (st.error ? <p className="error small">{st.error}</p> : st.ok ? <p className="ok small">{st.ok}</p> : null);

export default function Settings() {
  const s = useSettings();
  const server = useStore((x) => x.server);
  const profile = useStore(() => currentProfile());
  return (
    <div className="page settings">
      <h1 className="page-title">Settings</h1>
      <section>
        <h2>Playback</h2>
        <Select label="Best quality mode" value={String(s.maxQuality || 0)} options={[{ value: '0', label: 'On (4K)' }, { value: '1080', label: 'Off (1080p)' }]} onChange={(v) => saveSettings({ maxQuality: +v })} />
        <Toggle label="Autoplay next episode" checked={s.autoplayNext} onChange={(v) => saveSettings({ autoplayNext: v })} />
        <Toggle label="Auto skip intro" checked={s.autoSkipIntro} onChange={(v) => saveSettings({ autoSkipIntro: v })} />
        <Toggle label="Auto skip credits (next episode in 5 s)" checked={s.autoSkipCredits} onChange={(v) => saveSettings({ autoSkipCredits: v })} />
        <Toggle label="Start on the last TV channel watched" checked={s.startOnLive} onChange={(v) => saveSettings({ startOnLive: v })} />
        <Select label="Seek step" value={String(s.seekStep)} options={['5', '10', '15', '30'].map((v) => ({ value: v, label: `${v} seconds` }))} onChange={(v) => saveSettings({ seekStep: +v })} />
        <Select label="Upscale low-resolution video" value={s.upscale || '1080'} options={[{ value: 'off', label: 'Off' }, { value: '1080', label: 'To 1080p (sharpen 720p and below)' }, { value: '4k', label: 'To 4K (sharpen up to 1080p, needs a strong GPU)' }]} onChange={(v) => saveSettings({ upscale: v })} />
        <Select label="Preferred audio language" value={s.audioLanguage} options={[{ value: '', label: 'File default' }, ...langOptions.slice(1)]} onChange={(v) => saveSettings({ audioLanguage: v })} />
      </section>
      <section>
        <h2>Home</h2>
        <Select label="Fourth tab" value={s.tab4 === 'family' ? 'family' : 'anime'} options={[{ value: 'anime', label: 'Anime' }, { value: 'family', label: 'Family' }]} onChange={(v) => saveSettings({ tab4: v })} />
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
      <h2 className="group-title">Account and sources</h2>
      <section className="profile-section">
        <Avatar p={profile} size={56} />
        <div><h2>{profile.name}</h2><span className="muted small">Player, subtitle, library and channel settings below belong to this profile.</span></div>
        <a className="btn" href="#/profiles">Switch / manage profiles</a>
      </section>
      <Account />
      <IptvSources />
      <TranslationKeys />
      <Translations />
      <section>
        <h2>Addons</h2>
        <a className="btn" href="#/addons"><Icon name="addons" size={18} />Manage addons</a>
      </section>
      <Updates />
      <section>
        <h2>Streaming server <small className="muted">(all profiles)</small></h2>
        {server.ffmpeg && <Select label="Transcoding encoder" value={server.encoder || 'auto'} options={[{ value: 'auto', label: 'Auto (GPU if available)' }, { value: 'nvenc', label: 'NVIDIA NVENC' }, { value: 'libx264', label: 'CPU (x264)' }]} onChange={(v) => saveServer({ encoder: v })} />}
        {server.lan?.length > 0 && <p className="muted">Open Kolnoa on a TV, phone or another computer on your network:</p>}
        <ul className="lan">{(server.lan || []).map((u) => <li key={u}><a href={u}>{u}</a></li>)}</ul>
        <p className="muted small">
          Active torrents: {server.torrents ?? 0} · Live channel sessions: {server.liveSessions ?? 0} · TV guide: {server.epg?.loading ? 'loading…' : `${server.epg?.programmes ?? 0} programmes for ${server.epg?.channels ?? 0} channels`}
        </p>
      </section>
    </div>
  );
}

// Hebrew auto-translation in the engine (server/translate.js) by the viewer's own API keys. One field: the provider is
// told by the key and confirmed by one tiny real call; keys stay in the engine, only their last 4 characters come back.
export const keyStatus = (v) => ({
  valid: [`Detected: ${v.name} ✓${v.model ? ` (${v.model})` : ''}`, 'ok'],
  invalid: ['Invalid key: not saved, not used.', 'error'],
  quota: [`${v.name || 'Key'}: no quota or billing on this key. The free translator is used until it has quota.`, 'error'],
  model: [`${v.name}: the model ${v.model} isn't available for this key. Change model.`, 'error'],
  network: ["Network error: the key couldn't be checked. It is tried when translating.", 'error'],
  error: [`${v.name || 'Provider'} error${v.detail ? ` (${v.detail})` : ''}. Test again later.`, 'error'],
  unchecked: [`${v.name}: not checked yet. Press Test.`, 'muted'],
}[v.status] || [v.status, 'muted']);

// The last 10 titles this device's engine translated, and by which engine (server/translate.js history).
function Translations() {
  const [list, setList] = useState(null);
  useEffect(() => { fetch('/api/translate/history').then((r) => r.json()).then(setList, () => setList([])); }, []);
  if (!list?.length) return null;
  const ep = (v) => { const m = String(v || '').match(/:(\d+):(\d+)$/); return m ? ` S${m[1]}E${m[2]}` : ''; };
  return (
    <section>
      <h2>Translations</h2>
      {list.map((x, i) => (
        <p key={i} className="small"><span dir="auto">{x.title || x.video}{ep(x.video)}</span> · <span dir="auto">{x.label.replace(/^עברית · /, '')}</span> · <span className="muted">{new Date(x.at).toLocaleString()}</span></p>
      ))}
    </section>
  );
}

function TranslationKeys() {
  const t = useStore((x) => x.server.translate) || { keys: [], free: false };
  const [key, setKey] = useState('');
  const [adv, setAdv] = useState(false);
  const [custom, setCustom] = useState({ baseUrl: '', model: '' });
  const [res, setRes] = useState(null); // the last check of the typed key
  const [st, run] = useAction();
  const body = () => (adv && custom.baseUrl ? { key, provider: 'custom', ...custom } : { key });
  const check = (save) => run(async () => {
    const v = await translateApi('POST', save ? '/keys' : '/check', body());
    setRes(v);
    if (save && v.status !== 'invalid' && v.provider) setKey('');
  });
  const usable = !t.free && t.keys.some((k) => !['invalid', 'model'].includes(k.status));
  return (
    <section>
      <h2>Translation API key <small className="muted">(all profiles)</small></h2>
      <p className="muted small">Titles with no Hebrew subtitles get them translated on every device. Paste a key from Google Gemini (free at aistudio.google.com), OpenAI, Anthropic, OpenRouter, Groq, xAI or DeepL: the provider is detected from the key. Several keys: the first that works is used, the others in order if it fails.</p>
      <div className="actions">
        <input type="password" autoComplete="off" placeholder="Paste an API key" value={key} onChange={(e) => { setKey(e.target.value.trim()); setRes(null); }} />
        <button className="btn" disabled={!key || st.busy} onClick={() => check(false)}>Test</button>
        <button className="btn primary" disabled={!key || st.busy} onClick={() => check(true)}>Save</button>
      </div>
      {st.busy && <p className="muted small">Checking the key…</p>}
      {res && !st.busy && <p className={keyStatus(res)[1] + ' small'}>{keyStatus(res)[0]}</p>}
      {st.error && <p className="error small">{st.error}</p>}
      {t.keys.map((k, i) => {
        const [text, cls] = keyStatus(k);
        return (
          <div key={k.id} className="actions" style={{ alignItems: 'center' }}>
            <span className="small">{i + 1}. {k.masked}</span>
            <span className={cls + ' small'}>{text}</span>
            {k.models.length > 0 && <Select label="Model" value={k.model} options={[...new Set([k.model, ...k.models])].map((m) => ({ value: m, label: m }))} onChange={(v) => run(() => translateApi('PUT', `/keys/${k.id}`, { model: v }))} />}
            <button className="btn" disabled={st.busy} onClick={() => run(() => translateApi('POST', `/keys/${k.id}/test`))}>Test</button>
            <button className="btn danger" disabled={st.busy} onClick={() => run(() => translateApi('DELETE', `/keys/${k.id}`))}>Remove</button>
          </div>
        );
      })}
      {t.keys.length > 0 && !t.free && <Select label="Translation quality" value={t.quality || 'fast'} options={[{ value: 'fast', label: "Fast (the key's model, Gemini 2.5 Flash)" }, { value: 'best', label: 'Best (strongest model: Gemini Pro needs a paid key)' }]} onChange={(v) => run(() => translateApi('PUT', '', { quality: v }))} />}
      {!usable && <p className="muted small">{t.free ? 'Free translator (Google Translate, basic) chosen.' : 'No working key: the free translator (Google Translate, basic) is used.'}</p>}
      <button className="btn" onClick={() => setAdv(!adv)}>{adv ? 'Hide advanced' : 'Advanced'}</button>
      {adv && (
        <div>
          <p className="muted small">Custom (OpenAI-compatible): fill these, then paste its key above and Save.</p>
          <div className="actions">
            <input placeholder="Base URL (https://…/v1)" value={custom.baseUrl} onChange={(e) => setCustom({ ...custom, baseUrl: e.target.value.trim() })} />
            <input placeholder="Model" value={custom.model} onChange={(e) => setCustom({ ...custom, model: e.target.value.trim() })} />
          </div>
          <Toggle label="Free only (Google Translate, basic): ignore the keys" checked={t.free} onChange={(v) => run(() => translateApi('PUT', '', { free: v }))} />
        </div>
      )}
    </section>
  );
}

function Updates() {
  const u = useStore((x) => x.server.update);
  const auto = useStore((x) => x.server.autoUpdate !== false);
  const [st, run] = useAction();
  const status = u?.status;
  useEffect(() => {
    if (status !== 'downloading') return;
    const t = setInterval(() => pollUpdate().catch(() => {}), 700);
    return () => clearInterval(t);
  }, [status]);
  if (!u) return null; // the Android app has its own updater
  const install = async () => {
    const busy = await recordingsBusy();
    if (busy && !confirm(`${busy} recording${busy > 1 ? 's are' : ' is'} scheduled or running. Updating closes Kolnoa and cancels ${busy > 1 ? 'them' : 'it'}. Update anyway?`)) return;
    run(async () => { await installUpdate(); return 'Updating… Kolnoa closes and opens again by itself.'; });
  };
  const pct = u.size ? Math.min(100, Math.round(((u.done || 0) / u.size) * 100)) : 0;
  return (
    <section>
      <h2>Updates <small className="muted">Kolnoa {u.current}</small></h2>
      {status === 'uptodate' && <p className="ok small">You're on the latest version.</p>}
      {status === 'error' && <p className="error small">{u.error}</p>}
      {['available', 'downloading', 'ready'].includes(status) && <>
        <p><b>Version {u.latest}</b> is available{u.size ? <span className="muted small"> · {(u.size / 1048576).toFixed(0)} MB</span> : null}</p>
        {u.notes && <pre className="notes">{notesFor(u.notes)}</pre>}
      </>}
      {status === 'downloading' && <><progress value={u.done || 0} max={u.size || 1} /><span className="muted small">Downloading… {pct}%</span></>}
      <div className="actions">
        {status === 'available' && (u.canInstall && u.size
          ? <button className="btn primary" onClick={() => run(downloadUpdate)}>Download and install</button>
          : <a className="btn primary" href={u.page} target="_blank" rel="noreferrer">Open the download page</a>)}
        {status === 'ready' && <button className="btn primary" onClick={install}>Restart and update</button>}
        {!['downloading', 'ready'].includes(status) && <button className="btn" disabled={status === 'checking'} onClick={() => run(checkUpdate)}>{status === 'checking' ? 'Checking…' : 'Check for updates'}</button>}
      </div>
      {status === 'available' && !u.canInstall && <p className="muted small">This copy (portable or development) can't replace itself: download the installer or the portable file from the release page.</p>}
      <Toggle label="Check for updates automatically" checked={auto} onChange={(v) => saveServer({ autoUpdate: v })} />
      <Status st={st} />
    </section>
  );
}

function Account() {
  const account = useStore((x) => x.account);
  const profile = useStore(() => currentProfile());
  const [st, run] = useAction();
  if (account) {
    return (
      <section>
        <h2>Stremio account</h2>
        <p>Signed in as <b>{account.email || 'your Stremio account'}</b>. Addons sync both ways: installs and removals here update your Stremio account, and changes made in Stremio arrive here (every 15 minutes, or with “Sync now”).</p>
        {account.error && <p className="error small">Last sync failed: {account.error}</p>}
        <div className="actions">
          <button className="btn" disabled={st.busy} onClick={() => run(accountSync, 'Addons synced.')}><Icon name="down" size={16} />Sync now</button>
          <button className="btn" disabled={st.busy} onClick={() => run(importStremioLibrary, (n) => `Imported ${n} library items into ${profile.name}'s profile.`)}>Import Stremio library into {profile.name}</button>
          <button className="btn danger" disabled={st.busy} onClick={() => run(accountLogout, 'Signed out. Addons stay installed on this server.')}>Sign out</button>
        </div>
        <Status st={st} />
      </section>
    );
  }
  return (
    <section>
      <h2>Stremio account</h2>
      <p className="muted">Sign in to sync your addons (with their configurations) between Stremio and Kolnoa. Profiles are Kolnoa's own, so everyone at home shares the account's addons with their own library, settings and channel lists.</p>
      <StremioLink />
    </section>
  );
}

// Sign-in happens on stremio.com: we open its approval page (or show a QR code to scan on a TV) and wait.
function StremioLink() {
  const [link, setLink] = useState(null);
  const [error, setError] = useState(null);
  const tv = document.documentElement.classList.contains('kn-tv');
  useEffect(() => {
    if (!link) return;
    let live = true;
    const started = Date.now();
    const iv = setInterval(async () => {
      if (Date.now() - started > 10 * 60e3) { clearInterval(iv); setLink(null); setError('The sign-in code expired. Try again.'); return; }
      try { if (await accountLinkPoll(link.code) && live) clearInterval(iv); } catch {}
    }, 2500);
    return () => { live = false; clearInterval(iv); };
  }, [link]);
  const start = async () => {
    setError(null);
    try {
      const l = await accountLinkCreate();
      setLink(l);
      if (!tv) window.open(l.link, '_blank', 'noopener');
    } catch (e) { setError(e.message); }
  };
  if (!link) {
    return (
      <>
        <button className="btn primary" onClick={start}><Icon name="external" size={16} />Sign in with Stremio</button>
        {error && <p className="error small">{error}</p>}
      </>
    );
  }
  return (
    <div className="link-login">
      <img src={link.qrcode} alt="QR code for Stremio sign-in" width="180" height="180" />
      <div>
        <p>{tv ? 'Scan the code with your phone' : 'Approve Kolnoa in the Stremio page that just opened'}, or go to <a href={link.link} target="_blank" rel="noreferrer">{link.link.replace('https://', '')}</a> and sign in.</p>
        <Spinner label="Waiting for approval…" />
        <button className="link-btn" onClick={() => setLink(null)}>Cancel</button>
      </div>
    </div>
  );
}

const EMPTY_SRC = { type: 'm3u', name: '', url: '', server: '', username: '', password: '', epgUrl: '', userAgent: '' };
const withScheme = (u) => (u && !/^[a-z][\w+.-]*:\/\//i.test(u.trim()) ? 'http://' + u.trim() : u.trim());

export function AddSourceForm({ onDone }) {
  const [f, setF] = useState(EMPTY_SRC);
  const [file, setFile] = useState(null);
  const [st, run] = useAction();
  const field = (k, props = {}) => <input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} aria-label={props.placeholder} {...props} />;
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const url = withScheme(f.url), server = withScheme(f.server);
      const host = (() => { try { return new URL(url || server).hostname.replace(/^www\./, ''); } catch { return ''; } })();
      await addSource({ ...f, url, server, epgUrl: withScheme(f.epgUrl), name: f.name.trim() || host || 'My IPTV', ...(f.type === 'file' ? { file: await file.text() } : {}) });
      setF(EMPTY_SRC); setFile(null); onDone?.();
    }, 'Playlist added. Open Live TV.');
  };
  return (
    <form className="source-form" onSubmit={submit}>
      <div className="tabs">
        {[['m3u', 'Playlist link (M3U)'], ['xtream', 'Xtream Codes'], ['file', 'M3U file']].map(([k, l]) => (
          <button type="button" key={k} className={'tab' + (f.type === k ? ' on' : '')} onClick={() => setF({ ...f, type: k })}>{l}</button>
        ))}
      </div>
      {f.type === 'm3u' && field('url', { placeholder: 'Playlist link, e.g. http://provider.com/playlist/CODE.m3u8', required: true, autoFocus: true, inputMode: 'url' })}
      {f.type === 'xtream' && <>
        {field('server', { placeholder: 'Server URL (http://host:port)', required: true, inputMode: 'url' })}
        {field('username', { placeholder: 'Username', required: true, autoComplete: 'off' })}
        {field('password', { placeholder: 'Password', type: 'password', required: true, autoComplete: 'new-password' })}
      </>}
      {f.type === 'file' && <input type="file" accept=".m3u,.m3u8,audio/x-mpegurl" onChange={(e) => setFile(e.target.files[0])} required aria-label="Playlist file" />}
      {field('name', { placeholder: 'Name (optional)' })}
      <details>
        <summary className="muted small">Advanced</summary>
        {f.type !== 'xtream' && field('epgUrl', { placeholder: 'Guide (XMLTV) URL, only if the playlist has none' })}
        {field('userAgent', { placeholder: 'User-Agent (default: VLC)' })}
      </details>
      <div className="actions">
        <button className="btn primary" disabled={st.busy}>{st.busy ? 'Loading playlist…' : 'Add playlist'}</button>
        {onDone && <button className="btn" type="button" onClick={onDone}>Cancel</button>}
      </div>
      <p className="muted small">Links and credentials stay on this server; they're needed to build stream links.</p>
      <Status st={st} />
    </form>
  );
}

function IptvSources() {
  const sources = useStore((x) => x.iptvSources);
  const [adding, setAdding] = useState(false);
  const [rowSt, runRow] = useAction();

  return (
    <section>
      <h2>IPTV playlists <small className="muted">(all profiles)</small></h2>
      {sources.length === 0 && !adding && <p className="muted">Add an M3U playlist or an Xtream Codes account to get live channels, a TV guide, catch-up, and IPTV movies & series.</p>}
      <ul className="source-list">
        {sources.map((src) => (
          <li key={src.id}>
            <div>
              <b>{src.name}</b> <span className="chip small">{src.type === 'xtream' ? 'Xtream Codes' : src.type === 'file' ? 'M3U file' : 'M3U link'}</span>
              <div className="muted small">
                {src.counts ? `${src.counts.channels} channels · ${src.counts.movies} movies · ${src.counts.series} series` : 'Not loaded'}
                {src.maxConn && ` · up to ${src.maxConn} streams at once`}
                {src.updatedAt && ` · updated ${new Date(src.updatedAt).toLocaleString()}`}
                {src.expires && ` · subscription until ${new Date(src.expires).toLocaleDateString()}`}
              </div>
              {src.error && <div className="error small">{src.error}</div>}
              <label className="epg-url">
                <span className="muted small">Guide (XMLTV) URL</span>
                <input defaultValue={src.epgUrl} placeholder={src.type === 'xtream' ? 'Provided by the server' : 'From the playlist, or paste one'} onBlur={(e) => e.target.value !== src.epgUrl && runRow(() => updateSource(src.id, { epgUrl: e.target.value.trim() }), 'Guide reloading…')} aria-label="Guide URL" />
              </label>
            </div>
            <div className="actions">
              <Toggle label="On" checked={src.enabled} onChange={(v) => runRow(() => updateSource(src.id, { enabled: v }))} />
              {src.type !== 'file' && <button className="btn" disabled={rowSt.busy} onClick={() => runRow(() => refreshSource(src.id), 'Refreshed.')}>Refresh</button>}
              <button className="btn danger" onClick={() => confirm(`Remove ${src.name}?`) && runRow(() => removeSource(src.id))} aria-label={`Remove ${src.name}`}><Icon name="trash" size={16} /></button>
            </div>
          </li>
        ))}
      </ul>
      <Status st={rowSt} />
      {adding ? <AddSourceForm onDone={() => setAdding(false)} /> : <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" size={16} />Add playlist</button>}
    </section>
  );
}
