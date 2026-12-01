// Android shell integration: TV vs touch mode, the hardware back button, full-screen playback and
// keeping the app alive in the background while recordings are pending. No-ops in the browser / desktop app.
import { App } from '@capacitor/app';
import { NATIVE } from './engine.js';
import { enableSpatialNav } from './spatial.js';
import { KolnoaPlayer } from './nativeVideo.jsx';

const P = () => ({ App, KolnoaPlayer });
export let IS_TV = false;

export async function initPlatform() {
  // Desktop app: the page draws the title bar and Windows overlays its window buttons (see desktop/main.js).
  const wco = navigator.windowControlsOverlay;
  if (wco?.visible) document.documentElement.classList.add('kn-wco');
  wco?.addEventListener?.('geometrychange', (e) => document.documentElement.classList.toggle('kn-wco', e.visible));
  if (!NATIVE) {
    // Remote / keyboard-only mode in the browser or desktop app: open once with ?tv (remembered).
    try {
      if (new URLSearchParams(location.search).has('tv')) localStorage.setItem('kolnoa:tv', '1');
      if (localStorage.getItem('kolnoa:tv') === '1') { IS_TV = true; enableSpatialNav(); }
    } catch {}
    return;
  }
  document.documentElement.classList.add('kn-native');
  try {
    const info = await P().KolnoaPlayer.getInfo();
    IS_TV = !!info.tv;
    if (IS_TV) enableSpatialNav();
    else document.documentElement.classList.add('kn-touch');
  } catch {}

  // Back: let players / menus handle it as Escape first; otherwise go back, and leave the app from the home page.
  P().App?.addListener('backButton', () => {
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    (document.activeElement || document.body).dispatchEvent(ev);
    if (ev.defaultPrevented) return;
    const open = document.querySelector('.modal, .popover');
    if (open) return open.click?.();
    if (location.hash && location.hash !== '#/' && location.hash !== '#') history.back();
    else App.minimizeApp().catch(() => App.exitApp());
  });

  // Recordings need the engine running: hold a foreground service while any are scheduled / in progress.
  let on = false;
  const check = async () => {
    try {
      const list = await (await fetch('/api/recordings')).json();
      const active = list.filter((r) => ['scheduled', 'recording'].includes(r.status));
      const want = active.length > 0;
      if (want !== on) {
        on = want;
        const rec = active.find((r) => r.status === 'recording');
        await P().KolnoaPlayer.keepAlive({ on, text: rec ? `Recording ${rec.title}` : `${active.length} recording(s) scheduled` }).catch(() => { on = !on; }); // retry next tick
      }
    } catch {}
  };
  setInterval(check, 30000);
  setTimeout(check, 5000);
}

// Full-screen players: hide system bars and rotate to landscape on phones.
export const setNativeFullscreen = (on) => { if (NATIVE) KolnoaPlayer.setFullscreen({ on }).catch(() => {}); };

// The engine starts with the app; wait for it before loading state.
export async function waitForEngine(load, tries = 80) {
  for (let i = 0; ; i++) {
    try { return await load(); } catch (e) { if (!NATIVE || i >= tries) throw e; }
    await new Promise((r) => setTimeout(r, 400));
  }
}
