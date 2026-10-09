import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Spinner, useAddons, useSettings, useAsync } from '../components.jsx';
import { getMeta, fetchAll, fetchResource } from '../lib/addons.js';
import { getState, saveProgress, finishVideo, saveSettings } from '../lib/store.js';
import { useRoute, go } from '../lib/router.js';
import { unb64, fmtTime, fmtBytes, langName, sameLang, episodeLabel, releasedOf, sortVideos, escapeHtml } from '../lib/util.js';
import { playStream } from './Detail.jsx';
import { ENGINE, engineUrl, NATIVE } from '../lib/engine.js';
import { Video } from '../lib/nativeVideo.jsx';
import { setNativeFullscreen } from '../lib/platform.js';

// ---- what the browser can decode natively
const probeEl = document.createElement('video');
const can = (t) => !!probeEl.canPlayType(t);
const CAPS = {
  hevc: can('video/mp4; codecs="hvc1.1.6.L120.90"'),
  hevc10: can('video/mp4; codecs="hvc1.2.4.L120.90"'),
  av1: can('video/mp4; codecs="av01.0.05M.08"'),
  ac3: can('audio/mp4; codecs="ac-3"'),
  eac3: can('audio/mp4; codecs="ec-3"'),
};
const tenBit = (v) => /10|12/.test(v.pixFmt || '');
const videoOk = (v) => !v
  || (v.codec === 'h264' && !tenBit(v))
  || v.codec === 'vp9' || v.codec === 'vp8'
  || (v.codec === 'av1' && CAPS.av1)
  || (v.codec === 'hevc' && (tenBit(v) ? CAPS.hevc10 : CAPS.hevc));
const audioOk = (a) => !a || ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(a.codec) || (a.codec === 'ac3' && CAPS.ac3) || (a.codec === 'eac3' && CAPS.eac3);

function choosePlan(probe, audioIndex) {
  if (!probe) return { mode: 'direct' };
  // HLS / MPEG-TS (live TV, catch-up) always go through ffmpeg; browsers can't play them progressively.
  if (/hls|mpegts|applehttp/.test(probe.format)) return { mode: 'transcode', v: videoOk(probe.video) ? 'copy' : 'enc', a: 'enc', audio: audioIndex ?? probe.audio[0]?.index };
  const a = audioIndex != null ? probe.audio.find((x) => x.index === audioIndex) : probe.audio[0];
  const firstAudio = !a || a.index === probe.audio[0]?.index;
  const mp4 = /mp4|mov/.test(probe.format);
  const webm = /matroska|webm/.test(probe.format) && ['vp8', 'vp9', 'av1', undefined].includes(probe.video?.codec) && (!a || ['opus', 'vorbis'].includes(a.codec));
  if (videoOk(probe.video) && audioOk(a) && firstAudio && (mp4 || webm)) return { mode: 'direct', audio: a?.index };
  return { mode: 'transcode', v: videoOk(probe.video) ? 'copy' : 'enc', a: audioOk(a) ? 'copy' : 'enc', audio: a?.index };
}

function sourceOf(stream) {
  if (!stream) return {};
  if (stream.ytId) return { yt: stream.ytId };
  if (stream.infoHash) {
    const tr = (stream.sources || []).filter((s) => s.startsWith('tracker:'));
    const qs = new URLSearchParams(tr.map((t) => ['tr', t])).toString();
    return { url: `${ENGINE}/torrent/${stream.infoHash.toLowerCase()}/${stream.fileIdx ?? ''}${qs ? '?' + qs : ''}`, torrent: stream.infoHash, tr };
  }
  const headers = stream.behaviorHints?.proxyHeaders?.request;
  return { url: stream.url, headers };
}

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString();
const getJson = async (url, ms = 30000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  } finally { clearTimeout(t); }
};

