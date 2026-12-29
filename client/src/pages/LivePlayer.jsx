// Live channel player.
//  HLS channels: the engine mirrors the provider's segments into a local 90-minute time-shift buffer (/api/dvr),
//  played untouched by hls.js (desktop) or Media3 (Android). Desktop falls back to an ffmpeg session (/api/live)
//  for plain TS channels, codecs the browser can't decode, another audio track or embedded subtitles.
//  Android plays TS channels directly.
//  The seek bar spans the current programme (TV guide). Inside the local buffer it seeks; before it, on channels
//  with catch-up, playback re-opens from the provider's archive at that moment ("from"), and LIVE returns.
import { warmUsed } from './LiveTV.jsx';
import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Icon, Spinner, useSettings } from '../components.jsx';
import { req } from '../lib/store.js';
import { langName, escapeHtml, fmtTime, FITS, usePictureFit } from '../lib/util.js';
import { NATIVE, ENGINE } from '../lib/engine.js';
import { Video } from '../lib/nativeVideo.jsx';
import { setNativeFullscreen } from '../lib/platform.js';
import { BobLogo } from './BobGuide.jsx';

const HEVC = !NATIVE && !!document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"');
const MAX_RETRIES = 3;
const STEP = 10;
const pad = (n) => String(n).padStart(2, '0');
const hm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
// Xtream timeshift wants the provider's wall clock ("YYYY-MM-DD:HH-MM"): shift the guide's own wall time when known.
const wallOf = (ms, ref) => {
  const m = ref?.w?.match(/^(\d{4})-(\d\d)-(\d\d):(\d\d)-(\d\d)$/);
  const d = new Date(m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) + (ms - ref.s) : ms - new Date(ms).getTimezoneOffset() * 60000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}:${pad(d.getUTCHours())}-${pad(d.getUTCMinutes())}`;
};
// One id per browser tab: the engine stops this tab's previous channel before opening a new one (providers cap connections).
export const VIEWER = sessionStorage.getItem('kolnoa:viewer') || Math.random().toString(36).slice(2);
sessionStorage.setItem('kolnoa:viewer', VIEWER);

export const toggleFullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}));

const cueLines = (texts) => texts.flatMap((t) => t.split('\n'))
  .map((line) => `<div dir="auto">${escapeHtml(line.replace(/<(?!\/?[ibu]>)[^>]*>/g, '')).replace(/&lt;(\/?[ibu])&gt;/g, '<$1>')}</div>`).join('');

export default function LivePlayer({ ch, full, art, title, subtitle, onBack, onExpand, onZap, onGuide, onChannels, onLast, onRecord, recording, epg = [], archive, bob }) {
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
  const [played, setPlayed] = useState(false);
  const [dvr, setDvr] = useState({ start: 0, end: 0, t: 0 });
  const [from, setFrom] = useState(null); // wall-clock ms when playing from the archive, null = live
  const [ff, setFf] = useState(false); // desktop: this channel needs the ffmpeg session
  const [scrub, setScrub] = useState(null);
  const hideT = useRef();

  useEffect(() => { if (full) { setNativeFullscreen(true); return () => setNativeFullscreen(false); } }, [full]);

  // ---- start the channel
  useEffect(() => {
    const v = videoRef.current;
    let hls, live = true, sessionId = null, ping;
    setStatus('loading'); setError(null);
    setDvr({ start: 0, end: 0, t: 0 }); L.current.opened = Date.now();
    const fail = (msg) => { if (live) { setStatus('error'); setError(msg); } };
    const startPing = (id) => { ping = setInterval(() => req('POST', `/api/live/${id}/keepalive`).catch(() => {}), 20000); };

    if (NATIVE && from) {
      const end = Date.now();
      req('GET', `/api/iptv/catchup?ch=${encodeURIComponent(ch.id)}&start=${from}&end=${end}&wall=${encodeURIComponent(wallOf(from, epg.find((p) => p.s <= from && from < p.e)))}`).then((r) => {
        if (!live) return;
        v.headers = { 'User-Agent': r.ua, ...r.headers };
        v.src = r.url;
        v.play();
      }, (e) => fail(e.message));
    } else if (NATIVE || (!from && !ff && sel.audio == null && sel.sub == null && Hls.isSupported())) {
      warmUsed();
      req('POST', '/api/dvr', { ch: ch.id, viewer: VIEWER }).then((r) => {
        if (!live) return r.id && navigator.sendBeacon(`/api/live/${r.id}/release`);
        sessionId = r.id;
        if (r.id) startPing(r.id);
        if (NATIVE) {
          v.headers = r.headers || null;
          v.src = r.direct ? r.url : ENGINE + r.url;
          return v.play();
        }
        if (r.direct) return setFf(true); // plain TS: the browser needs ffmpeg's HLS
        setSess({ id: r.id, dvr: true, tracks: null });
        let recovered = false;
        hls = new Hls({ backBufferLength: 90 * 60, enableWorker: true, renderTextTracksNatively: true, subtitleDisplay: false });
        hls.on(Hls.Events.MANIFEST_PARSED, () => v.play().catch(() => setPaused(true)));
        hls.on(Hls.Events.ERROR, (_, d) => {
          if (!d.fatal) return;
          // Codec the browser can't take, or media that keeps failing: let ffmpeg repackage / transcode it.
          if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered && !/codec|incompatible/i.test(d.details)) { recovered = true; return hls.recoverMediaError(); }
          hls.destroy();
          if (d.type !== Hls.ErrorTypes.NETWORK_ERROR) return live && setFf(true);
          if (retry < MAX_RETRIES) setTimeout(() => live && setRetry((n) => n + 1), 1500);
          else fail('The channel stopped responding.');
        });
        hls.loadSource(ENGINE + r.url);
        hls.attachMedia(v);
      }, (e) => fail(e.message));
    } else {
      const at = from && { from, wall: wallOf(from, epg.find((p) => p.s <= from && from < p.e)) };
      req('POST', '/api/live', { ch: ch.id, ...sel, ...at, audioLang: settings.audioLanguage, subLang: settings.subtitlesLanguage, hevc: HEVC, viewer: VIEWER }).then((r) => {
        sessionId = r.id;
        if (!live) return navigator.sendBeacon(`/api/live/${r.id}/release`);
        startPing(r.id);
        setSess(r);
        if (Hls.isSupported()) {
          // No liveMaxLatency: a paused viewer must be allowed to fall behind the live edge (time-shift).
          // From the archive, start at its first segment, not at the (fast-growing) edge.
          // ffmpeg writes 2 s segments in bursts as the provider's (often 6 s) segments arrive: keep 12 s of slack.
          hls = new Hls({ liveSyncDuration: 12, backBufferLength: 90 * 60, enableWorker: true, renderTextTracksNatively: true, subtitleDisplay: false, startPosition: from ? 0 : -1 });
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
  }, [ch.id, sel.audio, sel.sub, retry, nonce, from, ff]);

  // Direct (buffered) playback on desktop: learn the channel's audio / subtitle tracks once it plays, so the menus
  // can offer them (choosing one switches to the ffmpeg session, which can pick tracks).
  useEffect(() => {
    if (!sess?.dvr || sess.tracks || status !== 'playing') return;
    req('GET', `/api/dvr/${sess.id}/tracks`).then((tracks) => setSess((s) => (s?.id === sess.id ? { ...s, tracks: { ...tracks, selected: { audio: tracks.audio[0]?.index, sub: null } } } : s)), () => {});
  }, [sess?.id, status]);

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

  // ---- position on the wall clock: live = behind the buffer's edge; archive = from + media time
  const now = Date.now();
  const wallAt = (d) => (from ? from + d.t * 1000 : now - Math.max(0, d.end - d.t) * 1000);
  const pos = wallAt(dvr);
  const L = useRef({});
  L.current = { ...L.current, from, pos, dvr };
  useEffect(() => {
    let lastT = -1, moved = Date.now();
    const iv = setInterval(() => {
      const v = videoRef.current;
      const s = v?.seekable;
      if (!s?.length) return;
      setDvr({ start: s.start(0), end: s.end(s.length - 1), t: v.currentTime });
      // The archive ends where it was requested, so playback stalls there: continue from the same moment (or go live).
      if (v.currentTime !== lastT || v.paused || Date.now() - L.current.opened < 15000) { lastT = v.currentTime; moved = Date.now(); }
      else if (L.current.from && Date.now() - moved > 8000) { moved = Date.now(); reopen(); }
    }, 500);
    return () => clearInterval(iv);
  }, []);
  const reopen = () => { const { pos } = L.current; setFrom(Date.now() - pos > 60e3 ? Math.round(pos) : null); };
  const behind = Math.max(0, (now - pos) / 1000);
  const atLive = !from && behind < 12;
  const bufStart = from ? from + dvr.start * 1000 : now - (dvr.end - dvr.start) * 1000;
  const seekWall = (w) => {
    const v = videoRef.current, t0 = Date.now();
    w = Math.min(w, t0);
    if (t0 - w < 8000) return goLive();
    const t = from ? (w - from) / 1000 : dvr.end - (t0 - w) / 1000;
    if (t >= dvr.start && t <= dvr.end - 1) { v.currentTime = t; setDvr({ ...dvr, t }); return; }
    if (from && t > dvr.end && t - dvr.end < 60) { v.currentTime = Math.max(dvr.start, dvr.end - 1); return; } // still arriving
    if (archive) return setFrom(Math.round(w));
    v.currentTime = Math.max(dvr.start, Math.min(t, dvr.end - 2));
  };
  const goLive = () => (from ? setFrom(null) : (videoRef.current.currentTime = dvr.end - 3));
  const skip = (sec) => seekWall(pos + sec * 1000);
  const canBack = archive || dvr.end - dvr.start > STEP;
  // The bar: the programme being watched, else the last two hours (archive) or the buffer.
  const prog = epg.find((p) => p.s <= pos && pos < p.e);
  const span = prog ? [prog.s, prog.e] : archive ? [now - 2 * 3600e3, now] : [bufStart, now];
  const showBar = full && (prog || archive || dvr.end - dvr.start > 30);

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
  const [fit, , cycleFit] = usePictureFit();
  const keyRef = useRef();
  keyRef.current = (e) => {
    if (!full || e.defaultPrevented || e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    const fn = {
      ' ': togglePlay, mediaplaypause: togglePlay, k: togglePlay, m: toggleMute, f: toggleFullscreen, c: () => setMenu(menu === 'subs' ? null : 'subs'),
      arrowleft: () => canBack && skip(-STEP), arrowright: () => !atLive && skip(STEP),
      mediarewind: () => canBack && skip(-30), mediafastforward: () => !atLive && skip(30), r: () => onRecord?.(), z: cycleFit,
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
  const shown = scrub ?? pos / 1000;
  const pct = (ms) => `${Math.max(0, Math.min(100, ((ms - span[0]) / (span[1] - span[0] || 1)) * 100))}%`;

  return (
    <div className={`live-player ${full ? 'full' : 'compact'}${full && bob ? ' bob' : ''}${controls || paused || status !== 'playing' ? ' show-controls' : ''}`} onMouseMove={bump} onTouchStart={bump}>
      <Video
        ref={videoRef}
        playsInline
        style={{ objectFit: fit }}
        onPlaying={() => { setStatus('playing'); setPaused(false); setPlayed(true); }}
        onWaiting={() => setStatus((s) => (s === 'error' ? s : 'loading'))}
        onPause={() => setPaused(true)}
        onEnded={() => from && reopen()}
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
      {full && paused && status !== 'error' && <div className="paused-badge"><Icon name="pause" size={15} />Paused, {fmtTime(behind)} behind live</div>}

      {full && bob && !played && status !== 'error' && (
        // while it opens (BobTV LiveOverlay): the logo on its field, the name, the spinner, Cancel
        <div className="bob-opening">
          <BobLogo src={bob.logo} round={18} name={bob.name} className="bob-logo big" />
          <h2>{bob.name}</h2>
          <Spinner />
          <button className="bob-pill" onClick={onBack}>Cancel</button>
        </div>
      )}
      {full && bob && (
        <div className="bob-osd" onClick={(e) => e.stopPropagation()}>
          <button className="bob-back" onClick={onBack} aria-label="Back"><Icon name="back" size={30} /></button>
          {recording && <span className="rec-dot bob-rec"><Icon name="dot" size={14} />REC</span>}
          <div className="bob-info">
            <div className="bob-name"><b>{bob.name}</b><button className={'bob-livetag' + (atLive ? '' : ' behind')} onClick={goLive} aria-label="Jump to live">LIVE</button>{!atLive && <span className="behind-label">−{fmtTime(behind)}</span>}</div>
            {bob.now && <div className="bob-now"><span>{bob.now[0]}</span><bdi>{bob.now[1]}</bdi></div>}
            {bob.next && <div className="bob-next"><span>{bob.next[0]}</span><bdi>{bob.next[1]}</bdi></div>}
          </div>
          {showBar ? (
            <div className="seek dvr bob-bar">
              <div className="dvr-track">
                <i className="dvr-future" style={{ left: pct(now), right: 0 }} />
                {!archive && <i className="dvr-future" style={{ left: 0, width: pct(bufStart) }} />}
                <input type="range" min={Math.floor(span[0] / 1000)} max={Math.ceil(span[1] / 1000)} step="1" value={Math.round(shown)} aria-label="Position in programme" style={{ '--p': pct(shown * 1000) }}
                  onChange={(e) => setScrub(Math.min(+e.target.value, Date.now() / 1000))}
                  onPointerUp={() => { if (scrub != null) { seekWall(scrub * 1000); setScrub(null); } }}
                  onKeyUp={() => { if (scrub != null) { seekWall(scrub * 1000); setScrub(null); } }} />
                {scrub != null && <b className="dvr-tip" style={{ left: pct(scrub * 1000) }}>{hm(scrub * 1000)}</b>}
              </div>
            </div>
          ) : <div className="bob-bar"><i style={{ width: `${Math.max(0, bob.part) * 100}%` }} /></div>}
          <div className="bob-buttons buttons">
            <button className="bob-ico" onClick={togglePlay} aria-label={paused ? 'Play' : 'Pause'}><Icon name={paused ? 'play' : 'pause'} size={30} /></button>
            {onZap && <button className="bob-ico" onClick={() => onZap(-1)} aria-label="Previous channel"><Icon name="up" size={30} /></button>}
            {onZap && <button className="bob-ico" onClick={() => onZap(1)} aria-label="Next channel"><Icon name="down" size={30} /></button>}
            <span className="bob-vol">
              <button className="bob-ico" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}><Icon name={muted ? 'mute' : 'volume'} size={28} /></button>
              {!NATIVE && <input type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(e) => setVol(+e.target.value)} aria-label="Volume" style={{ '--p': `${(muted ? 0 : volume) * 100}%` }} />}
            </span>
            {canBack && <button className="bob-ico small" onClick={() => skip(-STEP)} aria-label="Back 10 seconds"><Icon name="rewind" size={22} /></button>}
            {!atLive && <button className="bob-ico small" onClick={() => skip(STEP)} aria-label="Forward 10 seconds"><Icon name="ffwd" size={22} /></button>}
            <div className="spacer" />
            {archive && prog && <button className="bob-ico small" onClick={() => seekWall(prog.s)} aria-label="Start over" title="Start over"><Icon name="restart" size={22} /></button>}
            {onLast && <button className="bob-ico small" onClick={onLast} aria-label="Last channel" title="Last channel (0)"><Icon name="swap" size={22} /></button>}
            {onRecord && <button className={'bob-ico small rec-btn' + (recording ? ' on' : '')} onClick={onRecord} aria-label={recording ? 'Recording' : 'Record'}><Icon name="rec" size={22} /></button>}
            {hasSubs && <button className={'bob-ico small' + (menu === 'subs' ? ' on' : '')} onClick={() => setMenu(menu === 'subs' ? null : 'subs')} aria-label="Subtitles"><Icon name="subtitles" size={22} /></button>}
            {audioList.length > 1 && <button className={'bob-ico small' + (menu === 'audio' ? ' on' : '')} onClick={() => setMenu(menu === 'audio' ? null : 'audio')} aria-label="Audio track"><Icon name="audio" size={22} /></button>}
            <button className="bob-ico small" onClick={cycleFit} aria-label="Picture" title="Picture: fit / fill / stretch (Z)"><Icon name={fit} size={22} /></button>
            {onGuide && <button className="bob-guide-btn" onClick={onGuide}>TV guide</button>}
            {onChannels && <button className="bob-ico" onClick={onChannels} aria-label="Channel list" title="Channel list (C)"><Icon name="list" size={30} /></button>}
            {!NATIVE && <button className="bob-ico" onClick={toggleFullscreen} aria-label="Fullscreen"><Icon name="fullscreen" size={28} /></button>}
          </div>
        </div>
      )}
      {full && !bob && (
        <div className="player-top">
          <button className="icon-btn" onClick={onBack} aria-label="Back"><Icon name="back" /></button>
          {art}
          <div className="player-title">{title}{(prog?.t || subtitle) && <small>{prog?.t || subtitle}</small>}</div>
          {recording && <span className="rec-dot"><Icon name="dot" size={14} />REC</span>}
        </div>
      )}

      <div className={'live-controls' + (full && bob ? ' bob-menus' : '')} onClick={(e) => e.stopPropagation()}>
        {showBar && !bob && (
          <div className="seek dvr">
            <span>{hm(span[0])}</span>
            <div className="dvr-track">
              {/* what can't be reached: the future, and (without catch-up) everything before the buffer */}
              <i className="dvr-future" style={{ left: pct(now), right: 0 }} />
              {!archive && <i className="dvr-future" style={{ left: 0, width: pct(bufStart) }} />}
              <input
                type="range" min={Math.floor(span[0] / 1000)} max={Math.ceil(span[1] / 1000)} step="1" value={Math.round(shown)} aria-label="Position in programme"
                style={{ '--p': pct(shown * 1000) }}
                onChange={(e) => setScrub(Math.min(+e.target.value, Date.now() / 1000))}
                onPointerUp={() => { if (scrub != null) { seekWall(scrub * 1000); setScrub(null); } }}
                onKeyUp={() => { if (scrub != null) { seekWall(scrub * 1000); setScrub(null); } }}
              />
              {scrub != null && <b className="dvr-tip" style={{ left: pct(scrub * 1000) }}>{hm(scrub * 1000)}</b>}
            </div>
            <span>{hm(span[1])}</span>
          </div>
        )}
        {!(full && bob) && <div className="buttons">
          {full && onZap && <button className="icon-btn" onClick={() => onZap(-1)} aria-label="Previous channel"><Icon name="up" /></button>}
          {full && onZap && <button className="icon-btn" onClick={() => onZap(1)} aria-label="Next channel"><Icon name="down" /></button>}
          {full && onChannels && <button className="icon-btn" onClick={onChannels} aria-label="Channel list" title="Channel list (Enter)"><Icon name="list" /></button>}
          {full && onLast && <button className="icon-btn" onClick={onLast} aria-label="Last channel" title="Last channel (0)"><Icon name="swap" /></button>}
          <button className="icon-btn" onClick={togglePlay} aria-label={paused ? 'Play' : 'Pause'}><Icon name={paused ? 'play' : 'pause'} /></button>
          {full && canBack && <button className="icon-btn" onClick={() => skip(-STEP)} aria-label="Back 10 seconds"><Icon name="rewind" size={18} /></button>}
          {full && !atLive && <button className="icon-btn" onClick={() => skip(STEP)} aria-label="Forward 10 seconds"><Icon name="ffwd" size={18} /></button>}
          <button className="icon-btn" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}><Icon name={muted ? 'mute' : 'volume'} /></button>
          {full && !NATIVE && <input type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(e) => setVol(+e.target.value)} aria-label="Volume" style={{ '--p': `${(muted ? 0 : volume) * 100}%` }} />}
          <button className={'live-badge' + (atLive ? '' : ' behind')} onClick={goLive} aria-label="Jump to live">LIVE</button>
          {full && !atLive && <span className="behind-label">−{fmtTime(behind)}</span>}
          <div className="spacer" />
          {full && archive && prog && <button className="btn small-btn" onClick={() => seekWall(prog.s)}><Icon name="restart" size={16} />Start over</button>}
          {onRecord && <button className={'icon-btn rec-btn' + (recording ? ' on' : '')} onClick={onRecord} aria-label={recording ? 'Recording' : 'Record'} title={recording ? 'Recording: see Recordings' : 'Record this programme'}><Icon name="rec" /></button>}
          {hasSubs && <button className={'icon-btn' + (menu === 'subs' ? ' on' : '')} onClick={() => setMenu(menu === 'subs' ? null : 'subs')} aria-label="Subtitles"><Icon name="subtitles" /></button>}
          {full && audioList.length > 1 && <button className={'icon-btn' + (menu === 'audio' ? ' on' : '')} onClick={() => setMenu(menu === 'audio' ? null : 'audio')} aria-label="Audio track"><Icon name="audio" /></button>}
          {full && onGuide && <button className="icon-btn" onClick={onGuide} aria-label="TV guide"><Icon name="calendar" /></button>}
          {full && <button className="btn small-btn" onClick={cycleFit} aria-label="Picture" title="Picture: fit / fill / stretch (Z)"><Icon name={fit} size={17} />{FITS.find(([k]) => k === fit)[1]}</button>}
          {full && !NATIVE && document.pictureInPictureEnabled && <button className="icon-btn" onClick={() => videoRef.current.requestPictureInPicture().catch(() => {})} aria-label="Picture in picture"><Icon name="copy" /></button>}
          {!NATIVE && <button className="icon-btn" onClick={full ? toggleFullscreen : onExpand} aria-label="Fullscreen"><Icon name="fullscreen" /></button>}
          {NATIVE && !full && <button className="icon-btn" onClick={onExpand} aria-label="Full screen"><Icon name="fullscreen" /></button>}
        </div>}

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
