import { useEffect, useState } from 'react';
import { setGlowHex } from '../lib/ambient.js';
import { Icon } from '../components.jsx';
import { useStore, selectProfile, createProfile, updateProfile, deleteProfile } from '../lib/store.js';
import { go } from '../lib/router.js';

const AVATARS = ['🍿', '🎬', '🦊', '🐼', '🦁', '🐸', '🐙', '🦄', '🐯', '🐻', '🚀', '⭐', '🎮', '⚽', '🎧', '🌈', '👾', '🐶', '🐱', '🧸'];
const COLORS = ['#8f7cf0', '#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#ec4899', '#14b8a6', '#64748b'];

export const Avatar = ({ p, size = 136 }) => (
  <div className="avatar" style={{ width: size, height: size, background: p.color, fontSize: size * 0.5, '--pc': p.color }}>{p.avatar}</div>
);

function PinPrompt({ profile, onCancel }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    try { await selectProfile(profile.id, pin); go([]); } catch (x) { setErr(x.message); setPin(''); }
  };
  return (
    <form className="pin-prompt" onSubmit={submit}>
      <Avatar p={profile} size={96} />
      <h2>Enter PIN for {profile.name}</h2>
      <input autoFocus inputMode="numeric" type="password" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} aria-label="PIN" />
      {err && <p className="error">{err}</p>}
      <div className="actions"><button className="btn" type="button" onClick={onCancel}>Cancel</button><button className="btn primary">Continue</button></div>
    </form>
  );
}

function Editor({ profile, onDone, canDelete }) {
  const [f, setF] = useState(profile || { name: '', avatar: AVATARS[0], color: COLORS[0], kids: false });
  const [pin, setPin] = useState('');
  const [removePin, setRemovePin] = useState(false);
  const [err, setErr] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { name: f.name.trim() || 'Profile', avatar: f.avatar, color: f.color, kids: f.kids, ...(pin ? { pin } : removePin ? { pin: '' } : {}) };
      profile ? await updateProfile(profile.id, body) : await createProfile(body);
      onDone();
    } catch (x) { setErr(x.message); }
  };
  return (
    <form className="profile-editor" onSubmit={save}>
      <h1>{profile ? 'Edit profile' : 'Add profile'}</h1>
      <div className="editor-top">
        <Avatar p={f} size={110} />
        <input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Name" aria-label="Profile name" maxLength={30} />
      </div>
      <div className="emoji-grid">{AVATARS.map((a) => <button type="button" key={a} className={f.avatar === a ? 'on' : ''} onClick={() => setF({ ...f, avatar: a })}>{a}</button>)}</div>
      <div className="swatches">{COLORS.map((c) => <button type="button" key={c} aria-label={c} className={f.color === c ? 'on' : ''} style={{ background: c }} onClick={() => setF({ ...f, color: c })} />)}</div>
      <label className="toggle"><span>Kids profile <small className="muted">hides adult channels and adult addons</small></span><input type="checkbox" checked={f.kids} onChange={(e) => setF({ ...f, kids: e.target.checked })} /><i /></label>
      <label className="range-row"><span>{profile?.hasPin ? 'Change PIN' : 'PIN lock (optional)'}</span>
        <input className="pin-input" inputMode="numeric" type="password" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="4–8 digits" aria-label="PIN" />
      </label>
      {profile?.hasPin && <label className="toggle"><span>Remove PIN</span><input type="checkbox" checked={removePin} onChange={(e) => setRemovePin(e.target.checked)} /><i /></label>}
      {err && <p className="error">{err}</p>}
      <div className="actions">
        <button className="btn primary">Save</button>
        <button className="btn" type="button" onClick={onDone}>Cancel</button>
        {profile && canDelete && <button className="btn danger" type="button" onClick={async () => { if (confirm(`Delete ${profile.name}? Their library and settings are removed.`)) { await deleteProfile(profile.id); onDone(); } }}><Icon name="trash" size={16} />Delete</button>}
      </div>
    </form>
  );
}

export default function Profiles() {
  const profiles = useStore((s) => s.profiles);
  const active = useStore((s) => s.profileId);
  const [manage, setManage] = useState(false);
  const [editing, setEditing] = useState(null); // profile | 'new'
  const [pinFor, setPinFor] = useState(null);
  useEffect(() => setGlowHex((profiles.find((p) => p.id === active) || profiles[0])?.color), []); // not the light of the last title opened

  if (editing) return <div className="profiles-screen"><Editor profile={editing === 'new' ? null : editing} canDelete={profiles.length > 1} onDone={() => setEditing(null)} /></div>;
  if (pinFor) return <div className="profiles-screen"><PinPrompt profile={pinFor} onCancel={() => setPinFor(null)} /></div>;

  const pick = async (p) => {
    if (manage) return setEditing(p);
    if (p.hasPin) return setPinFor(p);
    await selectProfile(p.id);
    go([]);
  };
  return (
    <div className="profiles-screen">
      <h1>{manage ? 'Manage profiles' : 'Who’s watching?'}</h1>
      <div className="profile-grid">
        {profiles.map((p) => (
          <button key={p.id} className={'profile-tile' + (p.id === active ? ' current' : '')} onClick={() => pick(p)} onMouseEnter={() => setGlowHex(p.color)} onFocus={() => setGlowHex(p.color)}>
            <div className="avatar-wrap">
              <Avatar p={p} />
              {manage && <span className="edit-badge"><Icon name="gear" size={20} /></span>}
              {p.hasPin && !manage && <span className="lock-badge" aria-label="PIN protected"><Icon name="lock" size={16} /></span>}
            </div>
            <span>{p.name}{p.kids && <small className="kids">KIDS</small>}</span>
          </button>
        ))}
        {profiles.length < 8 && (
          <button className="profile-tile" onClick={() => setEditing('new')}>
            <div className="avatar add"><Icon name="plus" size={48} /></div><span>Add profile</span>
          </button>
        )}
      </div>
      <button className="btn" onClick={() => setManage(!manage)}>{manage ? 'Done' : 'Manage profiles'}</button>
    </div>
  );
}
