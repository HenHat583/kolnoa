// Live channel player.
//  Web/desktop: the engine turns the channel into an HLS session (ffmpeg, 90-minute window) played with hls.js.
//  Android: the engine mirrors HLS channels into a local time-shift buffer (/api/dvr) played by Media3;
//           TS channels play directly. Either way pause / rewind stay inside the buffered window.
import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Icon, Spinner, useSettings } from '../components.jsx';
import { req } from '../lib/store.js';
import { langName, escapeHtml, fmtTime } from '../lib/util.js';
import { NATIVE, ENGINE } from '../lib/engine.js';
import { Video } from '../lib/nativeVideo.jsx';
import { setNativeFullscreen } from '../lib/platform.js';

const HEVC = !NATIVE && !!document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"');
const MAX_RETRIES = 3;
const STEP = 10;
// One id per browser tab: the engine stops this tab's previous channel before opening a new one (providers cap connections).
const VIEWER = sessionStorage.getItem('kolnoa:viewer') || Math.random().toString(36).slice(2);
sessionStorage.setItem('kolnoa:viewer', VIEWER);

export const toggleFullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}));

const cueLines = (texts) => texts.flatMap((t) => t.split('\n'))
  .map((line) => `<div dir="auto">${escapeHtml(line.replace(/<(?!\/?[ibu]>)[^>]*>/g, '')).replace(/&lt;(\/?[ibu])&gt;/g, '<$1>')}</div>`).join('');

