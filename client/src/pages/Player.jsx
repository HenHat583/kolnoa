import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Icon, Spinner, Still, TitleLogo, useAddons, useSettings, useAsync } from '../components.jsx';
import { getMeta, fetchAll, supports } from '../lib/addons.js';
import { rankStreams, isAnime, isAnimeIL } from '../../../server/rank.js';
import { getState, saveProgress, finishVideo, saveSettings } from '../lib/store.js';
import { useRoute, usePlayerRoute, go, href } from '../lib/router.js';
import { b64, unb64, fmtTime, fmtBytes, langName, sameLang, episodeLabel, releasedOf, sortVideos, escapeHtml, FITS, usePictureFit } from '../lib/util.js';
import { ENGINE, engineUrl, NATIVE } from '../lib/engine.js';
import { Video } from '../lib/nativeVideo.jsx';
import { setNativeFullscreen } from '../lib/platform.js';
import { refKey, refLoad, refSave, refAdd, nextRead } from '../lib/refsync.js';
import { listOf } from './Detail.jsx';
import { releaseWarm } from './LiveTV.jsx';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
// Chrome / Electron with AudioVideoTracks: a file's other audio languages play directly, switched in place.
const AUDIO_TRACKS = 'audioTracks' in HTMLMediaElement.prototype;
const audioOk = (a) => !a || ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(a.codec) || (a.codec === 'ac3' && CAPS.ac3) || (a.codec === 'eac3' && CAPS.eac3);

function choosePlan(probe, audioIndex) {
  if (!probe) return { mode: 'direct' };
  // HLS / MPEG-TS (live TV, catch-up) always go through ffmpeg; browsers can't play them progressively.
  if (/hls|mpegts|applehttp/.test(probe.format)) return { mode: 'transcode', v: videoOk(probe.video) ? 'copy' : 'enc', a: 'enc', audio: audioIndex ?? probe.audio[0]?.index };
  const a = audioIndex != null ? probe.audio.find((x) => x.index === audioIndex) : probe.audio[0];
  const firstAudio = !a || a.index === probe.audio[0]?.index;
  const mp4 = /mp4|mov/.test(probe.format);
  const webm = /matroska|webm/.test(probe.format) && ['vp8', 'vp9', 'av1', undefined].includes(probe.video?.codec) && (!a || ['opus', 'vorbis'].includes(a.codec));
  if (videoOk(probe.video) && audioOk(a) && (firstAudio || AUDIO_TRACKS) && (mp4 || webm)) return { mode: 'direct', audio: a?.index };
  return { mode: 'transcode', v: videoOk(probe.video) ? 'copy' : 'enc', a: audioOk(a) ? 'copy' : 'enc', audio: a?.index };
}