export default function Player() {
  const { query } = useRoute();
  const stream = useMemo(() => { try { return unb64(query.get('s')); } catch { return null; } }, []);
  const type = query.get('type'), id = query.get('id'), videoId = query.get('video') || id;
  const addons = useAddons();
  const settings = useSettings();
  const meta = useAsync(() => getMeta(addons, type, id), [type, id, addons.length]).data;
  const src = useMemo(() => sourceOf(stream), [stream]);
  const h = src.headers ? JSON.stringify(src.headers) : undefined;

  const videoRef = useRef();
  const wrapRef = useRef();
  const [probe, setProbe] = useState(undefined); // undefined = probing, null = probe failed
  const [plan, setPlan] = useState(null);
  const [offset, setOffset] = useState(0);
  const [time, setTime] = useState(0);
  const [paused, setPaused] = useState(true);
  const [buffering, setBuffering] = useState(true);
  const [error, setError] = useState(null);
  const [menu, setMenu] = useState(null);
  const [controls, setControls] = useState(true);
  const [scrub, setScrub] = useState(null);
  const [rate, setRate] = useState(1);
  const [volume, setVolume] = useState(() => +localStorage.getItem('kolnoa:volume') || 1);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [stats, setStats] = useState(null);
  const [tracks, setTracks] = useState([]);
  const [addonSubsDone, setAddonSubsDone] = useState(false);
  const [selSub, setSelSub] = useState(null);
  const [subLang, setSubLang] = useState(null);
  const [cues, setCues] = useState([]);
  const [subState, setSubState] = useState({});
  const [subDelay, setSubDelay] = useState(0);
  const [subSize, setSubSize] = useState(settings.subtitlesSize || 100);
  const [toast, setToast] = useState(null);

  // ---- resume point
  const startRef = useRef(null);
  if (startRef.current === null) {
    const item = getState().library[id];
    startRef.current = query.get('t') != null ? +query.get('t')
      : item?.state.video_id === videoId && item.state.timeOffset > 0 ? item.state.timeOffset : 0;
    if (startRef.current > 0) setTimeout(() => setToast({ text: `Resumed from ${fmtTime(startRef.current)}`, action: 'Start over' }), 0);
  }

  const videos = useMemo(() => sortVideos(meta?.videos), [meta]);
  const video = videos.find((v) => v.id === videoId);
  const next = useMemo(() => {
    const i = videos.findIndex((v) => v.id === videoId);
    if (i < 0) return null;
    return videos.slice(i + 1).find((v) => (v.season === 0) === (videos[i].season === 0) && (!releasedOf(v) || new Date(releasedOf(v)) <= Date.now())) || null;
  }, [videos, videoId]);

  // Latest values for timers / listeners.
  const L = useRef({});
  L.current = { meta, plan, offset, probe, next, settings, selSub };
  const absTime = () => (videoRef.current ? (L.current.plan?.mode === 'transcode' ? L.current.offset : 0) + videoRef.current.currentTime : 0);
  const duration = probe?.duration || (plan?.mode === 'direct' && isFinite(videoRef.current?.duration) ? videoRef.current.duration : 0);
  const finished = useRef(false);

  // ---- probe → plan
  useEffect(() => {
    if (!src.url) return;
    if (NATIVE) return setProbe(null);
    let live = true;
    getJson('/api/probe?' + qs({ url: src.url, h }), 60000).then((p) => live && setProbe(p), () => live && setProbe(null));
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (probe === undefined || plan) return;
    const pref = settings.audioLanguage && probe?.audio.find((a) => sameLang(a.lang, settings.audioLanguage));
    const p = choosePlan(probe, pref?.index);
    if (p.mode === 'transcode') { setOffset(startRef.current); startRef.current = 0; }
    setPlan(p);
  }, [probe]);

  const switchPlan = (p) => {
    const t = absTime();
    if (p.mode === 'direct') startRef.current = t; else setOffset(t);
    setError(null); setBuffering(true);
    setPlan(p);
  };

  // ---- load media
  useEffect(() => {
    const v = videoRef.current;
    if (!plan || !v) return;
    if (NATIVE) {
      v.headers = src.headers || null;
      v.src = src.url + (startRef.current ? `#t=${startRef.current}` : '');
      startRef.current = 0;
      v.playbackRate = rate;
      v.play();
      return;
    }
    const direct = src.headers ? '/proxy?' + qs({ url: src.url, h }) : src.url;
    // Start position via media fragment: setting currentTime on loadedmetadata gets reset when autoplay is refused.
    v.src = engineUrl(plan.mode === 'direct'
      ? direct.split('#')[0] + (startRef.current ? `#t=${startRef.current}` : '')
      : '/transcode?' + qs({ url: src.url, t: Math.floor(offset), v: plan.v, a: plan.a, audio: plan.audio, h }));
    if (plan.mode === 'direct') startRef.current = 0;
    v.playbackRate = rate;
    v.play().catch(() => setPaused(true));
  }, [plan, offset]);

  const onError = () => {
    const p = L.current.plan;
    if (!p) return;
    if (NATIVE) { setError(videoRef.current?.error?.message || 'This stream could not be played.'); setBuffering(false); return; }
    if (p.mode === 'direct') return switchPlan({ mode: 'transcode', v: L.current.probe && videoOk(L.current.probe.video) ? 'copy' : 'enc', a: 'enc', audio: p.audio });
    if (p.v === 'copy') return switchPlan({ ...p, v: 'enc', a: 'enc' });
    setError(videoRef.current?.error?.message || 'This stream could not be played.');
    setBuffering(false);
  };

  // ---- clock, progress saving, finish detection
  useEffect(() => {
    const iv = setInterval(() => setTime(absTime()), 250);
    return () => clearInterval(iv);
  }, []);

  const saveNow = () => {
    const { meta } = L.current;
    const v = videoRef.current;
    const d = L.current.probe?.duration || (v && isFinite(v.duration) ? v.duration : 0);
    if (!meta || !v || finished.current || !d || type === 'tv') return;
    const t = absTime();
    if (t < 5) return;
    if (t / d > 0.9) {
      finished.current = true;
      finishVideo(meta, videoId, L.current.next?.id);
    } else saveProgress(meta, videoId, t, d, stream);
  };
  useEffect(() => {
    const iv = setInterval(() => { if (!videoRef.current?.paused) saveNow(); }, 10000);
    addEventListener('pagehide', saveNow);
    return () => { clearInterval(iv); removeEventListener('pagehide', saveNow); saveNow(); };
  }, []);

  const playNext = async () => {
    const { next } = L.current;
    if (!next) return;
    saveNow();
    const addon = addons.find((a) => a.transportUrl === stream._addon);
    const group = stream.behaviorHints?.bingeGroup;
    if (addon && group) {
      setToast({ text: `Loading ${episodeLabel(next)}…` });
      const res = await fetchResource(addon, 'stream', type, next.id).catch(() => null);
      const match = res?.streams?.find((s) => s.behaviorHints?.bingeGroup === group);
      if (match) return playStream({ stream: match, addon, type, id, videoId: next.id });
    }
    go(['detail', type, id, next.id]);
  };

  // ---- torrent stats
  useEffect(() => {
    if (!src.torrent) return;
    const tick = () => getJson(`/api/torrent/${src.torrent}/stats?` + new URLSearchParams(src.tr.map((t) => ['tr', t])), 5000).then(setStats, () => {});
    tick();
    const iv = setInterval(tick, 2000);
    return () => clearInterval(iv);
  }, []);

  // ---- subtitles: addons (with OpenSubtitles hash), the stream's own, embedded text tracks
  useEffect(() => {
    if (!src.url) return;
    let live = true;
    const own = (stream.subtitles || []).map((s, i) => ({ id: `stream:${i}`, lang: s.lang, url: s.url, origin: stream._addonName || 'Stream', order: -1 }));
    setTracks(own);
    (async () => {
      const extra = { filename: stream.behaviorHints?.filename, videoSize: stream.behaviorHints?.videoSize };
      try {
        const hash = await getJson('/api/hash?' + qs({ url: src.url, h }), 8000);
        extra.videoHash = hash.hash;
        extra.videoSize ||= hash.size;
      } catch {}
      await fetchAll(addons, 'subtitles', type, videoId, extra, ({ addon, res }) => {
        if (!live || !res?.subtitles) return;
        const order = addons.indexOf(addon);
        setTracks((prev) => [...prev, ...res.subtitles.map((s, i) => ({ id: `${addon.manifest.id}:${s.id ?? i}:${i}`, lang: s.lang, url: s.url, origin: addon.manifest.name, order }))]);
      });
      if (live) setAddonSubsDone(true);
    })();
    return () => { live = false; };
  }, []);

  const [nativeTracks, setNativeTracks] = useState({ audio: [], text: [], ready: false });
  const [nativeCue, setNativeCue] = useState([]);
  useEffect(() => {
    if (!NATIVE) return;
    const v = videoRef.current;
    const onTracks = () => setNativeTracks({ audio: v.audioTracks, text: v.textTracksList, ready: true });
    const onCues = () => setNativeCue(v.cueText);
    v.addEventListener('tracks', onTracks);
    v.addEventListener('cues', onCues);
    const t = setTimeout(() => setNativeTracks((x) => ({ ...x, ready: true })), 8000);
    return () => { v.removeEventListener('tracks', onTracks); v.removeEventListener('cues', onCues); clearTimeout(t); };
  }, []);

  const allTracks = useMemo(() => [
    ...nativeTracks.text.map((x) => ({ id: `nat:${x.id}`, lang: x.lang || 'und', native: x.id, origin: 'Embedded', label: x.label, order: -2 })),
    ...(probe?.subs || []).filter((s) => s.text).map((s) => ({ id: `emb:${s.index}`, lang: s.lang || 'und', embedded: s.index, origin: 'Embedded', label: [s.title, s.forced && 'forced'].filter(Boolean).join(' · '), order: -2 })),
    ...tracks,
  ].sort((a, b) => a.order - b.order), [probe, tracks, nativeTracks]);

  const userPicked = useRef(false);
  useEffect(() => {
    if (userPicked.current || !addonSubsDone || probe === undefined || (NATIVE && !nativeTracks.ready)) return;
    userPicked.current = true;
    for (const lang of [settings.subtitlesLanguage, settings.subtitlesSecondary]) {
      const t = allTracks.find((x) => sameLang(x.lang, lang) && !/forced/.test(x.label || ''));
      if (t) { setSelSub(t.id); setSubLang(langName(t.lang)); return; }
    }
  }, [addonSubsDone, probe, nativeTracks.ready]);

  const selTrack = allTracks.find((t) => t.id === selSub);
  useEffect(() => {
    setCues([]);
    if (NATIVE) videoRef.current?.selectText(selTrack?.native ?? null); // embedded tracks are decoded by the native player
    if (!selTrack || selTrack.native != null) return setSubState({});
    let live = true;
    setSubState({ loading: true });
    const url = selTrack.embedded != null
      ? '/api/subtitles/embedded?' + qs({ url: src.url, index: selTrack.embedded, h })
      : '/api/subtitles?' + qs({ url: selTrack.url, lang: selTrack.lang });
    getJson(url, 600000).then((c) => live && (setCues(c), setSubState({})), (e) => live && setSubState({ error: e.message }));
    return () => { live = false; };
  }, [selSub]);

  useEffect(() => { setNativeFullscreen(true); return () => setNativeFullscreen(false); }, []);

  // ---- controls visibility, fullscreen, keyboard, media session
  const hideT = useRef();
  const bump = () => {
    setControls(true);
    clearTimeout(hideT.current);
    hideT.current = setTimeout(() => { if (!videoRef.current?.paused && !L.current.menuOpen) setControls(false); }, 3000);
  };
  L.current.menuOpen = !!menu;
  const controlsRef = useRef(controls);
  controlsRef.current = controls || paused;
  useEffect(() => {
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const togglePlay = () => { const v = videoRef.current; v.paused ? v.play() : v.pause(); };
  const seek = (t) => {
    const d = duration || Infinity;
    t = Math.max(0, Math.min(t, d - 1));
    if (!plan) return;
    if (plan.mode === 'direct') videoRef.current.currentTime = t;
    else { setBuffering(true); setOffset(t); }
    setTime(t);
  };
  // Touch: double-tap the left / right third to skip back / forward.
  const touchSeek = (e) => {
    const w = wrapRef.current.clientWidth, x = e.clientX;
    if (x < w / 3) seek(absTime() - (settings.seekStep || 10)); else if (x > (2 * w) / 3) seek(absTime() + (settings.seekStep || 10)); else togglePlay();
  };
  const toggleFs = () => (document.fullscreenElement ? document.exitFullscreen() : wrapRef.current.requestFullscreen());
  const setVol = (v) => { v = Math.max(0, Math.min(1, v)); setVolume(v); setMuted(false); localStorage.setItem('kolnoa:volume', v); };
  useEffect(() => { if (videoRef.current) { videoRef.current.volume = volume; videoRef.current.muted = muted; } }, [volume, muted]);

  const keyRef = useRef();
  keyRef.current = (e) => {
    if (e.defaultPrevented || (e.target.tagName === 'INPUT' && e.target.type !== 'range')) return; // D-pad focus moves win
    const step = settings.seekStep || 10;
    const k = e.key.toLowerCase();
    const handled = {
      ' ': togglePlay, k: togglePlay, mediaplaypause: togglePlay, mediarewind: () => seek(absTime() - 30), mediafastforward: () => seek(absTime() + 30),
      enter: () => { if (document.activeElement?.closest('.player-bottom')) return 'pass'; setControls(true); setTimeout(() => wrapRef.current?.querySelector('.player-bottom .buttons button')?.focus(), 50); }, arrowleft: () => seek(absTime() - step), arrowright: () => seek(absTime() + step),
      arrowup: () => setVol(volume + 0.1), arrowdown: () => setVol(volume - 0.1), f: toggleFs, m: () => setMuted(!muted),
      n: () => next && playNext(), g: () => setSubDelay((d) => d - 0.25), h: () => setSubDelay((d) => d + 0.25),
      escape: () => (menu ? setMenu(null)
        : document.activeElement?.closest('.player-bottom') ? (document.activeElement.blur(), setControls(false)) // TV: Back leaves the controls first
          : !document.fullscreenElement && back()),
    }[k];
    if (handled && handled() !== 'pass') { e.preventDefault(); bump(); }
  };
  useEffect(() => {
    const on = (e) => keyRef.current(e);
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  const title = meta ? meta.name + (video ? ` — ${episodeLabel(video)} ${video.title || video.name || ''}` : '') : '';
  useEffect(() => {
    if (meta && 'mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: video ? `${episodeLabel(video)} ${video.title || video.name || ''}` : meta.name, artist: meta.name, artwork: meta.poster ? [{ src: meta.poster }] : [] });
      navigator.mediaSession.setActionHandler('nexttrack', next ? playNext : null);
    }
  }, [meta, video, next]);

  useEffect(() => { if (toast && !toast.sticky) { const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); } }, [toast]);

  const back = () => { saveNow(); history.length > 1 ? history.back() : go(['detail', type, id]); };

  if (!stream) return <div className="player"><p className="error">Invalid stream.</p></div>;
  if (src.yt) {
    return (
      <div className="player">
        <iframe className="yt" title="YouTube" src={`https://www.youtube-nocookie.com/embed/${src.yt}?autoplay=1`} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />
        <button className="icon-btn player-back floating" onClick={back} aria-label="Back"><Icon name="back" /></button>
      </div>
    );
  }

  const shown = scrub ?? time;
  const nearEnd = next && duration && duration - time < 45;
  const langs = [...new Set(allTracks.map((t) => langName(t.lang)))].sort((a, b) => {
    const rank = (l) => (sameLang(l, settings.subtitlesLanguage) || l === langName(settings.subtitlesLanguage) ? 0 : l === langName(settings.subtitlesSecondary) ? 1 : 2);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  const curLang = subLang || langs[0];

  return (
    <div
      ref={wrapRef}
      className={'player' + (controls || paused ? ' show-controls' : '')}
      onMouseMove={bump}
      onTouchStart={bump}
    >
      <Video
        ref={videoRef}
        playsInline
        onClick={() => (menu ? setMenu(null) : togglePlay())}
        onDoubleClick={(e) => (document.documentElement.classList.contains('kn-touch') ? touchSeek(e) : toggleFs())}
        onPlay={() => { setPaused(false); bump(); }}
        onPause={() => { setPaused(true); saveNow(); setControls(true); }}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => { setBuffering(false); setError(null); }}
        onCanPlay={() => setBuffering(false)}
        onError={onError}
        onEnded={() => { saveNow(); if (L.current.next && settings.autoplayNext) playNext(); }}
      />

      <SubtitleOverlay cues={selTrack?.native != null ? nativeCue.map((text) => ({ start: -1, end: Infinity, text })) : cues} getTime={absTime} delay={subDelay} settings={settings} size={subSize} raised={controls || paused} />

      {(buffering || plan === null) && !error && (
        <div className="player-center">
          <Spinner label={plan === null ? 'Preparing stream…' : 'Buffering…'} />
          {stats && <div className="torrent-stats">{stats.peers} peers · {fmtBytes(stats.downloadSpeed)}/s · {fmtBytes(stats.downloaded)}</div>}
        </div>
      )}
      {error && (
        <div className="player-center error-box">
          <h3>Playback error</h3><p>{error}</p>
          <div className="actions"><button className="btn" onClick={back}>Choose another stream</button></div>
        </div>
      )}

      <div className="player-top">
        <button className="icon-btn" onClick={back} aria-label="Back"><Icon name="back" /></button>
        <div className="player-title">{title}</div>
      </div>

      {nearEnd && (
        <div className="next-card">
          <small>Up next</small>
          <b>{episodeLabel(next)} {next.title || next.name}</b>
          <button className="btn primary" onClick={playNext}><Icon name="next" size={16} />Play next</button>
        </div>
      )}

      {toast && (
        <div className="toast">
          {toast.text}
          {toast.action && <button className="link-btn" onClick={() => { seek(0); setToast(null); }}>{toast.action}</button>}
        </div>
      )}

      <div className="player-bottom" onClick={(e) => e.stopPropagation()}>
        <div className="seek" hidden={!duration}>
          <span>{fmtTime(shown)}</span>
          <input
            type="range" min="0" max={duration || 0} step="1" value={Math.min(shown, duration || 0)} aria-label="Seek"
            style={{ '--p': `${duration ? (shown / duration) * 100 : 0}%` }}
            onChange={(e) => setScrub(+e.target.value)}
            onPointerUp={() => { if (scrub != null) { seek(scrub); setScrub(null); } }}
            onKeyUp={() => { if (scrub != null) { seek(scrub); setScrub(null); } }}
          />
          <span>{fmtTime(duration)}</span>
        </div>
        <div className="buttons">
          <button className="icon-btn" onClick={togglePlay} aria-label={paused ? 'Play' : 'Pause'}><Icon name={paused ? 'play' : 'pause'} /></button>
          <button className="icon-btn" onClick={() => seek(absTime() - (settings.seekStep || 10))} aria-label="Back 10 seconds"><Icon name="rewind" size={18} /></button>
          <button className="icon-btn" onClick={() => seek(absTime() + (settings.seekStep || 10))} aria-label="Forward 10 seconds"><Icon name="ffwd" size={18} /></button>
          {next && <button className="icon-btn" onClick={playNext} aria-label="Next episode"><Icon name="next" /></button>}
          <div className="volume">
            <button className="icon-btn" onClick={() => setMuted(!muted)} aria-label={muted ? 'Unmute' : 'Mute'}><Icon name={muted || volume === 0 ? 'mute' : 'volume'} /></button>
            <input type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(e) => setVol(+e.target.value)} aria-label="Volume" style={{ '--p': `${(muted ? 0 : volume) * 100}%` }} />
          </div>
          <div className="spacer" />
          {subState.loading && <span className="muted small">{selTrack?.embedded != null ? 'Extracting subtitles…' : 'Loading subtitles…'}</span>}
          {subState.error && <span className="error small">Subtitles: {subState.error}</span>}
          <button className={'icon-btn' + (menu === 'subs' ? ' on' : '')} onClick={() => setMenu(menu === 'subs' ? null : 'subs')} aria-label="Subtitles"><Icon name="subtitles" /></button>
          {(NATIVE ? nativeTracks.audio.length : probe?.audio.length) > 1 && <button className={'icon-btn' + (menu === 'audio' ? ' on' : '')} onClick={() => setMenu(menu === 'audio' ? null : 'audio')} aria-label="Audio track"><Icon name="audio" /></button>}
          <button className={'icon-btn' + (menu === 'speed' ? ' on' : '')} onClick={() => setMenu(menu === 'speed' ? null : 'speed')} aria-label="Playback speed"><Icon name="speed" /></button>
          <button className={'icon-btn' + (menu === 'info' ? ' on' : '')} onClick={() => setMenu(menu === 'info' ? null : 'info')} aria-label="Stream info"><Icon name="info" /></button>
          {!NATIVE && document.pictureInPictureEnabled && <button className="icon-btn" onClick={() => videoRef.current.requestPictureInPicture().catch(() => {})} aria-label="Picture in picture"><Icon name="copy" /></button>}
          {!NATIVE && <button className="icon-btn" onClick={toggleFs} aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}><Icon name="fullscreen" /></button>}
        </div>

        {menu === 'subs' && (
          <div className="menu subs-menu">
            <div className="col">
              <h4>Language</h4>
              <button className={'item' + (!selSub ? ' on' : '')} onClick={() => { userPicked.current = true; setSelSub(null); }}>Off</button>
              {langs.map((l) => <button key={l} className={'item' + (curLang === l && selSub ? ' on' : '')} onClick={() => setSubLang(l)}>{l} <small>{allTracks.filter((t) => langName(t.lang) === l).length}</small></button>)}
              {!addonSubsDone && <Spinner />}
            </div>
            <div className="col">
              <h4>Variant</h4>
              {allTracks.filter((t) => langName(t.lang) === curLang).map((t, i) => (
                <button key={t.id} className={'item' + (selSub === t.id ? ' on' : '')} onClick={() => { userPicked.current = true; setSelSub(t.id); }}>
                  {t.origin} {t.label || `#${i + 1}`}
                </button>
              ))}
            </div>
            <div className="col narrow">
              <h4>Delay</h4>
              <div className="stepper"><button onClick={() => setSubDelay(subDelay - 0.25)}>−</button><span>{subDelay.toFixed(2)}s</span><button onClick={() => setSubDelay(subDelay + 0.25)}>+</button></div>
              <h4>Size</h4>
              <div className="stepper"><button onClick={() => setSubSize(subSize - 10)}>−</button><span>{subSize}%</span><button onClick={() => setSubSize(subSize + 10)}>+</button></div>
              <button className="link-btn" onClick={() => saveSettings({ subtitlesSize: subSize })}>Save size as default</button>
            </div>
          </div>
        )}
        {menu === 'audio' && (
          <div className="menu list-menu">
            <h4>Audio</h4>
            {NATIVE && nativeTracks.audio.map((a, i) => (
              <button key={a.id} className={'item' + (a.selected ? ' on' : '')} onClick={() => { setMenu(null); videoRef.current.selectAudio(a.id); }}>
                {a.lang ? langName(a.lang) : a.label || `Track ${i + 1}`} <small>{a.codec} {a.channels ? `${a.channels}ch` : ''}</small>
              </button>
            ))}
            {!NATIVE && probe.audio.map((a) => (
              <button key={a.index} className={'item' + ((plan?.audio ?? probe.audio[0].index) === a.index ? ' on' : '')} onClick={() => { setMenu(null); switchPlan(choosePlan(probe, a.index)); }}>
                {langName(a.lang)} {a.title && `· ${a.title}`} <small>{a.codec} {a.channels}ch</small>
              </button>
            ))}
          </div>
        )}
        {menu === 'speed' && (
          <div className="menu list-menu">
            <h4>Speed</h4>
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => <button key={r} className={'item' + (rate === r ? ' on' : '')} onClick={() => { setRate(r); videoRef.current.playbackRate = r; setMenu(null); }}>{r}×</button>)}
          </div>
        )}
        {menu === 'info' && <InfoMenu stream={stream} plan={plan} probe={probe} stats={stats} src={src} title={title} />}
      </div>
    </div>
  );
}

