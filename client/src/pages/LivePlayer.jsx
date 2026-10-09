// Live channel player: asks the server for an HLS session (ffmpeg) and plays it with hls.js.
import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Icon, Spinner, useSettings } from '../components.jsx';
import { req } from '../lib/store.js';
import { langName, escapeHtml } from '../lib/util.js';

const HEVC = !!document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"');
const MAX_RETRIES = 3;
// One id per browser tab: the server stops this tab's previous channel before opening a new one (providers cap connections).
const VIEWER = sessionStorage.getItem('kolnoa:viewer') || Math.random().toString(36).slice(2);
sessionStorage.setItem('kolnoa:viewer', VIEWER);

export const toggleFullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}));

export default function LivePlayer({ ch, full, title, subtitle, onBack, onExpand, onZap, onGuide }) {
  const settings = useSettings();
  const videoRef = useRef();
  const [sel, setSel] = useState({});
  const [sess, setSess] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [retry, setRetry] = useState(0);
  const [nonce, setNonce] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(() => !full && localStorage.getItem('kolnoa:previewMuted') === '1');
  const [volume, setVolume] = useState(() => +localStorage.getItem('kolnoa:volume') || 1);
  const [captions, setCaptions] = useState([]);
  const [ccOn, setCcOn] = useState(null);
  const [menu, setMenu] = useState(null);
  const [controls, setControls] = useState(true);
  const hideT = useRef();

  useEffect(() => {
    const v = videoRef.current;
    let hls, live = true, sessionId = null;
    setStatus('loading'); setError(null);
    req('POST', '/api/live', { ch: ch.id, ...sel, audioLang: settings.audioLanguage, subLang: settings.subtitlesLanguage, hevc: HEVC, viewer: VIEWER }).then((r) => {
      sessionId = r.id;
      if (!live) return navigator.sendBeacon(`/api/live/${r.id}/release`);
      setSess(r);
      if (Hls.isSupported()) {
        hls = new Hls({ liveSyncDurationCount: 2, liveMaxLatencyDurationCount: 6, backBufferLength: 30, enableWorker: true, renderTextTracksNatively: true, subtitleDisplay: false });
        hls.on(Hls.Events.MANIFEST_PARSED, () => v.play().catch(() => setPaused(true)));
        hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_, d) => { if (d.subtitleTracks.length) hls.subtitleTrack = 0; }); // cues load in "hidden" mode; we draw them
        hls.on(Hls.Events.ERROR, (_, d) => {
          if (!d.fatal) return;
          if (d.type === Hls.ErrorTypes.MEDIA_ERROR) return hls.recoverMediaError();
          hls.destroy();
          if (retry < MAX_RETRIES) setTimeout(() => live && setRetry((n) => n + 1), 1500);
          else { setStatus('error'); setError('The channel stopped responding.'); }
        });
        hls.loadSource(r.master);
        hls.attachMedia(v);
      } else {
        v.src = r.master; // Safari / smart-TV browsers with native HLS
        v.play().catch(() => setPaused(true));
      }
    }, (e) => { if (live) { setStatus('error'); setError(e.message); } });
    return () => { live = false; hls?.destroy(); if (sessionId) navigator.sendBeacon(`/api/live/${sessionId}/release`); };
  }, [ch.id, sel.audio, sel.sub, retry, nonce]);

  // CEA-608/708 captions appear as text tracks once the decoder sees them.
  useEffect(() => {
    const v = videoRef.current;
    const scan = () => setCaptions([...v.textTracks].filter((t) => t.kind === 'captions' || /^CC\d/.test(t.label)).map((t) => t.label || t.language || 'CC'));
    v.textTracks.addEventListener('addtrack', scan);
    return () => v.textTracks.removeEventListener('addtrack', scan);
  }, []);
  const showCaption = (label) => {
    for (const t of videoRef.current.textTracks) if (t.kind === 'captions' || /^CC\d/.test(t.label)) t.mode = t.label === label ? 'hidden' : 'disabled';
    setCcOn(label);
  };

  // Draw active cues ourselves (above the controls, with the profile's subtitle style and RTL-aware lines).
  const [cueHtml, setCueHtml] = useState('');
  useEffect(() => {
    const v = videoRef.current;
    const iv = setInterval(() => {
      for (const t of v.textTracks) if (t.mode === 'showing') t.mode = 'hidden'; // hls.js shows DEFAULT renditions natively
      const html = [...v.textTracks].filter((t) => t.mode === 'hidden' && (t.kind === 'subtitles' ? t.label !== '' : t.label === ccOn))
        .flatMap((t) => [...(t.activeCues || [])].map((c) => c.text))
        .flatMap((txt) => txt.split('\n'))
        .map((line) => `<div dir="auto">${escapeHtml(line.replace(/<(?!\/?[ibu]>)[^>]*>/g, '')).replace(/&lt;(\/?[ibu])&gt;/g, '<$1>')}</div>`).join('');
      setCueHtml((p) => (p === html ? p : html));
    }, 150);
    return () => clearInterval(iv);
  }, [ccOn]);

  useEffect(() => { const v = videoRef.current; v.volume = volume; v.muted = muted; }, [volume, muted]);
  const setVol = (x) => { x = Math.max(0, Math.min(1, x)); setVolume(x); setMuted(false); localStorage.setItem('kolnoa:volume', x); };
  const toggleMute = () => { const m = !muted; setMuted(m); if (!full) localStorage.setItem('kolnoa:previewMuted', m ? '1' : '0'); };
  const bump = () => {
    setControls(true);
    clearTimeout(hideT.current);
    hideT.current = setTimeout(() => setControls(false), 3500);
  };

  // Keyboard (full mode): space, m, f, c; zapping and digits are handled by the page.
  const keyRef = useRef();
  keyRef.current = (e) => {
    if (!full || e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    const fn = { ' ': () => (videoRef.current.paused ? videoRef.current.play() : videoRef.current.pause()), m: toggleMute, f: toggleFullscreen, c: () => setMenu(menu === 'subs' ? null : 'subs') }[k];
    if (fn) { e.preventDefault(); fn(); bump(); }
  };
  useEffect(() => { const on = (e) => keyRef.current(e); addEventListener('keydown', on); return () => removeEventListener('keydown', on); }, []);

  const t = sess?.tracks;
  const subsLabel = (s) => `${langName(s.lang || 'und')}${s.title ? ' · ' + s.title : ''}${s.codec === 'dvb_teletext' ? ' (teletext)' : ''}${s.bitmap ? ' (burned in)' : ''}`;
  const subStyle = {
    fontSize: `calc(${(settings.subtitlesSize || 100) / 100} * ${full ? 'clamp(18px, 2.4vw, 46px)' : '15px'})`,
    color: settings.subtitlesColor || '#fff',
    background: settings.subtitlesBackground ? `rgba(0,0,0,${settings.subtitlesBackground / 100})` : 'transparent',
    textShadow: settings.subtitlesOutline !== false ? '0 0 3px #000, 0 0 3px #000, 1px 1px 2px #000, -1px -1px 2px #000' : 'none',
  };

  return (
    <div className={`live-player ${full ? 'full' : 'compact'}${controls || paused || status !== 'playing' ? ' show-controls' : ''}`} onMouseMove={bump} onTouchStart={bump}>
      <video
        ref={videoRef}
        playsInline
        onPlaying={() => { setStatus('playing'); setPaused(false); }}
        onWaiting={() => setStatus((s) => (s === 'error' ? s : 'loading'))}
        onPause={() => setPaused(true)}
        onClick={() => (full ? setMenu(null) : onExpand?.())}
        onDoubleClick={toggleFullscreen}
      />
      {cueHtml && <div className={'subtitles' + (controls || paused ? ' raised' : '')}><span style={subStyle} dangerouslySetInnerHTML={{ __html: cueHtml }} /></div>}
      {status === 'loading' && <div className="player-center"><Spinner label={retry ? 'Reconnecting…' : 'Tuning…'} /></div>}
      {status === 'error' && (
        <div className="player-center error-box">
          <p>{error}</p>
          <button className="btn" onClick={() => { setRetry(0); setNonce((n) => n + 1); }}>Try again</button>
        </div>
      )}

      {full && (
        <div className="player-top">
          <button className="icon-btn" onClick={onBack} aria-label="Back"><Icon name="back" /></button>
          <div className="player-title">{title}{subtitle && <small> · {subtitle}</small>}</div>
        </div>
      )}

      <div className="live-controls" onClick={(e) => e.stopPropagation()}>
        {full && onZap && <button className="icon-btn" onClick={() => onZap(-1)} aria-label="Previous channel"><Icon name="up" /></button>}
        {full && onZap && <button className="icon-btn" onClick={() => onZap(1)} aria-label="Next channel"><Icon name="down" /></button>}
        {full && <button className="icon-btn" onClick={() => (videoRef.current.paused ? videoRef.current.play() : videoRef.current.pause())} aria-label={paused ? 'Play' : 'Pause'}><Icon name={paused ? 'play' : 'pause'} /></button>}
        <button className="icon-btn" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}><Icon name={muted ? 'mute' : 'volume'} /></button>
        {full && <input type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(e) => setVol(+e.target.value)} aria-label="Volume" style={{ '--p': `${(muted ? 0 : volume) * 100}%` }} />}
        <span className="live-badge">LIVE</span>
        <div className="spacer" />
        {(t?.subs.length > 0 || captions.length > 0) && (
          <button className={'icon-btn' + (menu === 'subs' ? ' on' : '')} onClick={() => setMenu(menu === 'subs' ? null : 'subs')} aria-label="Subtitles"><Icon name="subtitles" /></button>
        )}
        {full && t?.audio.length > 1 && <button className={'icon-btn' + (menu === 'audio' ? ' on' : '')} onClick={() => setMenu(menu === 'audio' ? null : 'audio')} aria-label="Audio track"><Icon name="audio" /></button>}
        {full && onGuide && <button className="icon-btn" onClick={onGuide} aria-label="TV guide"><Icon name="calendar" /></button>}
        {full && document.pictureInPictureEnabled && <button className="icon-btn" onClick={() => videoRef.current.requestPictureInPicture().catch(() => {})} aria-label="Picture in picture"><Icon name="copy" /></button>}
        <button className="icon-btn" onClick={full ? toggleFullscreen : onExpand} aria-label="Fullscreen"><Icon name="fullscreen" /></button>

        {menu === 'subs' && (
          <div className="menu list-menu">
            <h4>Subtitles</h4>
            <button className={'item' + (t?.selected.sub == null && !ccOn ? ' on' : '')} onClick={() => { showCaption(null); if (t?.selected.sub != null) setSel({ ...sel, sub: -1 }); setMenu(null); }}>Off</button>
            {captions.map((c) => <button key={c} className={'item' + (ccOn === c ? ' on' : '')} onClick={() => { showCaption(c); setMenu(null); }}>Closed captions {c}</button>)}
            {t?.subs.map((s) => (
              <button key={s.index} className={'item' + (t.selected.sub === s.index ? ' on' : '')} onClick={() => { setSel({ ...sel, sub: s.index }); setMenu(null); }}>{subsLabel(s)}</button>
            ))}
          </div>
        )}
        {menu === 'audio' && (
          <div className="menu list-menu">
            <h4>Audio</h4>
            {t.audio.map((a, i) => (
              <button key={a.index} className={'item' + (t.selected.audio === a.index ? ' on' : '')} onClick={() => { setSel({ ...sel, audio: a.index }); setMenu(null); }}>
                {a.lang ? langName(a.lang) : `Track ${i + 1}`} <small>{a.codec} {a.channels}ch</small>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