export function sourceOf(stream) {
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

const AUTO_HE = 'עברית · תרגום אוטומטי'; // until the engine says which translated it (r.by)
const HOME_ADDON = 'עברית · תוסף התרגום הביתי'; // Hen's translate addon on his PC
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

const SWITCH_AFTER = 10; // seconds a source gets to start before the next one is tried
// AnimeIL's HLS goes through ffmpeg here (probe + keyframe + cut: ~6-12 s from a resume point); it is the one wanted.
const budget = (s) => (isAnimeIL(s) ? 25 : SWITCH_AFTER);
const RACE = 2; // sources checked in the background while one is loading
export const isDebrid = (s) => !!s.url && [s.name, s._addonName, s.url].some((x) => /torrentio|debrid|comet|mediafusion|\/resolve\/|\[RD(?:[+⚡]|\])/i.test(x));
export const playable = (s) => s.url || s.infoHash || s.ytId;
// Checks Home's warm-up already made (Preview.jsx warmTitle): a source that passed opens without asking again (5 min).
export const warmChecks = new Map();
export function warmCheck(s) {
  const key = streamKey(s), src = sourceOf(s), old = warmChecks.get(key);
  if (old && Date.now() - old.at < 300000) return old.pending;
  const entry = { at: Date.now() };
  entry.pending = getJson('/api/alive?' + qs({ url: src.url, h: src.headers && JSON.stringify(src.headers), debrid: isDebrid(s) ? 1 : undefined }), 15000)
    .then((r) => { entry.ok = !!r.ok; if (!r.ok) warmChecks.delete(key); return r.ok; }, () => { warmChecks.delete(key); return false; });
  warmChecks.set(key, entry);
  return entry.pending;
}
export const streamKey = (s) => (s.infoHash ? `${s.infoHash.toLowerCase()}:${s.fileIdx ?? ''}` : s.url || s.ytId);
const standardHd = (s) => {
  const label = [s.name, s.description, s.title].join(' ');
  return /\b(1080p|720p|[xh][. ]?264|avc)\b/i.test(label) && !/\b(2160p|4k|[xh][. ]?265|hevc|av1|dv|hdr\d*|10bit)\b/i.test(label);
};
export const streamLabel = (s) => ({
  name: (s.name || s._addonName || 'Stream').replace(/\s*\n\s*/g, ' '),
  detail: (s.description || s.title || (s.infoHash ? 'Torrent' : 'Direct link')).split('\n').filter(Boolean).slice(0, 2).join(' · '),
});

// Picks a source by itself: the given one (resume / catch-up / recording) or the addons' streams in the order of
// server/rank.js (AnimeIL first, then addon order with seeded torrents weighed by resolution vs seeders).
// While one loads, the next few are warmed up in the engine; a source that errors, or doesn't start within 10 s, is
// replaced by the warmed one that answered first (else the next one not known dead). "Source" switches by hand.
export default function Player() {
  useEffect(() => { releaseWarm(); }, []); // a film starts: the live channel warmed at launch is given back
  const route = useRoute(), embed = usePlayerRoute();
  const query = embed?.query || route.query;
  const type = query.get('type'), id = query.get('id'), videoId = query.get('video') || id;
  const addons = useAddons();
  const startAt = useRef(null);
  const given = useRef(undefined);
  if (given.current === undefined) {
    const item = getState().library[id];
    const resuming = item?.state.video_id === videoId && item.state.timeOffset > 0;
    startAt.current = query.get('t') != null ? +query.get('t') : resuming ? item.state.timeOffset : 0;
    try { given.current = query.get('s') ? unb64(query.get('s')) : null; } catch { given.current = null; }
    if (!given.current && resuming && startAt.current > 0 && item.state.lastStream?.videoId === videoId) given.current = item.state.lastStream.stream;
  }
  const [list, setList] = useState(given.current ? [given.current] : null); // null: still asking the addons
  const [idx, setIdx] = useState(0);
  const [started, setStarted] = useState(false);
  const [left, setLeft] = useState(SWITCH_AFTER);
  const [exhausted, setExhausted] = useState(false);
  const pos = useRef(0);

  useEffect(() => {
    if (type === 'tv') { setList((l) => l || []); return; } // IPTV catch-up / recordings: only the given stream
    let live = true, ready = !!given.current, timer;
    const got = [];
    const bg = query.get('bg');
    const seen = new Set(given.current ? [streamKey(given.current)] : []);
    const flush = () => {
      ready = true; clearTimeout(timer);
      const add = rankStreams(got.splice(0).sort((a, b) => a._o - b._o || a._i - b._i), { bg, maxRes: getState().settings?.maxQuality || 0 })
        .filter((x) => !seen.has(streamKey(x)) && seen.add(streamKey(x)));
      if (live) setList((prev) => [...(prev || []), ...add]);
    };
    // Anime: AnimeIL (Hebrew subtitles) goes first, so its answer is waited for (up to 15 s) before the first pick.
    const ail = addons.find((a) => /anime\s*il/i.test(a.manifest.name) && supports(a, 'stream', type, videoId));
    let ailDone = !ail, anime = false;
    if (ail) getMeta(addons, type, id).then((m) => { anime = isAnime(m, id); }, () => {});
    const t0 = Date.now();
    const due = () => {
      if (ready) return flush();
      if (anime && !ailDone && Date.now() - t0 < 15000) { clearTimeout(timer); timer = setTimeout(due, 500); return; }
      flush();
    };
    fetchAll(addons, 'stream', type, videoId, null, ({ addon, res }) => {
      if (addon === ail) ailDone = true;
      if (!live || !res?.streams?.length) return;
      const o = addons.indexOf(addon);
      got.push(...res.streams.filter(playable).map((x, i) => ({ ...x, _addon: addon.transportUrl, _addonName: addon.manifest.name, _o: o, _i: i })));
      if (ready) flush(); else timer ||= setTimeout(due, 5000); // give slower, higher-priority addons a moment
    }).finally(() => { ailDone = true; flush(); });
    return () => { live = false; clearTimeout(timer); };
  }, []);

  const L = useRef();
  L.current = { list, idx };
  const checks = useRef(new Map()); // share in-flight checks between the next candidates and the selected source
  const tried = useRef(new Set());
  const [, bump] = useReducer((x) => x + 1, 0);
  const check = (s) => checks.current.get(streamKey(s));
  const preflight = (s) => {
    const key = streamKey(s), prior = check(s);
    if (prior) return prior.pending;
    const w = warmChecks.get(key);
    if (w?.ok && Date.now() - w.at < 300000) { checks.current.set(key, { ok: true, at: w.at, pending: Promise.resolve(true) }); bump(); return Promise.resolve(true); }
    const src = sourceOf(s);
    const entry = {};
    checks.current.set(key, entry);
    entry.pending = getJson('/api/alive?' + qs({ url: src.url, h: src.headers && JSON.stringify(src.headers), debrid: isDebrid(s) ? 1 : undefined }), 15000)
      .catch(() => ({ ok: false })).then((r) => {
        // A torrent still finding peers keeps its turn. A debrid link must pass before playback.
        entry.ok = r.ok ? true : r.error === 'timeout' && !isDebrid(s) ? undefined : false;
        entry.at = Date.now();
        bump();
        return r.ok;
      });
    return entry.pending;
  };
  const untried = () => L.current.list.map((_, j) => j).filter((j) => j !== L.current.idx && !tried.current.has(j) && check(L.current.list[j])?.ok !== false);
  // The warmed source that came up first, else the next one in order.
  const nextUp = () => {
    const c = untried(), { list, idx } = L.current;
    // After a failed preview avoid trying dozens of consecutive 4K remuxes from the same addon.
    if (embed?.preview && c.length && list[idx]._addon === list[c[0]]._addon) {
      const hd = c.find((j) => list[j]._addon === list[idx]._addon && standardHd(list[j]));
      if (hd != null) return hd;
    }
    return c.filter((j) => check(list[j])?.ok).sort((a, b) => check(list[a]).at - check(list[b]).at)[0] ?? c[0] ?? -1;
  };
  const pick = (i, auto) => {
    if (pos.current > 5) startAt.current = pos.current; // a switch keeps the position
    setStarted(false); setExhausted(false);
    if (!auto) { tried.current.clear(); checks.current.forEach((v, k) => v.ok === false && checks.current.delete(k)); } // by hand: all get another chance
    if (i >= 0 && i < L.current.list.length) setIdx(i); else if (auto) setExhausted(true);
  };
  const failed = () => { tried.current.add(L.current.idx); pick(nextUp(), true); };

  // A saved source can fail before any of the addons reply.
  useEffect(() => {
    if (exhausted && untried().length) pick(nextUp(), true);
  }, [exhausted, list]);

  useEffect(() => {
    if (!list || started || exhausted) return;
    for (const j of untried().slice(0, RACE)) {
      if (!check(list[j]) && !list[j].ytId) preflight(list[j]);
    }
  }, [list, idx, started, exhausted]); // a failed background check must not fan out through the whole list

  useEffect(() => {
    if (started || exhausted || !list?.[idx]) return;
    const t0 = Date.now();
    const b = budget(list[idx]);
    setLeft(b);
    const iv = setInterval(() => {
      const l = b - Math.round((Date.now() - t0) / 1000);
      setLeft(Math.max(0, l));
      // Out of time: move on, unless nothing else is left to try (then this one gets all the time it needs).
      if (l <= 0 && untried().length) { clearInterval(iv); failed(); }
    }, 1000);
    return () => clearInterval(iv);
  }, [idx, started, exhausted, !!list?.[idx]]);

  const back = () => (history.length > 1 ? history.back() : go(['detail', type, id]));
  if (!list?.length) {
    return ( // in the card this is only a backdrop: no spinner, and the remote still moves between its buttons
      <div className={'player ' + (embed?.preview ? 'preview' : 'show-controls')}>
        <div className="player-top"><button className="icon-btn" onClick={back} aria-label="Back"><Icon name="back" /></button></div>
        <div className="player-center">
          {!list ? <Spinner label="Finding a source…" /> : (
            <div className="error-box"><h3>No sources found</h3><p>None of your addons has a stream for this title.</p><a className="btn" href="#/addons">Addons</a></div>
          )}
        </div>
      </div>
    );
  }
  const sources = { list, idx, pick, started, left, exhausted, more: list.length > 1 && untried().length > 0, check, preflight };
  return <PlayerCore key={idx} stream={list[idx]} start={startAt.current} announce={idx === 0 && !!given.current} sources={sources} pos={pos} onFail={failed} onStarted={() => setStarted(true)}
    preview={!!embed?.preview} />;
}

// preview: playing small and muted in the preview card (no controls, keys, progress saving).
function PlayerCore({ stream, start, announce, sources, pos, onFail, onStarted, preview }) {
  const route = useRoute(), embed = usePlayerRoute();
  const query = embed?.query || route.query;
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
  const [frame, setFrame] = useState(false); // a picture is on screen (false again while a new stream loads)
  const [menu, setMenu] = useState(() => embed?.panel || query.get('panel') || null); // 'episodes' / 'about': the side panel
  const [controls, setControls] = useState(true);
  const [scrub, setScrub] = useState(null);
  const [rate, setRate] = useState(1);
  const [fit, setFit, cycleFit] = usePictureFit();
  // Upscaling: the screen already scales the picture up; below the chosen size a GPU sharpen pass restores the edges.
  const [vh, setVh] = useState(0);
  const up = settings.upscale || '1080';
  const upscaled = NATIVE || preview || !vh || up === 'off' ? null
    : vh < 1000 ? (up === '4k' ? 'strong' : 'soft') : up === '4k' && vh < 1500 ? 'soft' : null;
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
  const [sync, setSync] = useState(null); // { state: 'syncing' | 'synced' | 'aligned' | 'unsure' | 'none', text }
  const [subDelay, setSubDelay] = useState(0);
  const [subSize, setSubSize] = useState(settings.subtitlesSize || 100);
  const [, setAudioNow] = useState(null); // re-render after an in-place audio switch (plan.audio holds it)
  const [toast, setToast] = useState(null);

  // ---- resume point
  const startRef = useRef(null);
  if (startRef.current === null) {
    startRef.current = start || 0;
    if (announce && startRef.current > 0) setTimeout(() => setToast({ text: `Resumed from ${fmtTime(startRef.current)}`, action: 'Start over' }), 0);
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
  L.current = { meta, plan, offset, probe, next, settings, selSub, preview, tracks };
  const absTime = () => (videoRef.current ? (L.current.plan?.mode === 'transcode' ? L.current.offset : 0) + videoRef.current.currentTime : 0);
  const duration = probe?.duration || (plan?.mode === 'direct' && isFinite(videoRef.current?.duration) ? videoRef.current.duration : 0);
  const finished = useRef(false);
  // Torrentio may deliver a playable 30-second debrid error instead of the movie.
  // Reject it before starting playback or recording the title as watched.
  const debridClip = (seconds) => seconds >= 29 && seconds <= 31 && isDebrid(stream);

  // ---- probe → plan
  useEffect(() => {
    if (!src.url) return;
    let live = true;
    // A link that is gone (404/410) or a host that doesn't exist won't play any other way either: next source right away.
    // Anything else (403 to ffprobe, odd servers) still gets a direct try in the browser.
    const DEAD = /Server returned 40[4]|Server returned 410|Connection refused|Name or service not known|No such host|getaddrinfo|ENOTFOUND|ECONNREFUSED/i;
    const startProbe = async () => {
      // The first source was never in the background race. Check it too, even if ffprobe
      // cannot read the file and would otherwise fall back to direct playback.
      if (isDebrid(stream) && !await sources.preflight(stream)) return live && onFail();
      if (!live) return;
      if (NATIVE) return setProbe(null);
      getJson('/api/probe?' + qs({ url: src.url, h }), 60000).then((p) => live && setProbe(p), (e) => live && (DEAD.test(e?.message || '') ? onFail() : setProbe(null)));
    };
    startProbe();
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (probe === undefined || plan) return;
    if (debridClip(probe?.duration)) return onFail();
    const pref = settings.audioLanguage && probe?.audio.find((a) => sameLang(a.lang, settings.audioLanguage));
    const p = choosePlan(probe, pref?.index);
    if (p.mode === 'transcode') { setOffset(startRef.current); startRef.current = 0; }
    setPlan(p);
  }, [probe]);

  // Direct play: enable one of the file's audio tracks without touching the source. False when the browser can't.
  const pickAudio = (index) => {
    const at = videoRef.current?.audioTracks, k = L.current.probe?.audio.findIndex((x) => x.index === index);
    if (!AUDIO_TRACKS || !at || k < 0 || at.length !== L.current.probe.audio.length) return false;
    for (let i = 0; i < at.length; i++) at[i].enabled = i === k;
    return true;
  };
  const switchPlan = (p) => {
    const t = absTime();
    holdFrame(videoRef.current); // a reload (transcoded streams) keeps the last picture until the new one arrives
    if (p.mode === 'direct') startRef.current = t; else setOffset(t);
    setBuffering(true);
    setPlan(p);
  };

  // ---- load media
  const snapped = useRef(null), [snap, setSnap] = useState(0);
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
    // A copied picture can only start on a keyframe: start the cut there, not at the time asked for, or the sound and the
    // clock (which the subtitles follow) run ahead of the picture by the distance to it, up to ~10 s. The time shown
    // steps back to the keyframe.
    if (plan.mode === 'transcode' && plan.v === 'copy' && offset > 0 && snapped.current !== offset) {
      let gone = false;
      if (v.getAttribute('src')) { v.removeAttribute('src'); v.load(); } // the old stream stops meanwhile (the held frame stays)
      fetch(engineUrl('/api/keyframe?' + qs({ url: src.url, t: offset, h }))).then((r) => r.json()).catch(() => ({ t: offset })).then((k) => {
        if (gone) return;
        snapped.current = k.t;
        if (k.t === offset) setSnap((n) => n + 1); else setOffset(k.t);
      });
      return () => { gone = true; };
    }
    const direct = src.headers ? '/proxy?' + qs({ url: src.url, h }) : src.url;
    // Start position via media fragment: setting currentTime on loadedmetadata gets reset when autoplay is refused.
    v.src = engineUrl(plan.mode === 'direct'
      ? direct.split('#')[0] + (startRef.current ? `#t=${startRef.current}` : '')
      : '/transcode?' + qs({ url: src.url, t: offset, v: plan.v, a: plan.a, audio: plan.audio, h }));
    if (plan.mode === 'direct') startRef.current = 0;
    v.playbackRate = rate;
    v.play().catch(() => setPaused(true));
  }, [plan, offset, snap]);

  const onError = () => {
    const p = L.current.plan;
    if (!p) return;
    if (NATIVE) return onFail();
    if (p.mode === 'direct') return switchPlan({ mode: 'transcode', v: L.current.probe && videoOk(L.current.probe.video) ? 'copy' : 'enc', a: 'enc', audio: p.audio });
    if (p.v === 'copy') return switchPlan({ ...p, v: 'enc', a: 'enc' });
    onFail();
  };

  // ---- clock, progress saving, finish detection
  useEffect(() => {
    const iv = setInterval(() => {
      const t = absTime();
      setTime(t);
      if (videoRef.current?.readyState >= 2 && !videoRef.current.paused) pos.current = t;
    }, 250);
    return () => clearInterval(iv);
  }, []);

  const saveNow = () => {
    const { meta } = L.current;
    const v = videoRef.current;
    const d = L.current.probe?.duration || (v && isFinite(v.duration) ? v.duration : 0);
    if (!meta || !v || finished.current || !d || type === 'tv' || L.current.preview || debridClip(d)) return;
    const t = absTime();
    if (t < 5) return;
    if (t / d > 0.9) {
      finished.current = true;
      finishVideo(meta, videoId, L.current.next?.id);
    } else saveProgress(meta, videoId, t, d, stream);
  };
  // Browser Back removes the video ref before passive cleanup. Save while it is still attached.
  useLayoutEffect(() => {
    const iv = setInterval(() => { if (!videoRef.current?.paused) saveNow(); }, 10000);
    addEventListener('pagehide', saveNow);
    return () => {
      clearInterval(iv); removeEventListener('pagehide', saveNow); saveNow();
      // Removing the DOM node alone can leave the transcode downloading on a detached video.
      const v = videoRef.current;
      if (!NATIVE && v?.hasAttribute('src')) { v.removeAttribute('src'); v.load(); }
    };
  }, []);

  const playNext = () => {
    const { next } = L.current;
    if (!next || L.current.preview) return;
    saveNow();
    // Resolved before the credits (preNext): the next page starts on that source with no addon round.
    const pre = preNext.current?.for === next.id ? preNext.current.s : null;
    sessionStorage.nextAt = Date.now();
    location.replace(href(['player'], { type, id, video: next.id, bg: stream.behaviorHints?.bingeGroup, s: pre ? b64(pre) : undefined }));
  };

  // ---- torrent stats
  useEffect(() => {
    if (!src.torrent) return;
    const tick = () => getJson(`/api/torrent/${src.torrent}/stats?` + new URLSearchParams(src.tr.map((t) => ['tr', t])), 5000).then(setStats, () => {});
    tick();
    const iv = setInterval(tick, 2000);
    return () => clearInterval(iv);
  }, []);

  // ---- subtitles: addons (with OpenSubtitles hash), the stream's own, embedded text tracks. Not for the muted card:
  // asked once Watch makes it the player (addon answers are kept per title, lib/addons.js).
  // AnimeIL (1.4.8): its videos carry their Hebrew subtitles (burned in or a track of their own): no subtitle addon is
  // asked (Wyzie's quota), nothing translated, no "no Hebrew" error. Another source picked mid-play: the usual round.
  const ail = isAnimeIL(stream);
  useEffect(() => {
    if (!src.url || preview) return;
    let live = true;
    const own = (stream.subtitles || []).map((s, i) => ({ id: `stream:${i}`, lang: s.lang, url: s.url, origin: stream._addonName || 'Stream', order: -1 }));
    setTracks(own);
    userPicked.current = false; setAddonSubsDone(false);
    if (ail) { setAddonSubsDone(true); return; }
    (async () => {
      // Hashing reads both ends of the file. Share the player's check so a rejected
      // clip cannot supply the hash cached by subtitle addons for the whole title.
      if (isDebrid(stream) && (!await sources.preflight(stream) || !live)) return;
      const extra = { filename: stream.behaviorHints?.filename, videoSize: stream.behaviorHints?.videoSize };
      try {
        const hash = await getJson('/api/hash?' + qs({ url: src.url, h }), 8000);
        extra.videoHash = hash.hash;
        extra.videoSize ||= hash.size;
      } catch {}
      if (!live) return;
      await fetchAll(addons, 'subtitles', type, videoId, extra, ({ addon, res }) => {
        if (!live || !res?.subtitles) return;
        const order = addons.indexOf(addon);
        // A translate addon's files are machine-translated Hebrew (Hen's "Auto Subtitle Translate"), whatever code they carry.
        const tr = /translat/i.test(addon.manifest.name);
        setTracks((prev) => [...prev, ...res.subtitles.map((s, i) => ({ id: `${addon.manifest.id}:${s.id ?? i}:${i}`, lang: tr ? 'heb' : s.lang, url: s.url, origin: tr ? HOME_ADDON : addon.manifest.name, auto: tr, order: tr ? 900 : order }))]);
      });
      if (live) setAddonSubsDone(true);
    })();
    return () => { live = false; };
  }, [preview, ail]);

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

  // The profile's language as soon as any source has it; the fallback language only once every addon has answered.
  const userPicked = useRef(false);
  useEffect(() => {
    if (userPicked.current || probe === undefined || (NATIVE && !nativeTracks.ready)) return;
    const usable = (lang) => lang && allTracks.find((x) => sameLang(x.lang, lang) && !x.auto && !/forced/.test(x.label || ''));
    if (ail) { // (the video's Hebrew track if it has one, else nothing: the Hebrew is burned in)
      userPicked.current = true;
      const he = allTracks.find((x) => (x.embedded != null || x.native != null) && sameLang(x.lang, 'heb'));
      setSelSub(he?.id ?? null); if (he) setSubLang(langName(he.lang));
      return;
    }
    // No Hebrew made by people: machine-translated Hebrew, from the video's own English track first (same release, exact
    // timing), else the translate addon's, else the engine's from an addon's English file.
    const t = usable(settings.subtitlesLanguage) || (addonSubsDone && sameLang(settings.subtitlesLanguage, 'heb') && (machineHebrew() || allTracks.find((x) => x.auto) || machineHebrew(true)))
      || (addonSubsDone && usable(settings.subtitlesSecondary));
    if (!t && !addonSubsDone) return;
    userPicked.current = true;
    if (t) { setSelSub(t.id); setSubLang(langName(t.lang)); }
  }, [addonSubsDone, probe, nativeTracks.ready, allTracks]);

  /**
   * The engine's Hebrew translation (added to the list): of the video's own English text track (the engine says none when
   * it has none it can read: then file = true), or of the best English addon file; null when there is nothing to translate.
   */
  const machineHebrew = (file = false) => {
    // (the video's track is of one source: another source picked mid-play gets its own)
    const id = file ? 'auto-he-file' : `auto-he@${src.url}`, done = L.current.tracks.find((x) => x.id === id);
    if (done) return done.failed ? null : done;
    const en = L.current.tracks.find((x) => sameLang(x.lang, 'eng') && !x.auto && x.url), about = { id: videoId, title: L.current.meta?.name };
    if (!file && (!src.url || /\.m3u8(\?|$)/.test(src.url))) return null;
    if (file && !en) return null;
    // (where ffmpeg can read a file whose lines have no index: its English track, when no addon has an English file)
    const emb = !en && (L.current.probe?.subs || []).find((x) => x.text && !x.forced && sameLang(x.lang, 'eng'));
    const url = `${ENGINE}/api/subtitles/translate?` + qs(file ? { url: en.url, lang: en.lang, ...about } : { stream: src.url, h, ...(emb ? { index: emb.index } : {}), ...about });
    const t = { id, lang: 'heb', url, origin: AUTO_HE, auto: true, engine: true, fromVideo: !file, stream: src.url, order: file ? 902 : 901 };
    if (!file) { setTracks((prev) => [...prev.filter((x) => !x.fromVideo), t]); return t; }
    setTracks((prev) => [...prev, t]);
    return t;
  };
  const selTrack = allTracks.find((t) => t.id === selSub);
  // Another source while the Hebrew is translated from the video's own track: that source's track instead.
  useEffect(() => {
    if (!selTrack?.fromVideo || selTrack.stream === src.url) return;
    const t = machineHebrew() || machineHebrew(true) || L.current.tracks.find((x) => x.auto && !x.engine);
    setSelSub(t?.id ?? null);
  }, [src.url]);
  const origCues = useRef([]);
  // Failed previews must not fill every connection to the engine with long subtitle scans.
  // A full player still starts syncing during loading, even on an early Watch.
  const waitForPreview = preview && !sources.started;
  useEffect(() => {
    if (waitForPreview) return;
    setCues([]); setSync(null);
    if (NATIVE) videoRef.current?.selectText(selTrack?.native ?? null); // embedded tracks are decoded by the native player
    if (!selTrack || selTrack.native != null) return setSubState({});
    let live = true;
    setSubState({ loading: true });
    const url = selTrack.embedded != null
      ? '/api/subtitles/embedded?' + qs({ url: src.url, index: selTrack.embedded, h })
      : '/api/subtitles?' + qs({ url: selTrack.url, lang: selTrack.lang });
    // The engine's translation shows as it is made, from where the viewer is first (polled until done; a seek reorders).
    const made = selTrack.engine && (async () => {
      for (;;) {
        const r = await getJson(selTrack.url + '&' + qs({ partial: 1, from: Math.round(absTime() || start || 0) }), 60000);
        if (!live) return [];
        // The video's track can't be read (or failed with nothing shown): an addon's English file, else the translate addon.
        if (selTrack.fromVideo && (r.none || r.error && !r.cues?.length)) {
          setTracks((prev) => prev.map((x) => (x.id === selTrack.id ? { ...x, failed: true } : x)));
          const f = machineHebrew(true) || L.current.tracks.find((x) => x.auto && !x.engine);
          if (f) { setSelSub(f.id); return null; }
          throw new Error(r.none ? 'No Hebrew subtitles, and no English to translate' : r.error);
        }
        if (r.error) throw new Error(r.error);
        if (r.by) setTracks((prev) => prev.map((x) => (x.id === selTrack.id && x.origin !== r.by ? { ...x, origin: r.by } : x)));
        if (r.done) return r.cues;
        setCues(r.cues); if (r.cues.length) setSubState({});
        await sleep(r.cues.length ? 2000 : 700);
      }
    })();
    (made || getJson(url, 600000)).then((c) => {
      if (!live || !c) return;
      // The translate addon answers "translating…" (a line or two) until its file is ready: the engine translates instead.
      const fallback = selTrack.auto && !selTrack.engine && c.length < 20 && (machineHebrew() || machineHebrew(true));
      if (fallback) return setSelSub(fallback.id);
      // (the video's own track: same file, nothing to line up)
      origCues.current = c; setCues(c); setSubState({}); if (selTrack.embedded == null && !selTrack.fromVideo) syncSubs(c);
    }, (e) => live && setSubState({ error: e.message }));
    return () => { live = false; syncRun.current = null; };
  }, [selSub, waitForPreview]);
  // An addon file is often off by seconds, timed for another frame rate, or for another cut of the episode (a broadcast copy
  // cuts the ad breaks elsewhere, so the shift changes partway), while the video's own track is right: line it up with
  // that track (English first, never the same language or a forced one; picture subtitles count, only times are used).
  // It starts with the probe, during the loading screen, from where watching starts, and keeps reading the track ahead
  // of the playhead for as long as the video plays, so each stretch has its shift before it is watched. What has been
  // read is kept per video (refStore), so a resume, a re-watch or another subtitle file lines up at once.
  const syncRun = useRef(null);
  const syncSubs = async (orig) => {
    const run = (syncRun.current = {}), track = selTrack, id = selSub;
    window.kolnoaSync = null; // what was found, for the tests
    const alive = () => syncRun.current === run && L.current.selSub === id;
    for (let i = 0; i < 300 && L.current.probe === undefined; i++) await sleep(1000);
    if (!alive()) return;
    const ref = (L.current.probe?.subs || []).filter((x) => !x.forced && !sameLang(x.lang, track.lang))
      .sort((a, b) => sameLang(b.lang, 'eng') - sameLang(a.lang, 'eng') || b.text - a.text)[0];
    if (!ref) return setSync({ state: 'none', text: 'Not synced: the video has no subtitles of its own to compare with' });
    const key = refKey(stream, src, ref.index), store = refLoad(key);
    const bytesPerSec = (L.current.probe.bitrate || 8e6) / 8;
    const win = Math.round(Math.min(600, Math.max(90, 150e6 / bytesPerSec))); // a few hundred MB at most per read
    const ahead = Math.max(300, 2 * win); // read this far ahead of the playhead
    // A torrent is read from the engine's own copy (the player needs those pieces anyway); a big file over plain HTTP is
    // downloaded twice, so there every third window is read and the gaps only where the shift changes inside one.
    const step = src.torrent || bytesPerSec < 2.5e6 ? win : 3 * win;
    const end = L.current.probe.duration || Infinity;
    const playhead = () => { const t = absTime(); return t > 1 ? t : start || 0; };
    let last = null, applied = 0, failures = 0, dirty = store.starts.length >= 10;
    if (!dirty) setSync({ state: 'syncing', text: `Syncing to the video's ${langName(ref.lang) || 'own'} subtitles…` });
    while (alive()) {
      if (dirty) {
        dirty = false;
        let r;
        try { r = await fetch('/api/subtitles/align', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: track.url, lang: track.lang, ref: store.starts.map((x) => ({ start: x })) }) }).then((x) => x.json()); }
        catch (e) { console.warn('subtitle sync', e); }
        if (!alive()) return;
        if (r?.sync?.confident) {
          const sig = JSON.stringify([r.sync.scale, r.sync.segments.map((g) => [Math.round(g.from), Math.round(g.offset * 10)])]);
          if (sig !== last) {
            last = sig;
            window.kolnoaSync = { ...r.sync, spans: store.spans };
            setCues(r.sync.applied ? r.cues : orig);
            const segs = r.sync.segments, fmtO = (o) => `${o > 0 ? '+' : ''}${o.toFixed(1)} s`;
            const what = segs.length === 1 ? fmtO(segs[0].offset) : `${segs.length} parts, ${fmtO(segs[0].offset)} … ${fmtO(segs.at(-1).offset)}`;
            const fr = r.sync.scale !== 1 ? ', frame rate' : '';
            if (!r.sync.applied) setSync({ state: 'aligned', text: 'Already in sync with the video' });
            else {
              setSync({ state: 'synced', text: `Synced to the video (${what}${fr})` });
              // Said once, and again only when the shift changes ahead of the viewer (not for stretches already watched).
              const fresh = segs.length > applied ? segs.at(-1) : null, at = fresh && (r.sync.scale * fresh.from + fresh.offset);
              if (!applied) setToast({ text: `Subtitles synced to the video (${what}${fr})`, action: 'Undo', onAction: () => { syncRun.current = null; setCues(orig); setSync({ state: 'off', text: 'Sync undone' }); } });
              else if (fresh && at > playhead() - 30) setToast({ text: `Subtitles re-synced from ${fmtTime(at)} (${fmtO(fresh.offset)})` });
            }
            applied = r.sync.applied ? r.sync.segments.length : 0;
          }
        } else if (!last && store.starts.length >= 60) setSync({ state: 'unsure', text: 'Not synced: no sure match with the video\'s subtitles. Use Delay if needed' });
      }
      // The preview card (muted, while browsing) reads only where it plays; reading ahead starts with Watch.
      const job = nextRead(store.spans, playhead(), { win, ahead: L.current.preview ? 0 : ahead, step, end, boundaries: last ? JSON.parse(last)[1].slice(1).map(([f, o]) => f + o / 10) : [] });
      if (!job) { await sleep(2000); continue; }
      try {
        const got = await getJson('/api/subtitles/embedded?' + qs({ url: src.url, index: ref.index, h, start: job[0].toFixed(1), limit: Math.round(job[1] - job[0]), ...(ref.text ? {} : { times: 1 }) }), 240000);
        if (!alive()) return;
        refAdd(store, job, got); refSave(key, store);
        if (window.kolnoaSync) window.kolnoaSync.spans = store.spans;
        dirty = store.starts.length >= 10; failures = 0;
      } catch (e) {
        console.warn('subtitle sync', e);
        if (!alive()) return;
        if (++failures >= 3 && !last) return setSync({ state: 'unsure', text: `Not synced: couldn't read the video's subtitles (${e.message})` });
        await sleep(Math.min(60000, 5000 * failures));
      }
    }
  };

  useEffect(() => { if (preview) return; setNativeFullscreen(true); return () => setNativeFullscreen(false); }, [preview]);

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
    else { holdFrame(videoRef.current); setBuffering(true); setOffset(t); } // the reload keeps the last picture, with a ring over it
    setTime(t);
  };
  // Touch: double-tap the left / right third to skip back / forward.
  const touchSeek = (e) => {
    const w = wrapRef.current.clientWidth, x = e.clientX;
    if (x < w / 3) seek(absTime() - (settings.seekStep || 10)); else if (x > (2 * w) / 3) seek(absTime() + (settings.seekStep || 10)); else togglePlay();
  };
  const toggleFs = () => (document.fullscreenElement ? document.exitFullscreen() : wrapRef.current.requestFullscreen());
  const setVol = (v) => { v = Math.max(0, Math.min(1, v)); setVolume(v); setMuted(false); localStorage.setItem('kolnoa:volume', v); };
  useEffect(() => { if (videoRef.current) { videoRef.current.volume = volume; videoRef.current.muted = muted || preview; } }, [volume, muted, preview]);
  useEffect(() => { if (embed?.panel) { setMenu(embed.panel); setControls(true); } }, [embed?.panel]); // the card's media was clicked

  const keyRef = useRef();
  keyRef.current = (e) => {
    if (L.current.preview || e.defaultPrevented || (e.target.tagName === 'INPUT' && e.target.type !== 'range')) return; // D-pad focus moves win
    const step = settings.seekStep || 10;
    const k = e.key.toLowerCase();
    const handled = {
      ' ': togglePlay, k: togglePlay, mediaplaypause: togglePlay, mediarewind: () => seek(absTime() - 30), mediafastforward: () => seek(absTime() + 30),
      enter: () => { if (document.activeElement?.closest('.player-bottom, .side-panel')) return 'pass'; setControls(true); setTimeout(() => wrapRef.current?.querySelector('.player-bottom .buttons button')?.focus(), 50); }, arrowleft: () => seek(absTime() - step), arrowright: () => seek(absTime() + step),
      arrowup: () => setVol(volume + 0.1), arrowdown: () => setVol(volume - 0.1), f: toggleFs, m: () => setMuted(!muted),
      z: cycleFit, n: () => next && playNext(), g: () => setSubDelay((d) => d - 0.25), h: () => setSubDelay((d) => d + 0.25),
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

  const title = meta ? meta.name + (video ? ` · ${episodeLabel(video)} ${video.title || video.name || ''}` : '') : '';
  useEffect(() => {
    if (meta && 'mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: video ? `${episodeLabel(video)} ${video.title || video.name || ''}` : meta.name, artist: meta.name, artwork: meta.poster ? [{ src: meta.poster }] : [] });
      navigator.mediaSession.setActionHandler('nexttrack', next ? playNext : null);
    }
  }, [meta, video, next]);

  useEffect(() => { if (toast && !toast.sticky) { const t = setTimeout(() => setToast(null), toast.ms || 6000); return () => clearTimeout(t); } }, [toast]);

  const back = () => { saveNow(); history.length > 1 ? history.back() : go(['detail', type, id]); };
  useEffect(() => { if (src.yt) onStarted(); }, []);
  // The title's art until there's a picture; when the picture comes the art leaves through black (art -> black -> video).
  const heroOn = (!sources.started || (buffering && !frame)) && !sources.exhausted;
  const [heroOut, setHeroOut] = useState(false);
  const wasHero = useRef(heroOn);
  useLayoutEffect(() => {
    const was = wasHero.current;
    wasHero.current = heroOn;
    if (heroOn) return setHeroOut(false);
    if (!was) return;
    setHeroOut(true);
    const t = setTimeout(() => setHeroOut(false), 650);
    return () => clearTimeout(t);
  }, [heroOn]);

  if (src.yt) {
    return (
      <div className={'player' + (preview ? ' preview' : '')}>
        <iframe className="yt" title="YouTube" src={`https://www.youtube-nocookie.com/embed/${src.yt}?autoplay=1${preview ? '&mute=1&controls=0' : ''}`} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />
        <button className="icon-btn player-back floating" onClick={back} aria-label="Back"><Icon name="back" /></button>
      </div>
    );
  }

  const shown = scrub ?? time;
  // Skip intro / recap / credits (IntroDB, AniSkip, the file's chapters) and Up next with a countdown, like BobTV.
  const [marks, setMarks] = useState([]);
  const [skipUsed, setSkipUsed] = useState(null);
  const [upHidden, setUpHidden] = useState(false);
  const hasDur = duration > 0;
  useEffect(() => {
    if (!hasDur || !src.url || preview || type === 'tv') return;
    let live = true;
    getJson('/api/skips?' + qs({ id: videoId, anime: isAnime(meta, id) ? 1 : '', dur: Math.round(duration), url: src.url, h }), 30000).then((m) => live && setMarks(m), () => {});
    return () => { live = false; };
  }, [hasDur, src.url, preview]);
  const preNext = useRef(null);
  const skipNow = sources.started && marks.find((m) => m.kind !== 'credits' && time >= m.start && time < m.end - 2 && m !== skipUsed);
  // Auto skip intro (Settings > Playback): intro and recap marks skip by themselves, with Back for 5 s. Credits never
  // (the Up next card is for those).
  useEffect(() => {
    if (!skipNow || !settings.autoSkipIntro || preview) return;
    const m = skipNow;
    setSkipUsed(m); seek(Math.min(m.end, duration - 0.5));
    setToast({ text: m.kind === 'recap' ? 'Recap skipped' : 'Intro skipped', action: 'Back', ms: 5000, onAction: () => seek(m.start) });
  }, [skipNow]);
  // The next episode's Hebrew is translated while this one plays (no Hebrew addon file for it: the engine's).
  useEffect(() => {
    if (!next || preview || !sources.started || !sameLang(settings.subtitlesLanguage, 'heb') || ail || !addonSubsDone || selTrack?.fromVideo) return;
    fetch('/api/subtitles/translate/warm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, id: next.id, title: meta?.name }) }).catch(() => {});
  }, [next?.id, preview, sources.started, ail, addonSubsDone, selTrack?.fromVideo]);
  const credits = marks.find((m) => m.kind === 'credits' && m.start > 60 && m.start < duration)?.start;
  const upFrom = credits ?? duration - 20;
  // Auto skip credits (Settings > Playback): "Next episode in 5 s" at the credits; a click cancels it.
  const autoCredits = !!settings.autoSkipCredits, nextOn = autoCredits || settings.autoplayNext;
  const upNext = !!next && !preview && nextOn && duration > 120 && time >= upFrom && time < duration && !upHidden;
  // Preload: 10 s before the credits (or the end), the next episode's best source (same ranking) is found and checked,
  // so the countdown's end opens it at once. ponytail: source only, no second <video> buffering; add one if the start lags.
  const wantPre = !!next && !preview && type !== 'tv' && nextOn && duration > 120 && time >= upFrom - 10 && time < duration && !upHidden;
  useEffect(() => {
    if (!wantPre) return;
    let live = true;
    const got = [], nid = next.id, t0 = Date.now();
    const all = fetchAll(addons, 'stream', type, nid, null, ({ addon, res }) => {
      const o = addons.indexOf(addon);
      got.push(...(res?.streams || []).filter(playable).map((x, i) => ({ ...x, _addon: addon.transportUrl, _addonName: addon.manifest.name, _o: o, _i: i })));
    });
    Promise.race([all, sleep(8000)]).then(async () => {
      const ranked = rankStreams(got.sort((a, b) => a._o - b._o || a._i - b._i), { bg: stream.behaviorHints?.bingeGroup, maxRes: settings.maxQuality || 0 });
      for (const s of ranked.filter((x) => !x.ytId).slice(0, 4)) {
        if (!live) return;
        // (a torrent is not checked: that would start it beside what plays)
        if (s.infoHash || await warmCheck(s)) {
          if (live) preNext.current = { for: nid, s }; console.log(`[player] next episode resolved in ${Date.now() - t0} ms`);
          // Its Hebrew from its own English track, read and translated before it starts (not a torrent: nothing started beside what plays).
          if (live && s.url && !isAnimeIL(s) && sameLang(settings.subtitlesLanguage, 'heb')) fetch('/api/subtitles/translate/warm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, id: nid, title: meta?.name, stream: s.url, h: s.behaviorHints?.proxyHeaders?.request }) }).catch(() => {});
          return;
        }
      }
    });
    return () => { live = false; preNext.current = null; };
  }, [wantPre]);
  // The 15 s count from where the card appeared (a seek deep into the credits still gets the whole count).
  const upStart = useRef(null);
  if (!upNext) upStart.current = null; else upStart.current ??= time;
  const upAt = Math.min(duration, (upStart.current ?? upFrom) + (autoCredits ? 5 : 15));
  // On from the credits: this episode counts as watched (saveNow alone would keep it in progress before 90 %).
  const nextFromCredits = () => { if (!finished.current && L.current.meta) { finished.current = true; finishVideo(L.current.meta, videoId, next?.id); } playNext(); };
  useEffect(() => { if (upNext && time >= upAt) nextFromCredits(); }, [upNext && time >= upAt]);
  const nearEnd = next && duration && duration - time < 45 && !upNext;
  const langs = [...new Set(allTracks.map((t) => langName(t.lang)))].sort((a, b) => {
    const rank = (l) => (sameLang(l, settings.subtitlesLanguage) || l === langName(settings.subtitlesLanguage) ? 0 : l === langName(settings.subtitlesSecondary) ? 1 : 2);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  const curLang = subLang || langs[0];

  return (
    <div
      ref={wrapRef}
      className={'player' + (preview ? ' preview' : controls || paused ? ' show-controls' : '')}
      data-frame={frame ? 'yes' : 'no'}
      onMouseMove={bump}
      onTouchStart={bump}
    >
      <Video
        ref={videoRef}
        playsInline
        style={{ objectFit: fit, filter: upscaled ? `url(#kn-sharpen-${upscaled})` : undefined }}
        onResize={(e) => setVh(e.currentTarget.videoHeight)}
        onClick={() => (menu ? setMenu(null) : togglePlay())}
        onDoubleClick={(e) => (document.documentElement.classList.contains('kn-touch') ? touchSeek(e) : toggleFs())}
        onPlay={() => { setPaused(false); bump(); }}
        onPause={() => { setPaused(true); saveNow(); setControls(true); }}
        onWaiting={() => setBuffering(true)}
        onLoadStart={(e) => setFrame(!!e.currentTarget.getAttribute('poster'))}
        onLoadedMetadata={(e) => {
          const p = L.current.plan;
          if (p?.mode !== 'direct') return;
          if (debridClip(e.currentTarget.duration)) { e.currentTarget.pause(); onFail(); return; }
          if (p.audio != null) pickAudio(p.audio);
        }}
        onPlaying={(e) => { setBuffering(false); setFrame(true); onStarted(); if (sessionStorage.nextAt) { console.log(`[player] next episode playing ${Date.now() - sessionStorage.nextAt} ms after the countdown`); delete sessionStorage.nextAt; } e.currentTarget.removeAttribute?.('poster'); }}
        onCanPlay={() => setBuffering(false)}
        onError={onError}
        onEnded={() => { saveNow(); if (L.current.next && settings.autoplayNext) playNext(); }}
      />

      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <filter id="kn-sharpen-soft"><feConvolveMatrix order="3" preserveAlpha="true" kernelMatrix="0 -0.25 0 -0.25 2 -0.25 0 -0.25 0" /></filter>
        <filter id="kn-sharpen-strong"><feConvolveMatrix order="3" preserveAlpha="true" kernelMatrix="0 -0.5 0 -0.5 3 -0.5 0 -0.5 0" /></filter>
      </svg>
      <SubtitleOverlay cues={selTrack?.native != null ? nativeCue.map((text) => ({ start: -1, end: Infinity, text })) : cues} getTime={absTime} delay={subDelay} settings={settings} size={subSize} raised={controls || paused} />

      {/* Until there's a picture (first start, a resume, a new stream after a seek): the title's own art, a calm progress
          line and what is happening, not a black screen with a spinner. A stall with a picture keeps it, dimmed. */}
      {heroOn || heroOut ? (
        <div className={'loading-hero' + (heroOn ? '' : ' out')}>
          {meta?.background && <div className="lh-bg" style={{ backgroundImage: `url("${meta.background}")` }} />}
          <div className="lh-info">
            <TitleLogo src={meta?.logo} name={meta?.name || ' '} className="lh-logo" tag="h2" />
            {video && <p>{episodeLabel(video)} · {video.title || video.name}</p>}
            <div className="lh-bar"><i /></div>
            <small>{stats?.peers ? `${stats.peers} peers · ${fmtBytes(stats.downloadSpeed)}/s` : !sources.started ? (plan === null ? 'Finding the fastest source…' : 'Starting…') : time > 5 ? `Resuming at ${fmtTime(time)}…` : 'Loading…'}</small>
          </div>
        </div>
      ) : (buffering || plan === null) && !sources.exhausted && (
        <div className="player-center stall">
          <div className="ring" />
          {stats && <div className="torrent-stats">{stats.peers} peers · {fmtBytes(stats.downloadSpeed)}/s · {fmtBytes(stats.downloaded)}</div>}
        </div>
      )}
      {sources.exhausted && (
        <div className="player-center error-box">
          <h3>No source would play</h3><p>Every source was tried. Pick one by hand, or try again.</p>
          <div className="actions"><button className="btn primary" onClick={() => sources.pick(0)}>Try again</button><button className="btn" onClick={() => { setControls(true); setMenu('source'); }}>Sources</button></div>
        </div>
      )}
      {!sources.started && !sources.exhausted && (
        <div className="source-status">
          Source {sources.idx + 1} of {sources.list.length} · {streamLabel(stream).name}
          {sources.more && <small>{sources.left > 0 ? `Trying the next one in ${sources.left}s` : 'Switching…'}</small>}
        </div>
      )}

      <div className="player-top">
        <button className="icon-btn" onClick={back} aria-label="Back"><Icon name="back" /></button>
        <div className="player-title">
          <b>{meta?.name || ''}</b>
          {video && <small>{episodeLabel(video)} · {video.title || video.name}</small>}
        </div>
      </div>

      {skipNow && !preview && (
        <button className="btn primary skip-btn" onClick={() => { setSkipUsed(skipNow); seek(Math.min(skipNow.end, duration - 0.5)); }}>
          <Icon name="next" size={16} />{skipNow.kind === 'recap' ? 'Skip recap' : 'Skip intro'}
        </button>
      )}
      {autoCredits && next && !preview && sources.started && time >= upFrom && time < duration && (
        <button className={`credits-next${upNext ? '' : ' gone'}`} onClick={() => setUpHidden(true)}>
          <b>Next episode in {Math.max(0, Math.ceil(upAt - time))} s</b>
          <div className="wide-bar"><i style={{ width: `${Math.min(100, ((time - (upStart.current ?? upFrom)) / Math.max(1, upAt - (upStart.current ?? upFrom))) * 100)}%` }} /></div>
          <small>Click to keep watching</small>
        </button>
      )}
      {upNext && !skipNow && !autoCredits && (
        <div className="next-card up-next">
          <Still v={next} meta={meta} />
          <div>
            <small>Up next · {episodeLabel(next)}</small>
            <b>{next.title || next.name}</b>
            <small>Playing in {Math.max(0, Math.ceil(upAt - time))} s</small>
            <div className="wide-bar"><i style={{ width: `${Math.min(100, ((time - upStart.current) / Math.max(1, upAt - upStart.current)) * 100)}%` }} /></div>
            <div className="actions"><button className="btn primary" onClick={nextFromCredits}><Icon name="next" size={16} />Play now</button><button className="btn" onClick={() => setUpHidden(true)}>Hide</button></div>
          </div>
        </div>
      )}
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
          {toast.action && <button className="link-btn" onClick={() => { (toast.onAction || (() => seek(0)))(); setToast(null); }}>{toast.action}</button>}
        </div>
      )}

      {(menu === 'episodes' || menu === 'about') && <SidePanel kind={videos.length > 1 ? menu : 'about'} meta={meta} videos={videos} videoId={videoId}
        onClose={() => setMenu(null)} onPick={(v) => { saveNow(); location.replace(href(['player'], { type, id, video: v.id })); }} />}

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
          <button className="icon-btn" onClick={() => seek(absTime() - (settings.seekStep || 10))} aria-label={`Back ${settings.seekStep || 10} seconds`}><Icon name="back10" /></button>
          <button className="icon-btn" onClick={() => seek(absTime() + (settings.seekStep || 10))} aria-label={`Forward ${settings.seekStep || 10} seconds`}><Icon name="fwd10" /></button>
          {next && <button className="icon-btn" onClick={playNext} aria-label="Next episode"><Icon name="next" /></button>}
          {videos.length > 1 && <button className={'icon-btn' + (menu === 'episodes' ? ' on' : '')} onClick={() => setMenu(menu === 'episodes' ? null : 'episodes')} aria-label="Episodes"><Icon name="list" /></button>}
          <div className="volume">
            <button className="icon-btn" onClick={() => setMuted(!muted)} aria-label={muted ? 'Unmute' : 'Mute'}><Icon name={muted || volume === 0 ? 'mute' : 'volume'} /></button>
            <input type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(e) => setVol(+e.target.value)} aria-label="Volume" style={{ '--p': `${(muted ? 0 : volume) * 100}%` }} />
          </div>
          <div className="spacer" />
          {subState.loading && <span className="muted small">{selTrack?.embedded != null ? 'Extracting subtitles…' : 'Loading subtitles…'}</span>}
          {subState.error && <span className="error small">Subtitles: {subState.error}</span>}
          {sync?.state === 'syncing' && <span className="muted small sync-pill"><i className="spin" />Syncing subtitles…</span>}
          <div className="fit-group" role="group" aria-label="Picture">
            {FITS.map(([k, label, tip]) => (
              <button key={k} className={fit === k ? 'on' : ''} onClick={() => setFit(k)} title={`${tip} (Z)`} aria-pressed={fit === k}><Icon name={k} size={20} /><span>{label}</span></button>
            ))}
          </div>
          <button className={'source-btn' + (menu === 'source' ? ' on' : '')} onClick={() => setMenu(menu === 'source' ? null : 'source')} aria-label="Source">
            Source <small>{sources.idx + 1}/{sources.list.length}</small>
          </button>
          <button className={'icon-btn' + (menu === 'subs' ? ' on' : '')} onClick={() => setMenu(menu === 'subs' ? null : 'subs')} aria-label="Subtitles"><Icon name="subtitles" /></button>
          {(NATIVE ? nativeTracks.audio.length : probe?.audio.length) > 1 && <button className={'icon-btn' + (menu === 'audio' ? ' on' : '')} onClick={() => setMenu(menu === 'audio' ? null : 'audio')} aria-label="Audio track"><Icon name="audio" /></button>}
          <button className={'icon-btn' + (menu === 'speed' ? ' on' : '')} onClick={() => setMenu(menu === 'speed' ? null : 'speed')} aria-label="Speed and picture"><Icon name="speed" />{rate !== 1 && <i className="badge-num">{rate}×</i>}</button>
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
              {ail && <p className="muted small">Hebrew subtitles are in the video (AnimeIL)</p>}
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
            {selTrack && selTrack.embedded == null && selTrack.native == null && !selTrack.fromVideo && (
              <div className={'sync-note ' + (sync?.state || '')}>
                <span>{sync?.text || 'Lined up with the video automatically when it has subtitles of its own'}</span>
                {['unsure', 'off'].includes(sync?.state) && (
                  <button className="link-btn" onClick={() => { setCues(origCues.current); syncSubs(origCues.current); }}>Sync again</button>
                )}
              </div>
            )}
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
              <button key={a.index} className={'item' + ((plan?.audio ?? probe.audio[0].index) === a.index ? ' on' : '')} onClick={() => {
                setMenu(null);
                if (plan?.mode === 'direct' && audioOk(a) && pickAudio(a.index)) { plan.audio = a.index; setAudioNow(a.index); } else switchPlan(choosePlan(probe, a.index));
              }}>
                {langName(a.lang)} {a.title && `· ${a.title}`} <small>{a.codec} {a.channels}ch</small>
              </button>
            ))}
          </div>
        )}
        {menu === 'speed' && (
          <div className="menu list-menu">
            <h4>Speed</h4>
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => <button key={r} className={'item' + (rate === r ? ' on' : '')} onClick={() => { setRate(r); videoRef.current.playbackRate = r; setMenu(null); }}>{r}×</button>)}
            <h4>Picture <small className="muted">Z</small></h4>
            {FITS.map(([k, label, tip]) => <button key={k} className={'item' + (fit === k ? ' on' : '')} title={tip} onClick={() => { setFit(k); setMenu(null); }}><span className="fit-item"><Icon name={k} size={18} />{label}</span></button>)}
          </div>
        )}
        {menu === 'source' && (
          <div className="menu list-menu source-menu">
            <h4>Source</h4>
            {sources.list.map((x, i) => {
              const l = streamLabel(x);
              return (
                <button key={i} className={'item' + (i === sources.idx ? ' on' : '')} onClick={() => { setMenu(null); if (i !== sources.idx) sources.pick(i); }}>
                  <b>{l.name}{sources.check(x)?.ok === true && <i className="up" title="Answers" />}{sources.check(x)?.ok === false && <i className="down" title="Didn't answer" />}</b><small>{l.detail}</small>
                </button>
              );
            })}
          </div>
        )}
        {menu === 'info' && <InfoMenu stream={stream} plan={plan} probe={probe} stats={stats} src={src} title={title} upscaled={upscaled && `${vh}p → ${up === '4k' ? '4K' : '1080p'} (sharpened)`} />}
      </div>
    </div>
  );
}

