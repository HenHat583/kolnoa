// Where the Kolnoa engine (the Node server) lives. In the browser / desktop app it serves this page, so it's our
// own origin. In the Android app the UI is bundled in the APK and the engine runs on-device at 127.0.0.1.
// androidBridge is injected into the WebView before any script runs; Capacitor.isNativePlatform may not exist yet.
export const NATIVE = !!(window.androidBridge || window.Capacitor?.isNativePlatform?.());
export const ENGINE = NATIVE ? 'http://127.0.0.1:8787' : location.origin;

const ENGINE_PATH = /^\/(api|iptv|live|dvr|recordings|torrent|transcode|proxy)\b/;
export const engineUrl = (u) => (typeof u === 'string' && ENGINE_PATH.test(u) ? ENGINE + u : u);

if (ENGINE !== location.origin) {
  const f = window.fetch.bind(window);
  window.fetch = (input, init) => f(engineUrl(input), init);
  const beacon = navigator.sendBeacon?.bind(navigator);
  if (beacon) navigator.sendBeacon = (u, d) => beacon(engineUrl(u), d);
}
