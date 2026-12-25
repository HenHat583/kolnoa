import { useEffect, useRef, useState } from 'react';
import { Icon } from './components.jsx';
import { useStore, checkUpdate, downloadUpdate, pollUpdate, installUpdate, recordingsBusy } from './lib/store.js';

// The system speaks Hebrew: the pop-up and its release notes in Hebrew, right to left.
const HE = /^(he|iw)\b/i.test(navigator.language || '');
const t = (he, en) => (HE ? he : en);
const HEB = /[\u0590-\u05FF]/;
/** Release notes are written in Hebrew and English: the lines in the reader's language (all of them if none match). */
export const notesFor = (md, he = HE) => {
  const lines = String(md || '').replace(/[#*`]/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const mine = lines.filter((l) => HEB.test(l) === he);
  return (mine.length ? mine : lines).join('\n');
};

const KEY_DISMISSED = 'kolnoa:update:dismissed', KEY_SNOOZE = 'kolnoa:update:snooze';
const wanted = (v) => localStorage.getItem(KEY_DISMISSED) !== v && Date.now() > +(localStorage.getItem(KEY_SNOOZE) || 0);

/**
 * Offered once the engine finds an update (it looks a few seconds after start). Update downloads, verifies and
 * installs; "Remind me later" hides it for a day, "Close" until a newer version.
 */
export default function UpdatePopup() {
  const u = useStore((s) => s.server.update);
  const [open, setOpen] = useState(null); // the version shown; it stays up through download and install
  const [err, setErr] = useState(null);
  const first = useRef();
  const status = u?.status;
  useEffect(() => { if (!open && status === 'available' && wanted(u.latest)) setOpen(u.latest); }, [status, u?.latest]);
  useEffect(() => { if (open) setTimeout(() => first.current?.focus(), 50); }, [open]);
  useEffect(() => {
    if (status !== 'downloading') return;
    const iv = setInterval(() => pollUpdate().catch(() => {}), 700);
    return () => clearInterval(iv);
  }, [status]);
  if (!open || !u) return null;

  const close = (forGood) => { localStorage.setItem(forGood ? KEY_DISMISSED : KEY_SNOOZE, forGood ? open : String(Date.now() + 24 * 3600e3)); setOpen(null); };
  const install = async () => {
    const busy = await recordingsBusy();
    if (busy && !confirm(t(`${busy} הקלטות מתוכננות או פעילות. העדכון סוגר את קולנוע ומבטל אותן. לעדכן בכל זאת?`,
      `${busy} recording${busy > 1 ? 's are' : ' is'} scheduled or running. Updating closes Kolnoa and cancels ${busy > 1 ? 'them' : 'it'}. Update anyway?`))) return;
    await installUpdate().catch((e) => setErr(e.message));
  };
  const act = async (fn) => { setErr(null); try { await fn(); } catch (e) { setErr(e.message); } };
  const pct = u.size ? Math.min(100, Math.round(((u.done || 0) / u.size) * 100)) : 0;
  // One button whose job follows the state (never disabled, so keyboard / remote focus stays on it).
  const [label, run] = status === 'downloading' ? [t(`מוריד… ${pct}%`, `Downloading… ${pct}%`), () => {}]
    : status === 'ready' ? [t('הפעלה מחדש ועדכון', 'Restart and update'), install]
    : status === 'error' ? [t('נסו שוב', 'Try again'), () => act(checkUpdate)] // the engine only downloads from "available"
    : u.canInstall && u.size ? [t('עדכון', 'Update'), () => act(downloadUpdate)]
    : [t('לדף ההורדה', 'Open the download page'), () => window.open(u.page, '_blank', 'noopener')];

  return (
    <div className="modal update-popup" dir={HE ? 'rtl' : 'ltr'} onClick={(e) => e.target === e.currentTarget && close(false)}
      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), close(false))}>
      <div className="update-card" role="dialog" aria-modal="true" aria-labelledby="upd-title">
        <small className="update-kicker">{t('עדכון זמין', 'Update available')}</small>
        <h2 id="upd-title">Kolnoa {open}</h2>
        {u.notes && <p className="update-notes">{notesFor(u.notes)}</p>}
        {status === 'downloading' && <progress value={u.done || 0} max={u.size || 1} />}
        {(err || status === 'error') && <p className="error small">{err || u.error}</p>}
        <div className="actions">
          <button ref={first} className="btn primary" onClick={run}><Icon name="down" size={16} />{label}</button>
          <button className="btn" onClick={() => close(false)}>{t('הזכר לי מאוחר יותר', 'Remind me later')}</button>
          <button className="btn" onClick={() => close(true)}>{t('סגור', 'Close')}</button>
        </div>
      </div>
    </div>
  );
}