// Netflix-style panel at the side of the video: the season's episodes (the one playing marked), or for a movie its story.
function SidePanel({ kind, meta, videos, videoId, onClose, onPick }) {
  const cur = videos.find((v) => v.id === videoId);
  const seasons = [...new Set(videos.map((v) => v.season ?? 0))].sort((a, b) => (a === 0) - (b === 0) || a - b);
  const [picked, setSeason] = useState(null);
  const season = picked ?? cur?.season ?? seasons.find((x) => x !== 0) ?? seasons[0]; // the details may still be loading on first render
  const watched = new Set(getState().library[meta?.id]?.state.watched || []);
  const ref = useRef();
  useEffect(() => { setTimeout(() => (ref.current?.querySelector('.ep.on') || ref.current?.querySelector('button'))?.focus({ preventScroll: false }), 80); }, [season]);
  if (!meta) return null;
  return (
    <aside ref={ref} className="menu side-panel" onClick={(e) => e.stopPropagation()}>
      <div className="sp-head">
        <h3>{kind === 'episodes' ? meta.name : 'About'}</h3>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
      </div>
      {kind === 'episodes' ? <>
        {seasons.length > 1 && (
          <div className="sp-seasons">{seasons.map((x) => <button key={x} className={'chip' + (x === season ? ' on' : '')} onClick={() => setSeason(x)}>{x === 0 ? 'Specials' : `Season ${x}`}</button>)}</div>
        )}
        <div className="sp-list">
          {videos.filter((v) => (v.season ?? 0) === season).map((v) => (
            <button key={v.id} className={'ep' + (v.id === videoId ? ' on' : '')} onClick={() => (v.id === videoId ? onClose() : onPick(v))}>
              <span className="ep-thumb"><Still v={v} meta={meta} />{v.id === videoId && <em>Playing</em>}</span>
              <span className="ep-text">
                <b>{v.episode ?? v.number}. {v.title || v.name}{watched.has(v.id) && <Icon name="check" size={14} />}</b>
                {(v.overview || v.description) && <small>{v.overview || v.description}</small>}
              </span>
            </button>
          ))}
        </div>
      </> : (
        <div className="sp-about">
          <TitleLogo src={meta.logo} name={meta.name} className="lh-logo" tag="h2" />
          <div className="meta-line">{meta.imdbRating && <span className="rating"><Icon name="star" size={14} />{meta.imdbRating}</span>}{[meta.releaseInfo, meta.runtime].filter(Boolean).map((x) => <span key={x}>{x}</span>)}</div>
          {meta.description && <p>{meta.description}</p>}
          {listOf(meta, 'cast', 'Cast').length > 0 && <p className="muted"><b>Starring</b> {listOf(meta, 'cast', 'Cast').slice(0, 6).join(', ')}</p>}
          {listOf(meta, 'genres', 'Genres').length > 0 && <div className="chips">{listOf(meta, 'genres', 'Genres').map((g) => <span key={g} className="chip">{g}</span>)}</div>}
          <button className="btn primary" onClick={onClose}><Icon name="play" size={16} />Back to the movie</button>
        </div>
      )}
    </aside>
  );
}

function InfoMenu({ stream, plan, probe, stats, src, title, upscaled }) {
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
        <dt>Mode</dt><dd>{!plan ? '…' : plan.mode === 'direct' ? 'Direct play' : `Transcoding: video ${plan.v === 'copy' ? 'copied' : 'encoded (H.264)'}, audio ${plan.a === 'copy' ? 'copied' : 'encoded (AAC)'}`}</dd>
        {probe?.video && <><dt>Video</dt><dd>{probe.video.codec} {probe.video.width}×{probe.video.height}{probe.video.hdr ? ' HDR' : ''}</dd></>}
        {upscaled && <><dt>Upscaling</dt><dd>{upscaled}</dd></>}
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

// Paint the current frame as the poster: a reloading <video> shows it instead of black.
function holdFrame(v) {
  if (!v?.videoWidth) return;
  try {
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    v.poster = c.toDataURL('image/jpeg', 0.85);
  } catch {} // cross-origin frame: nothing to hold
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
