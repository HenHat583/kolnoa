# Kolnoa

A Stremio-style media center with IPTV, recording and live-TV time-shift. It speaks the Stremio addon protocol, so any Stremio addon works.

It ships as three apps that share one codebase:

| App | Where | How it plays video |
|---|---|---|
| **Windows** (`release/Kolnoa-Setup-*.exe`, or the portable exe) | PC | Embedded engine + Chromium; ffmpeg remuxes or transcodes what the browser can't decode (NVENC when available) |
| **Android TV** (`release/Kolnoa-TV-*.apk`) | TV boxes, Google TV | Native Kotlin / Jetpack Compose app, on-device engine, Media3 (ExoPlayer); remote-first UI |
| **Android phone/tablet** (`release/Kolnoa-Mobile-*.apk`) | Touch devices | Same native app, touch-first layout (bottom bar, double-tap to skip) |

Each app keeps its own data: profiles, playlists and recordings live on the device. Signing in to the same Stremio account keeps addons in sync between them.

## Build

```
npm install
npm run dist:win          # Windows installer + portable exe → release/
npm run android           # Android TV + phone APKs (native app) → android-native/app/build/outputs/apk/*/release/
npm test                  # parser, EPG, catch-up and channel-order tests
```

Development:

```
npm run dev               # engine + Vite HMR on http://localhost:8787
npm run app               # Electron window on the current build
```

Android builds need JDK 21, the Android SDK (platform 36, build-tools 36, NDK 28.2, CMake 3.22) and `android/local.properties` with `sdk.dir`; `tools/setup-android-sdk.ps1` installs the SDK. Release APKs are signed with `android/keystore/kolnoa.jks`. Keep that key: updates only install over a build signed with the same key. `./gradlew -PwithX86 …` adds x86_64 for emulator test builds.

## Features

- **Profiles** (Netflix-style): "Who's watching?", avatar + colour, optional PIN, kids mode (hides adult channel groups and adult addons). Each profile has its own library, progress, settings, channel order and favourites, and can switch individual addons off.
- **Stremio account sync**: Settings → *Sign in with Stremio* opens stremio.com to approve the device (on a TV, scan the QR code with a phone); no password is typed into Kolnoa. The account's addons, with their configurations, sync both ways. You can also import the Stremio library into a profile.
- **IPTV**: Xtream Codes accounts, M3U links, or uploaded M3U files.
  - Live TV page: groups, channel list with now-playing, preview player, schedule.
  - Full-screen watching: channel up/down, number keys to jump, info banner.
  - TV guide grid (XMLTV, only the playlist's channels are kept in memory).
  - Catch-up: Xtream archive, plus M3U `catchup` types (`shift`, `append`, `default`, `flussonic`, `xc`).
  - Simultaneous-connection limits are respected (zapping closes the previous stream first).
  - IPTV movies and series appear in Board, Discover and Search through a built-in addon.
  - Live subtitles: text/teletext tracks and CEA-608 captions, drawn with the profile's subtitle style; bitmap subtitles are burned in on the PC.
  - Channel customization per profile: reorder (drag or arrows), hide, favourites, custom numbers, A–Z, reset; manual guide matching (🗓).
- **Pause / rewind live TV**: the seek bar spans the current programme from the TV guide. Inside the local 90-minute buffer it seeks directly (desktop: ffmpeg HLS session; Android: the engine mirrors HLS channels into a local buffer). Earlier than the buffer, on channels with catch-up, playback re-opens from the provider's archive at that moment; LIVE returns to the live edge, "⟲ Start over" jumps to the programme start.
- **Recording**: ● on a channel, in the full-screen player, or on any programme in the schedule / guide. Guide recordings start 1 minute early and end 3 minutes late. Recording is pure JS, no ffmpeg: HLS segments (AES-128 supported) or the raw TS stream go straight to disk. The Recordings page plays, stops and deletes.
  - Desktop: closing the window keeps Kolnoa in the tray while recordings are pending.
  - Android: a foreground notification keeps the app alive.
- **Addons**: install by URL or `stremio://` link, official + community catalogs, configure, reorder (order = priority), uninstall.
- **Board / Discover / Search**, **Detail** (seasons, episodes, streams, trailers, mark watched), **Library**, **Calendar + notifications**.
- **Player**: picks the source itself: the resumed stream, then the addons' streams in addon order (same binge group first for the next episode). A source that fails, or doesn't start within 90 seconds, is replaced by the next one; *Source* in the controls lists them all for switching by hand, keeping the position. Custom controls, speed, resume.
  - Subtitles: from addons (with the OpenSubtitles hash), the stream's own, and embedded tracks. Legacy encodings are detected (Hebrew windows-1255 etc.). RTL-aware.
- **Torrents**: built-in WebTorrent engine (desktop; best-effort on Android).

## Controls

- **Keyboard (PC)**: space play/pause, ←/→ seek, ↑/↓ volume (VOD) or channel (live), f fullscreen, m mute, n next episode, g/h subtitle delay, r record (live).
- **TV remote**: arrows move focus, OK selects, Back goes back.
  - In a player, OK opens the controls; Back closes them, then leaves.
  - Live: ↑/↓ change channel, ←/→ rewind or skip inside the time-shift window, digits jump to a channel number.
  - Open the PC app with `?tv` to use a remote or keyboard there too.
- **Touch**: tap shows the controls; double-tap the left or right third to skip.

## Layout

- `server/`: the engine.
  - Same code on PC (in-process in Electron) and Android (bundled by `tools/build-engine.mjs`, run by capacitor-nodejs on Node 18).
  - `store`, `stremio`, `iptv`, `epg`, `live` (ffmpeg HLS), `dvr` (JS time-shift), `recorder`, `hls` (playlist/segment client), `torrent`, `media`, `subs`, `paths`.
- `client/`: React UI (Vite).
  - `lib/engine.js`: engine URL.
  - `lib/nativeVideo.jsx`: HTMLVideoElement-compatible bridge to the native player.
  - `lib/platform.js`: TV/touch modes, Back button, keep-alive.
  - `lib/spatial.js`: D-pad navigation.
- `desktop/`: Electron shell.
- `android/`: Capacitor project.
  - `KolnoaPlayerPlugin.java`: Media3 surface behind the transparent WebView.
  - `RecordingService.java`.
  - `tv` and `mobile` flavours.

## Not included

Chromecast, Trakt, library sync back to the Stremio account (import is one-way), multi-screen view. The engine has no auth. The desktop app binds to 127.0.0.1; the dev server (`npm run dev`) listens on the LAN. PINs are a household convenience, not security. `state.json` holds the Stremio session key and IPTV credentials.