export default function LivePlayer({ ch, full, title, subtitle, onBack, onExpand, onZap, onGuide, onRecord, recording, onStartOver }) {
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
  const [nativeTracks, setNativeTracks] = useState({ audio: [], text: [] });
  const [menu, setMenu] = useState(null);
  const [controls, setControls] = useState(true);
  const [dvr, setDvr] = useState({ start: 0, end: 0, t: 0 });
  const [scrub, setScrub] = useState(null);
  const hideT = useRef();

  useEffect(() => { if (full) { setNativeFullscreen(true); return () => setNativeFullscreen(false); } }, [full]);

  // ---- start the channel
  useEffect(() => {
    const v = videoRef.current;
    let hls, live = true, sessionId = null, ping;
    setStatus('loading'); setError(null);
    const fail = (msg) => { if (live) { setStatus('error'); setError(msg); } };
    const startPing = (id) => { ping = setInterval(() => req('POST', `/api/live/${id}/keepalive`).catch(() => {}), 20000); };

    if (NATIVE) {
      req('POST', '/api/dvr', { ch: ch.id, viewer: VIEWER }).then((r) => {
        if (!live) return r.id && navigator.sendBeacon(`/api/live/${r.id}/release`);
        sessionId = r.id;
        if (r.id) startPing(r.id);
        v.headers = r.headers || null;
        v.src = r.direct ? r.url : ENGINE + r.url;
        v.play();
      }, (e) => fail(e.message));
    } else {
      req('POST', '/api/live', { ch: ch.id, ...sel, audioLang: settings.audioLanguage, subLang: settings.subtitlesLanguage, hevc: HEVC, viewer: VIEWER }).then((r) => {
        sessionId = r.id;
        if (!live) return navigator.sendBeacon(`/api/live/${r.id}/release`);
        startPing(r.id);
        setSess(r);
        if (Hls.isSupported()) {
          // No liveMaxLatency: a paused viewer must be allowed to fall behind the live edge (time-shift).
          hls = new Hls({ liveSyncDurationCount: 2, backBufferLength: 90 * 60, enableWorker: true, renderTextTracksNatively: true, subtitleDisplay: false });
          hls.on(Hls.Events.MANIFEST_PARSED, () => v.play().catch(() => setPaused(true)));
          hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_, d) => { if (d.subtitleTracks.length) hls.subtitleTrack = 0; }); // cues load hidden; we draw them
          hls.on(Hls.Events.ERROR, (_, d) => {
            if (!d.fatal) return;
            if (d.type === Hls.ErrorTypes.MEDIA_ERROR) return hls.recoverMediaError();
            hls.destroy();
            if (retry < MAX_RETRIES) setTimeout(() => live && setRetry((n) => n + 1), 1500);
            else fail('The channel stopped responding.');
          });
          hls.loadSource(r.master);
          hls.attachMedia(v);
        } else {
          v.src = r.master; // Safari / smart-TV browsers with native HLS
          v.play().catch(() => setPaused(true));
        }
      }, (e) => fail(e.message));
    }
    return () => {
      live = false;
      clearInterval(ping);
      hls?.destroy();
      if (sessionId) navigator.sendBeacon(`/api/live/${sessionId}/release`);
    };
  }, [ch.id, sel.audio, sel.sub, retry, nonce]);

  // ---- tracks + subtitles
  useEffect(() => {
    const v = videoRef.current;
    if (NATIVE) {
      const onTracks = () => setNativeTracks({ audio: v.audioTracks, text: v.textTracksList });
      const onCues = () => setCueHtml(cueLines(v.cueText));
      v.addEventListener('tracks', onTracks);
      v.addEventListener('cues', onCues);
      return () => { v.removeEventListener('tracks', onTracks); v.removeEventListener('cues', onCues); };
    }
    // CEA-608/708 captions appear as text tracks once the decoder sees them.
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
    if (NATIVE) return;
    const v = videoRef.current;
    const iv = setInterval(() => {
      for (const t of v.textTracks) if (t.mode === 'showing') t.mode = 'hidden'; // hls.js shows DEFAULT renditions natively
      const texts = [...v.textTracks].filter((t) => t.mode === 'hidden' && (t.kind === 'subtitles' ? t.label !== '' : t.label === ccOn))
        .flatMap((t) => [...(t.activeCues || [])].map((c) => c.text));
      const html = cueLines(texts);
      setCueHtml((p) => (p === html ? p : html));
    }, 150);
    return () => clearInterval(iv);
  }, [ccOn]);

  // ---- time-shift window
  useEffect(() => {
    const iv = setInterval(() => {
      const v = videoRef.current;
      const s = v?.seekable;
      if (!s?.length) return;
      setDvr({ start: s.start(0), end: s.end(s.length - 1), t: v.currentTime });
    }, 500);
    return () => clearInterval(iv);
  }, []);
  const behind = Math.max(0, dvr.end - dvr.t);
  const atLive = behind < 12;
  const canShift = dvr.end - dvr.start > 30;
  const seekTo = (t) => { const v = videoRef.current; v.currentTime = Math.max(dvr.start, Math.min(t, dvr.end - 2)); };
  const goLive = () => seekTo(dvr.end - 3);

  // ---- volume / controls
  useEffect(() => { const v = videoRef.current; v.volume = volume; v.muted = muted; }, [volume, muted]);
  const setVol = (x) => { x = Math.max(0, Math.min(1, x)); setVolume(x); setMuted(false); localStorage.setItem('kolnoa:volume', x); };
  const toggleMute = () => { const m = !muted; setMuted(m); if (!full) localStorage.setItem('kolnoa:previewMuted', m ? '1' : '0'); };
  const togglePlay = () => (videoRef.current.paused ? videoRef.current.play() : videoRef.current.pause());
  const bump = () => {
    setControls(true);
    clearTimeout(hideT.current);
    hideT.current = setTimeout(() => setControls(false), 4000);
  };

  // Keyboard / TV remote (full mode): play-pause, ←/→ rewind/forward, m, f, c, r. Zapping and digits belong to the page.
  const keyRef = useRef();
  keyRef.current = (e) => {
    if (!full || e.defaultPrevented || e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    const fn = {
      ' ': togglePlay, mediaplaypause: togglePlay, k: togglePlay, m: toggleMute, f: toggleFullscreen, c: () => setMenu(menu === 'subs' ? null : 'subs'),
      arrowleft: () => canShift && seekTo(dvr.t - STEP), arrowright: () => canShift && (atLive ? null : seekTo(dvr.t + STEP)),
      mediarewind: () => canShift && seekTo(dvr.t - 30), mediafastforward: () => canShift && seekTo(dvr.t + 30), r: () => onRecord?.(),
      enter: () => (document.activeElement?.closest('.live-controls') ? 'pass' : (bump(), setTimeout(() => document.querySelector('.live-controls .buttons button[aria-label="Play"], .live-controls .buttons button[aria-label="Pause"]')?.focus(), 50))),
    }[k];
    if (fn && fn() !== 'pass') { e.preventDefault(); bump(); }
  };
  useEffect(() => { const on = (e) => keyRef.current(e); addEventListener('keydown', on); return () => removeEventListener('keydown', on); }, []);

  // ---- menus
  const t = sess?.tracks;
  const subsLabel = (s) => `${langName(s.lang || 'und')}${s.title ? ' · ' + s.title : ''}${s.codec === 'dvb_teletext' ? ' (teletext)' : ''}${s.bitmap ? ' (burned in)' : ''}`;
  const subStyle = {
    fontSize: `calc(${(settings.subtitlesSize || 100) / 100} * ${full ? 'clamp(18px, 2.4vw, 46px)' : '15px'})`,
    color: settings.subtitlesColor || '#fff',
    background: settings.subtitlesBackground ? `rgba(0,0,0,${settings.subtitlesBackground / 100})` : 'transparent',
    textShadow: settings.subtitlesOutline !== false ? '0 0 3px #000, 0 0 3px #000, 1px 1px 2px #000, -1px -1px 2px #000' : 'none',
  };
  const audioList = NATIVE ? nativeTracks.audio : t?.audio || [];
  const hasSubs = NATIVE ? nativeTracks.text.length > 0 : t?.subs.length > 0 || captions.length > 0;
  const shown = scrub ?? dvr.t;

  return (
    <div className={`live-player ${full ? 'full' : 'compact'}${controls || paused || status !== 'playing' ? ' show-controls' : ''}`} onMouseMove={bump} onTouchStart={bump}>
      <Video
        ref={videoRef}
        playsInline
        onPlaying={() => { setStatus('playing'); setPaused(false); }}
        onWaiting={() => setStatus((s) => (s === 'error' ? s : 'loading'))}
        onPause={() => setPaused(true)}
        onPlay={() => setPaused(false)}
        onError={() => { if (NATIVE) { setStatus('error'); setError(videoRef.current?.error?.message || 'Playback failed'); } }}
        onClick={() => (full ? (menu ? setMenu(null) : bump()) : onExpand?.())}
        onDoubleClick={toggleFullscreen}
      />
      {cueHtml && <div className={'subtitles' + (controls || paused ? ' raised' : '')}><span style={subStyle} dangerouslySetInnerHTML={{ __html: cueHtml }} /></div>}
      {status === 'loading' && !paused && <div className="player-center"><Spinner label={retry ? 'Reconnecting…' : 'Tuning…'} /></div>}
      {status === 'error' && (
        <div className="player-center error-box">
          <p>{error}</p>
          <button className="btn" onClick={() => { setRetry(0); setNonce((n) => n + 1); }}>Try again</button>
        </div>
      )}
      {full && paused && status !== 'error' && <div className="paused-badge">❚❚ Paused{canShift ? ` · ${fmtTime(behind)} behind live` : ''}</div>}

      {full && (
        <div className="player-top">
          <button className="icon-btn" onClick={onBack} aria-label="Back"><Icon name="back" /></button>
          <div className="player-title">{title}{subtitle && <small> · {subtitle}</small>}</div>
          {recording && <span className="rec-dot">● REC</span>}
        </div>
      )}

      <div className="live-controls" onClick={(e) => e.stopPropagation()}>
        {full && canShift && (
          <div className="seek dvr">
            <span>{atLive ? '' : `−${fmtTime(behind)}`}</span>
            <input
              type="range" min={dvr.start} max={dvr.end} step="1" value={Math.min(shown, dvr.end)} aria-label="Time-shift position"
              style={{ '--p': `${((shown - dvr.start) / (dvr.end - dvr.start || 1)) * 100}%` }}
              onChange={(e) => setScrub(+e.target.value)}
              onPointerUp={() => { if (scrub != null) { seekTo(scrub); setScrub(null); } }}
              onKeyUp={() => { if (scrub != null) { seekTo(scrub); setScrub(null); } }}
            />
            <span>{fmtTime(dvr.end - dvr.start)}</span>
          </div>
        )}
        <div className="buttons">
          {full && onZap && <button className="icon-btn" onClick={() => onZap(-1)} aria-label="Previous channel"><Icon name="up" /></button>}
          {full && onZap && <button className="icon-btn" onClick={() => onZap(1)} aria-label="Next channel"><Icon name="down" /></button>}
          <button className="icon-btn" onClick={togglePlay} aria-label={paused ? 'Play' : 'Pause'}><Icon name={paused ? 'play' : 'pause'} /></button>
          {full && canShift && <button className="icon-btn" onClick={() => seekTo(dvr.t - STEP)} aria-label="Back 10 seconds"><Icon name="rewind" size={18} /></button>}
          {full && canShift && !atLive && <button className="icon-btn" onClick={() => seekTo(dvr.t + STEP)} aria-label="Forward 10 seconds"><Icon name="ffwd" size={18} /></button>}
          <button className="icon-btn" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}><Icon name={muted ? 'mute' : 'volume'} /></button>
          {full && !NATIVE && <input type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(e) => setVol(+e.target.value)} aria-label="Volume" style={{ '--p': `${(muted ? 0 : volume) * 100}%` }} />}
          <button className={'live-badge' + (atLive ? '' : ' behind')} onClick={goLive} aria-label="Jump to live">LIVE</button>
          <div className="spacer" />
          {full && onStartOver && <button className="btn small-btn" onClick={onStartOver}>⟲ Start over</button>}
          {onRecord && <button className={'icon-btn rec-btn' + (recording ? ' on' : '')} onClick={onRecord} aria-label={recording ? 'Recording' : 'Record'} title={recording ? 'Recording — see Recordings' : 'Record this programme'}>●</button>}
          {hasSubs && <button className={'icon-btn' + (menu === 'subs' ? ' on' : '')} onClick={() => setMenu(menu === 'subs' ? null : 'subs')} aria-label="Subtitles"><Icon name="subtitles" /></button>}
          {full && audioList.length > 1 && <button className={'icon-btn' + (menu === 'audio' ? ' on' : '')} onClick={() => setMenu(menu === 'audio' ? null : 'audio')} aria-label="Audio track"><Icon name="audio" /></button>}
          {full && onGuide && <button className="icon-btn" onClick={onGuide} aria-label="TV guide"><Icon name="calendar" /></button>}
          {full && !NATIVE && document.pictureInPictureEnabled && <button className="icon-btn" onClick={() => videoRef.current.requestPictureInPicture().catch(() => {})} aria-label="Picture in picture"><Icon name="copy" /></button>}
          {!NATIVE && <button className="icon-btn" onClick={full ? toggleFullscreen : onExpand} aria-label="Fullscreen"><Icon name="fullscreen" /></button>}
          {NATIVE && !full && <button className="icon-btn" onClick={onExpand} aria-label="Full screen"><Icon name="fullscreen" /></button>}
        </div>

        {menu === 'subs' && (
          <div className="menu list-menu">
            <h4>Subtitles</h4>
            {NATIVE ? (
              <>
                <button className={'item' + (!nativeTracks.text.some((x) => x.selected) ? ' on' : '')} onClick={() => { videoRef.current.selectText(null); setCueHtml(''); setMenu(null); }}>Off</button>
                {nativeTracks.text.map((x) => (
                  <button key={x.id} className={'item' + (x.selected ? ' on' : '')} onClick={() => { videoRef.current.selectText(x.id); setMenu(null); }}>
                    {x.label || langName(x.lang || 'und')}{x.kind === 'cc' ? ' (CC)' : ''}
                  </button>
                ))}
              </>
            ) : (
              <>
                <button className={'item' + (t?.selected.sub == null && !ccOn ? ' on' : '')} onClick={() => { showCaption(null); if (t?.selected.sub != null) setSel({ ...sel, sub: -1 }); setMenu(null); }}>Off</button>
                {captions.map((c) => <button key={c} className={'item' + (ccOn === c ? ' on' : '')} onClick={() => { showCaption(c); setMenu(null); }}>Closed captions {c}</button>)}
                {t?.subs.map((s) => (
                  <button key={s.index} className={'item' + (t.selected.sub === s.index ? ' on' : '')} onClick={() => { setSel({ ...sel, sub: s.index }); setMenu(null); }}>{subsLabel(s)}</button>
                ))}
              </>
            )}
          </div>
        )}
        {menu === 'audio' && (
          <div className="menu list-menu">
            <h4>Audio</h4>
            {audioList.map((a, i) => {
              const on = NATIVE ? a.selected : t.selected.audio === a.index;
              return (
                <button key={a.id ?? a.index} className={'item' + (on ? ' on' : '')} onClick={() => { NATIVE ? videoRef.current.selectAudio(a.id) : setSel({ ...sel, audio: a.index }); setMenu(null); }}>
                  {a.lang ? langName(a.lang) : a.label || `Track ${i + 1}`} <small>{a.codec} {a.channels ? `${a.channels}ch` : ''}</small>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