function InfoMenu({ stream, plan, probe, stats, src, title }) {
  const [copied, setCopied] = useState(false);
  const m3u = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`#EXTM3U\n#EXTINF:-1,${title}\n${src.url}\n`], { type: 'audio/x-mpegurl' }));
    a.download = 'stream.m3u';
    a.click();
  };
  return (
    <div className="menu info-menu">
      <h4>{stream.name || stream._addonName}</h4>
      <p className="pre">{stream.description || stream.title}</p>
      <dl>
        <dt>Mode</dt><dd>{!plan ? '…' : plan.mode === 'direct' ? 'Direct play' : `Transcoding — video ${plan.v === 'copy' ? 'copied' : 'encoded (H.264)'}, audio ${plan.a === 'copy' ? 'copied' : 'encoded (AAC)'}`}</dd>
        {probe?.video && <><dt>Video</dt><dd>{probe.video.codec} {probe.video.width}×{probe.video.height}{probe.video.hdr ? ' HDR' : ''}</dd></>}
        {probe?.audio?.[0] && <><dt>Audio</dt><dd>{probe.audio.map((a) => `${langName(a.lang)} ${a.codec}`).join(', ')}</dd></>}
        {stats && <><dt>Torrent</dt><dd>{stats.peers} peers · ↓ {fmtBytes(stats.downloadSpeed)}/s · {fmtBytes(stats.downloaded)} downloaded</dd></>}
      </dl>
      <div className="actions">
        <button className="btn" onClick={() => navigator.clipboard.writeText(src.url).then(() => setCopied(true))}><Icon name="copy" size={16} />{copied ? 'Copied' : 'Copy stream URL'}</button>
        {!NATIVE && <button className="btn" onClick={m3u}><Icon name="external" size={16} />Open in VLC (.m3u)</button>}
      </div>
    </div>
  );
}

