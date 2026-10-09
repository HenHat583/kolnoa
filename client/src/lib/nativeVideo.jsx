// <Video>: an HTMLVideoElement on the web; on Android a Media3 (ExoPlayer) surface drawn *behind* the transparent
// WebView, driven through the KolnoaPlayer Capacitor plugin. NativeVideo mimics the parts of the HTMLVideoElement
// API the players use, so Player / LivePlayer work unchanged on both.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { registerPlugin } from '@capacitor/core';
import { NATIVE } from './engine.js';

export const KolnoaPlayer = registerPlugin('KolnoaPlayer');
const Plugin = () => (NATIVE ? KolnoaPlayer : null);

const EVENTS = ['play', 'pause', 'playing', 'waiting', 'canplay', 'loadedmetadata', 'timeupdate', 'ended', 'error', 'seeking', 'seeked'];

export class NativeVideo extends EventTarget {
  constructor() {
    super();
    this._t = 0; this._d = NaN; this._s = [0, 0]; this._live = false; this._paused = true; this._ready = 0;
    this._vol = 1; this._muted = false; this._rate = 1; this._w = 0;
    this.headers = null;
    this.audioTracks = []; this.textTracksList = []; this.cueText = [];
    this.error = null;
    this._sub = Plugin()?.addListener('event', (e) => this._on(e));
  }
  _emit(type) { this.dispatchEvent(new Event(type)); }
  _on(e) {
    switch (e.type) {
      case 'time':
        this._t = e.position; this._tAt = performance.now(); this._d = e.duration; this._s = [e.seekStart ?? 0, e.seekEnd ?? e.duration]; this._live = !!e.live;
        this._emit('timeupdate');
        break;
      case 'state':
        if (e.buffering) { this._ready = 2; this._emit('waiting'); }
        else if (e.ready) { const first = this._ready < 4; this._ready = 4; if (first) { this._emit('loadedmetadata'); this._emit('canplay'); } }
        if (e.playing !== undefined && e.playing !== !this._paused) { this._paused = !e.playing; this._emit(e.playing ? 'play' : 'pause'); }
        if (e.playing && e.ready && !e.buffering) this._emit('playing');
        if (e.ended) { this._paused = true; this._emit('ended'); }
        break;
      case 'tracks': this.audioTracks = e.audio || []; this.textTracksList = e.text || []; this._emit('tracks'); break;
      case 'cues': this.cueText = e.text || []; this._emit('cues'); break;
      case 'size': this._w = e.width; break;
      case 'error': this.error = { message: e.message }; this._emit('error'); break;
    }
  }
  set src(url) {
    const [u, frag] = String(url).split('#');
    const start = +(frag?.match(/t=([\d.]+)/)?.[1] || 0);
    this._ready = 0; this._t = start; this.error = null;
    Plugin()?.load({ url: u, headers: this.headers || {}, start });
  }
  // Position events arrive every 250 ms; interpolate between them so subtitles stay in sync.
  get currentTime() {
    if (this._paused || this._ready < 4 || !this._tAt) return this._t;
    return this._t + Math.min(0.5, ((performance.now() - this._tAt) / 1000) * this._rate);
  }
  set currentTime(t) { this._t = t; this._tAt = 0; this._emit('seeking'); Plugin()?.seek({ time: t }); }
  get duration() { return this._live ? this._s[1] : this._d; }
  get seekable() { const [s, e] = this._s; return { length: e > s ? 1 : 0, start: () => s, end: () => e }; }
  get paused() { return this._paused; }
  get readyState() { return this._ready; }
  get videoWidth() { return this._w; }
  get volume() { return this._vol; }
  set volume(v) { this._vol = v; Plugin()?.setVolume({ volume: this._muted ? 0 : v }); }
  get muted() { return this._muted; }
  set muted(m) { this._muted = m; Plugin()?.setVolume({ volume: m ? 0 : this._vol }); }
  get playbackRate() { return this._rate; }
  set playbackRate(r) { this._rate = r; Plugin()?.setRate({ rate: r }); }
  get textTracks() { return []; } // web-only API; native text tracks live in textTracksList
  play() { this._paused = false; Plugin()?.play(); return Promise.resolve(); }
  pause() { this._paused = true; Plugin()?.pause(); this._emit('pause'); }
  selectAudio(id) { return Plugin()?.selectTrack({ type: 'audio', id }); }
  selectText(id) { return Plugin()?.selectTrack({ type: 'text', id }); }
  requestPictureInPicture() { return Promise.reject(new Error('not supported')); }
  setRect(r) { Plugin()?.setRect(r); }
  destroy() { this._sub?.then?.((h) => h.remove()); Plugin()?.stop(); }
}

const HANDLERS = { play: 'onPlay', pause: 'onPause', playing: 'onPlaying', waiting: 'onWaiting', canplay: 'onCanPlay', loadedmetadata: 'onLoadedMetadata', timeupdate: 'onTimeUpdate', ended: 'onEnded', error: 'onError' };

export const Video = forwardRef(function Video(props, ref) {
  if (!NATIVE) return <video ref={ref} {...props} />;
  return <NativeSurface {...props} fwd={ref} />;
});

function NativeSurface({ fwd, onClick, onDoubleClick, className, ...props }) {
  const [nv] = useState(() => new NativeVideo());
  const box = useRef();
  const latest = useRef(props);
  latest.current = props;
  useImperativeHandle(fwd, () => nv, [nv]);
  useEffect(() => {
    const offs = EVENTS.map((type) => {
      const fn = (e) => latest.current[HANDLERS[type]]?.(e);
      nv.addEventListener(type, fn);
      return () => nv.removeEventListener(type, fn);
    });
    document.documentElement.classList.add('native-video-on');
    return () => { offs.forEach((f) => f()); nv.destroy(); document.documentElement.classList.remove('native-video-on'); };
  }, [nv]);
  // Keep the native surface aligned with this placeholder (the WebView is transparent over it).
  useEffect(() => {
    const el = box.current;
    const send = () => { const r = el.getBoundingClientRect(); nv.setRect({ x: r.left, y: r.top, width: r.width, height: r.height }); };
    send();
    const ro = new ResizeObserver(send);
    ro.observe(el);
    addEventListener('scroll', send, true);
    addEventListener('resize', send);
    return () => { ro.disconnect(); removeEventListener('scroll', send, true); removeEventListener('resize', send); };
  }, [nv]);
  return <div ref={box} className={'native-video ' + (className || '')} onClick={onClick} onDoubleClick={onDoubleClick} />;
}