const cueHtml = (text) => text.split('\n')
  .map((line) => `<div dir="auto">${escapeHtml(line).replace(/&lt;(\/?[ibu])&gt;/g, '<$1>')}</div>`).join('');

function SubtitleOverlay({ cues, getTime, delay, settings, size, raised }) {
  const [html, setHtml] = useState('');
  useEffect(() => {
    const tick = () => {
      const t = getTime() - delay;
      const h = cues.filter((c) => c.start <= t && t < c.end).map((c) => cueHtml(c.text)).join('');
      setHtml((p) => (p === h ? p : h));
    };
    tick();
    const iv = setInterval(tick, 100);
    return () => clearInterval(iv);
  }, [cues, delay]);
  if (!html) return null;
  const bg = settings.subtitlesBackground || 0;
  return (
    <div className={'subtitles' + (raised ? ' raised' : '')}>
      <span
        style={{
          fontSize: `calc(${size / 100} * clamp(18px, 2.4vw, 46px))`,
          color: settings.subtitlesColor || '#fff',
          background: bg ? `rgba(0,0,0,${bg / 100})` : 'transparent',
          textShadow: settings.subtitlesOutline !== false ? '0 0 3px #000, 0 0 3px #000, 1px 1px 2px #000, -1px -1px 2px #000' : 'none',
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
