<p align="center">
  <img src="client/public/icon.svg" width="96" alt="Kolnoa">
</p>

<h1 align="center">Kolnoa</h1>

<p align="center">
  <b>Movies, series and live TV in one app — on your PC, your TV and your phone.</b><br>
  IPTV with a real TV guide, pause and rewind live TV, recording, profiles, and every Stremio addon.
</p>

<p align="center">
  <a href="https://github.com/HenHat583/kolnoa/releases/latest"><img alt="Download for Windows" src="https://img.shields.io/badge/Download-Windows-8b5cf6?style=for-the-badge"></a>
  <a href="https://github.com/HenHat583/kolnoa/releases/latest"><img alt="Download for Android TV" src="https://img.shields.io/badge/Download-Android%20TV-8b5cf6?style=for-the-badge"></a>
  <a href="https://github.com/HenHat583/kolnoa/releases/latest"><img alt="Download for Android phones" src="https://img.shields.io/badge/Download-Android%20phone-8b5cf6?style=for-the-badge"></a>
</p>

<p align="center">
  <a href="https://github.com/HenHat583/kolnoa/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/HenHat583/kolnoa?color=8b5cf6"></a>
  <a href="https://github.com/HenHat583/kolnoa/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/HenHat583/kolnoa/test.yml?branch=master&label=tests"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Windows%20%7C%20Android%20TV%20%7C%20Android-lightgrey">
</p>

<p align="center"><sub>Free and open source · no ads · no account needed · Hebrew subtitles done right</sub></p>

<p align="center">
  <img src="docs/screenshots/desktop-home.png" width="100%" alt="Kolnoa on Windows: home with the featured title and catalog rows">
</p>

## Why Kolnoa

<table>
<tr>
<td width="50%" valign="top">

**📺 Live TV that feels like a TV box**<br>
Zap with ↑ ↓ or the number keys, **0** for the last channel, **OK** for the channel list over the picture, and a mini-guide after every zap. Can start on the channel you watched last (Settings).

</td>
<td width="50%" valign="top">

**🗓️ A real TV guide**<br>
A full programme grid on every device. Past shows replay from your provider's archive, the current one plays live, future ones record with one press.

</td>
</tr>
<tr>
<td valign="top">

**⏪ Pause and rewind live TV**<br>
A 90-minute buffer, then the provider's catch-up archive. *Start over* jumps to the beginning of the programme.

</td>
<td valign="top">

**🔢 Your own channel numbers**<br>
Make channel 12 answer to 12. Reorder, hide and favourite channels — per profile.

</td>
</tr>
<tr>
<td valign="top">

**🎬 Movies and series from your addons**<br>
Speaks the Stremio addon protocol, so any Stremio addon works. Picks a working source on its own, finds subtitles (Hebrew included), remembers where you stopped.

</td>
<td valign="top">

**👨‍👩‍👧 Profiles for the whole family**<br>
"Who's watching?", an optional PIN, and a kids mode that hides adult groups and addons.

</td>
</tr>
<tr>
<td valign="top">

**⏺️ Recording**<br>
From a channel, the player or the guide. Starts a minute early, ends three minutes late.

</td>
<td valign="top">

**🔄 Updates itself**<br>
Checks for new versions and installs them from inside the app, after checking the download against the release checksums.

</td>
</tr>
</table>

## Screenshots

<p align="center">
  <img src="docs/screenshots/tv-guide.png" width="49%" alt="Android TV: the TV guide grid">
  <img src="docs/screenshots/tv-channel-list.png" width="49%" alt="Android TV: the channel list over the video">
</p>
<p align="center"><sub><b>Android TV</b> — the TV guide grid, and the channel list that OK opens over the picture</sub></p>
<p align="center">
  <img src="docs/screenshots/tv-home.png" width="49%" alt="Android TV: home">
  <img src="docs/screenshots/tv-mini-guide.png" width="49%" alt="Android TV: the mini-guide shows what's on another channel">
</p>
<p align="center"><sub>Home, and the mini-guide: ◀ ▶ shows what's on other channels without leaving this one</sub></p>
<p align="center">
  <img src="docs/screenshots/desktop-live.png" width="49%" alt="Windows: Live TV with groups, channels, preview and schedule">
  <img src="docs/screenshots/desktop-guide.png" width="49%" alt="Windows: the TV guide grid">
</p>
<p align="center"><sub><b>Windows</b> — Live TV with preview, schedule and your own channel numbers, and the TV guide</sub></p>
<p align="center">
  <img src="docs/screenshots/phone-home.png" width="24%" alt="Android phone: home">
  <img src="docs/screenshots/phone-live.png" width="24%" alt="Android phone: Live TV">
  <img src="docs/screenshots/phone-guide.png" width="24%" alt="Android phone: TV guide">
</p>
<p align="center"><sub><b>Android phone</b> — home, Live TV and the TV guide</sub></p>
<p align="center"><sub>Channels, titles and artwork in the screenshots are invented by the built-in demo provider (<code>tools/demo-provider.mjs</code>). Kolnoa ships with no content.</sub></p>

## Download

| | Download | Works on |
|---|---|---|
| 🖥️ **Windows** | [`Kolnoa-Setup-<version>.exe`](https://github.com/HenHat583/kolnoa/releases/latest) (installer) or `Kolnoa-Portable-<version>.exe` | Windows 10 / 11, 64-bit |
| 📺 **Android TV** | [`Kolnoa-TV-<version>.apk`](https://github.com/HenHat583/kolnoa/releases/latest) (64-bit and older 32-bit boxes) | TV boxes, Google TV, Android TV |
| 📱 **Android phone / tablet** | [`Kolnoa-Mobile-<version>.apk`](https://github.com/HenHat583/kolnoa/releases/latest) | Android 7 and later, touch devices |

- **Windows**: the installer isn't code-signed yet, so SmartScreen may say *Windows protected your PC*. Choose *More info → Run anyway*.
- **Android**: allow *Install unknown apps* for the app you open the APK from. On a TV, copy the APK with a file manager or *Downloader*, or `adb install Kolnoa-TV-<version>.apk`.
- New versions install over the old one and keep your profiles, playlists and recordings. The app tells you when one is out.

## Get started in a minute

1. **Install** Kolnoa for your device (above) and pick a profile.
2. **Add your IPTV**: *Settings → IPTV playlists* — paste the M3U link from your provider, or sign in with Xtream Codes details. Channels, guide and catch-up are read from it.
3. **Add addons** for movies and series: *Settings → Sign in with Stremio* brings your account's addons, or install any addon by URL.

Kolnoa is a player: it has no channels or media of its own. Use it with your own subscription and with content you have the right to watch.

<details>
<summary><b>🇮🇱 בעברית</b></summary>
<div dir="rtl">

**קולנוע** — סרטים, סדרות ושידורים חיים באפליקציה אחת, במחשב, בטלוויזיה ובטלפון.

- **IPTV כמו בממיר**: מעבר ערוצים בחצים או במספרים, ‎0‎ לערוץ הקודם, ‏OK פותח את רשימת הערוצים מעל השידור, ומיני־מדריך אחרי כל מעבר.
- **מדריך שידורים מלא**: תוכנית שעברה — צפייה מהארכיון, עכשיו — בשידור חי, בעתיד — הקלטה בלחיצה.
- **עצירה והחזרה של שידור חי**, הקלטות, ופרופילים עם קוד ומצב ילדים.
- **מספרי ערוצים משלכם**: ערוץ 12 יכול להיות מספר 12.
- **סרטים וסדרות** מכל תוסף של Stremio, עם כתוביות בעברית.
- כתוביות וטקסט בעברית מוצגים נכון (מימין לשמאל). חינם ובקוד פתוח.

**הורדה:** [מהעמוד Releases](https://github.com/HenHat583/kolnoa/releases/latest) — ‏Windows‏ (Setup), ‏Android TV‏ (TV.apk) או טלפון (Mobile.apk).
הקולנוע לא כולל ערוצים או תוכן: מחברים מנוי IPTV ותוספים משלכם.

</div>
</details>

## All features

<details>
<summary>The full list, by area</summary>

- **Look and feel**: dark, artwork-first screens in the Google Sans typeface (Latin and Hebrew) on every app. Home opens on a featured title — its backdrop, logo, rating, year and synopsis — with Play and More info; on Android TV the top of Home follows whichever poster the remote is on, and the side menu is a slim icon rail that widens when you move into it. The main action is always the white button. The PC window has its own dark title bar and remembers its size and position.
- **Light and motion**: the screen is lit by whatever you're on: its artwork, blurred, falls from the top as a soft light behind the page. Pictures are selected with a warm white line and a slight lift, buttons by turning white, and red means live and nothing else. A poster grows into its card and shrinks back to where it came from, backdrops dissolve into each other once the next one has loaded, and pages change through a short dark beat. On Android TV the row you're on slides to the top, and Back or the side menu returns you to the tile you left. Turning animations off in the system (Windows *Show animations*, Android *Remove animations*) replaces the movement with short fades.

- **Profiles**: "Who's watching?", avatar + colour, optional PIN, kids mode (hides adult channel groups and adult addons). Each profile has its own library, progress, settings, channel order and favourites, and can switch individual addons off.
- **Stremio account sync**: Settings → *Sign in with Stremio* opens stremio.com to approve the device (on a TV, scan the QR code with a phone); no password is typed into Kolnoa. The account's addons, with their configurations, sync both ways. You can also import the Stremio library into a profile.
- **IPTV**: Xtream Codes accounts, M3U links, or uploaded M3U files.
  - Full-screen watching, TV-box style: channel up/down, number keys to jump, **0 = last channel**; **OK / Enter opens the channel list over the video** (groups | channels with what's on, the picture keeps playing); after every zap a **mini-guide** at the bottom shows now / next, and ◀ ▶ browse what's on the other channels without switching (OK watches the one shown).
  - The app opens on Home. Settings → "Start on the last TV channel watched" opens it on the last channel instead (off by default since 0.9.6, also on installs that had it on).
  - Live TV page (0.9.8, layout inspired by [BobTV](https://github.com/BenYak1/BobTV)'s Live TV — no code or assets taken): the groups as chips, a lit **TV guide** button beside the title ("What's on now · N channels"), every channel a logo tile with its programme's progress, its name and what's on. Desktop: the picked channel plays on a stage above the wall with now / next and its day. Android: OK / tap watches; Menu, a long OK or a long press opens the channel's programmes, number and favourite. The full-screen live player (0.9.9) speaks the same language: an info card with the logo on a lit tile, a LIVE dot, what's on and its progress; the channel list, LIVE button and channel digits to match.
  - TV guide grid on desktop, Android TV and phones (XMLTV, only the playlist's channels are kept in memory): the programme pointed at is shown large at the top, jumps to **Now / Tonight 21:00 / Tomorrow 21:00**, a red line with the time through all channels and what it crosses lit; now = watch, past = catch-up, future = record.
  - A playlist without a guide of its own (iptv-org's lists, for example) gets the public [epgshare01](https://epgshare01.online) guide of its channels' country (from tvg-ids like `Kan11.il`). Channel names are matched without notes like "(1080p)" or "[Geo-blocked]", and the main Israeli channels also by their Hebrew guide names (Kan 11 → כאן 11, Keshet 12 → קשת…).
  - Catch-up: Xtream archive, plus M3U `catchup` types (`shift`, `append`, `default`, `flussonic`, `xc`).
  - Simultaneous-connection limits are respected (zapping closes the previous stream first).
  - IPTV movies and series appear in Board, Discover and Search through a built-in addon.
  - Live subtitles: text/teletext tracks and CEA-608 captions, drawn with the profile's subtitle style; bitmap subtitles are burned in on the PC.
  - Channel customization per profile: reorder (drag or arrows), hide, favourites, A–Z, reset; manual guide matching (🗓).
  - **Your own channel numbers** (e.g. make channel 12 answer to 12) are set under the preview on desktop. On Android TV press Menu or hold OK on a channel. On phones hold the tile. Choose *Channel number*. A channel that had your new number moves to the next free one.
  - Android *Programmes* in the channel options and in the player lists programmes by day. Earlier ones replay from the provider's archive (⏪), the current one plays live, and one press records a future programme.
- **Pause / rewind live TV**: the seek bar spans the current programme from the TV guide. Inside the local 90-minute buffer it seeks directly (desktop: ffmpeg HLS session; Android: the engine mirrors HLS channels into a local buffer). Earlier than the buffer, on channels with catch-up, playback re-opens from the provider's archive at that moment; LIVE returns to the live edge, "⟲ Start over" jumps to the programme start.
- **Subtitle addons on free quotas** (Wyzie's 1,000 a day, for example): each subtitle addon is asked once per title; the next source, a retry, a seek or the card growing into the player reuse the answer (6 hours), the muted preview card asks nothing, and an addon that answers "limit reached" (HTTP 429) is left alone until 00:00 UTC.
- **Recording**: ● on a channel, in the full-screen player, or on any programme in the schedule / guide. Guide recordings start 1 minute early and end 3 minutes late. Recording is pure JS, no ffmpeg: HLS segments (AES-128 supported) or the raw TS stream go straight to disk. The Recordings page plays, stops and deletes.
  - Desktop: closing the window keeps Kolnoa in the tray while recordings are pending.
  - Android: a foreground notification keeps the app alive.
- **Addons**: install by URL or `stremio://` link, official + community catalogs (Android: Settings → *Browse addons*), configure, reorder (order = priority), uninstall.
- **Board / Discover / Search**, **Detail** (seasons, episodes, streams, trailers, mark watched), **Library**, **Calendar + notifications** (Android: *New & upcoming episodes* at the top of the Library).
- **Preview card** (0.9) — A movie or series opens as a card with its synopsis, genres, cast and next episode. The title plays muted from where you left off. Its backdrop stays visible until the first frame. If a source stalls for 10 seconds and another is available, the card tries the next one. Debrid links go through the same engine check as the player (30-second error clips never reach the card); for anime it waits for AnimeIL like the player. When the first frame comes, the backdrop fades through black into the picture (also in the full-screen player). *Watch* and *Resume* open a "portal": the small picture that is playing grows out of the card into the whole screen (about half a second, same player, sound coming up; a plain fade on weak TV boxes and with reduced motion). *Browse* opens the detail page. Clicking the picture opens the player with the episodes panel. Resting on a poster for 3 seconds fetches its details and warms up its first source.
- **Player**: picks the source itself: the resumed stream, then the addons' streams in the order of `server/rank.js` (shared by desktop and Android): for anime, AnimeIL's stream (Hebrew subtitles) first, waited for up to 15 s and given 25 s to start; then the same binge group for the next episode; then addon order, where sources that show a seeder count (👤), debrid-cached ones ([RD+] / [RD⚡] / ⚡) included since 0.9.9, are weighed by resolution against seeders (a 4K with 3 seeders loses to a 1080p with 300) — sources without a count keep their place. A debrid link is checked by the engine before any player gets it: Torrentio's 30-second "failed / unavailable" clips (a redirect to `videos/…_v3.mp4`) or a file far too small are skipped silently, the next two checked in the background meanwhile. Each source gets 10 seconds; meanwhile the next ones are already tried in the background and the first that answers takes over. *Source* in the controls lists them all (green / red: answered / failed) for switching by hand, keeping the position. Until the first frame the title's backdrop and logo show instead of a spinner. A Netflix-style side panel lists the season's episodes (or a movie's story). Custom controls, speed, *Fit / Fill / Stretch* buttons in the controls (remembered; Z on the keyboard), resume. Desktop: *Settings → Upscale low-resolution video* (1080p by default, or 4K) sharpens sources below that size on the GPU.
  - Subtitles: from addons (with the OpenSubtitles hash), the stream's own, and embedded tracks. Legacy encodings are detected (Hebrew windows-1255 etc.). RTL-aware.
  - Subtitle sync: an addon's Hebrew file that runs early or late, was timed for another frame rate, or for another cut of the episode (a broadcast copy cuts the ad breaks elsewhere, so the shift changes partway) is lined up by its timing with the video's own English track — text or Blu-ray picture subtitles — and only where the match is unambiguous. It starts during the loading screen and keeps reading the track a few minutes ahead of the playhead, so each stretch is right before you get to it; what it read is remembered, so a resume or a re-watch lines up at once. Tested on every Hebrew and English file the public addons have for a real episode (`node test/subsync-real.mjs`). The subtitles menu says whether it synced and why not; desktop: one click undoes it.
- **Torrents**: built-in WebTorrent engine (desktop; best-effort on Android).
- **Updates**: when one is out, a pop-up on start lists what's new in the device's language, with *Update* / *Remind me later* / *Close*. *Settings → Updates* checks the latest [release](https://github.com/HenHat583/kolnoa/releases/latest) on start (at most every 6 hours; switch off there) and on demand. The Windows installer downloads, is checked against the release's `SHA256SUMS.txt`, and installs over the app silently, then Kolnoa reopens. On Android the matching APK (TV or phone) is downloaded and checked the same way, then handed to the system installer (allow *Install unknown apps* for Kolnoa once; Android only accepts an update signed with the same key). The portable exe only links to the release page. A dot on *Settings* shows when an update is waiting.

</details>

## Controls

- **Keyboard (PC)**: space play/pause, ←/→ seek, ↑/↓ volume (VOD) or channel (live), f fullscreen, m mute, z picture mode, n next episode, g/h subtitle delay, r record (live).
- **TV remote**: arrows move focus, OK selects, Back goes back.
  - In a player, OK opens the controls; Back closes them, then leaves.
  - Live: ↑/↓ change channel, OK opens the channel list, ←/→ browse the mini-guide right after a zap (else rewind / skip and show the controls), digits jump to a channel number, 0 = last channel, Guide opens the TV guide grid, Info the mini-guide, Menu the channel's programmes, Record records.
  - Open the PC app with `?tv` to use a remote or keyboard there too.
- **Touch**: tap shows the controls; double-tap the left or right third to skip; on Android, swipe up/down on the left half for brightness, on the right half for volume.

## For developers

One codebase, three apps:

| App | How it plays video |
|---|---|
| **Windows** | Embedded engine + Chromium; ffmpeg remuxes or transcodes what the browser can't decode (NVENC when available) |
| **Android TV** | Native Kotlin / Jetpack Compose app, on-device engine, Media3 (ExoPlayer); remote-first UI |
| **Android phone/tablet** | Same native app, touch-first layout (bottom bar, double-tap to skip) |

Each app keeps its own data: profiles, playlists and recordings live on the device. Signing in to the same Stremio account keeps addons in sync between them.

### Build

```
npm install
npm run dist:win          # Windows installer + portable exe → release/
npm run android           # Android TV + phone APKs (native app) → android-native/app/build/outputs/apk/*/release/
npm test                  # parser, EPG, catch-up and channel-order tests
```

End-to-end tests (fake IPTV provider + fake addon, isolated data; see [Testing](#testing)):

```
node test/sources.mjs
node test/desktop.mjs [--electron] [--slow]
node test/android.mjs --tv|--phone [--build] [--keep]
```

Development:

```
npm run dev               # engine + Vite HMR on http://localhost:8787
npm run app               # Electron window on the current build
```

Android builds need JDK 21, the Android SDK (platform 36, build-tools 36, NDK 28.2, CMake 3.22) and `android-native/local.properties` with `sdk.dir`; `tools/setup-android-sdk.ps1` installs the SDK. `node tools/build-engine.mjs` bundles the engine for Android (run it after changing `server/`). Release APKs are signed with `android-native/keystore/kolnoa.jks` + `keystore.properties` (a copy of `android/keystore/`). Those files are not in the repo; without them the build falls back to the debug key. Keep the key safe: updates only install over a build signed with the same key. `./gradlew -PwithX86 …` adds x86_64 for emulator test builds.

### Layout

- `server/`: the engine.
  - Same code on PC (in-process in Electron) and Android (bundled by `tools/build-engine.mjs`, run in-process on nodejs-mobile / Node 18 through JNI).
  - `store`, `stremio`, `iptv`, `epg`, `live` (ffmpeg HLS), `dvr` (JS time-shift), `recorder`, `hls` (playlist/segment client), `torrent`, `media`, `subs`, `paths`.
- `client/`: React UI (Vite).
  - `lib/engine.js`: engine URL.
  - `lib/nativeVideo.jsx`: HTMLVideoElement-compatible bridge to the native player.
  - `lib/platform.js`: TV/touch modes, Back button, keep-alive.
  - `lib/spatial.js`: D-pad navigation.
- `desktop/`: Electron shell.
- `android-native/`: the Android app (Kotlin, Jetpack Compose, Media3), `tv` and `mobile` flavours.
  - `engine/Engine.kt` + `cpp/engine.cpp`: starts the engine on 127.0.0.1:8787.
  - `data/`: engine client, addon protocol, channel organisation (mirrors `client/src/lib`).
  - `ui/screens/`: profiles, browse, detail, players, live TV, settings.
- `android/`: the former Capacitor (WebView) app, kept for reference; its keystore is the release key.
- `test/`: end-to-end suites and the fake provider.

### Testing

`test/fake-provider.mjs` (port 8901) serves two live HLS channels with `shift` catch-up and an XMLTV guide, plus a Stremio addon with a test movie and series whose streams fail on purpose (a broken link, and with `/slow/` one that never answers) before a good one, and Hebrew windows-1255 subtitles. Every suite starts it when needed and uses its own data folder under `test/.run/`; your real profiles and playlists are never touched.

- `test/sources.mjs`: the engine alone — two playlists, remove one: its channels, guide, favourites and numbers go, the other's stay; also after a restart.
- `test/desktop.mjs`: the web UI in Chrome against a fresh engine, or the packaged app with `--electron` (`npx electron-builder --win --dir --config.directories.output=build-out` first). Profiles, automatic source fallback, subtitles, picture mode, progress, next episode, live first frame, pause / behind live / back to live, catch-up seeking, recording.
- `test/android.mjs`: installs the debug APK on the `kolnoa_tv` or `kolnoa_phone` emulator, seeds the on-device engine over `adb forward`, then drives the real UI — remote keys on TV, taps on the phone — and checks that video moves by comparing screen frames. Refuses to run on a physical device (it wipes app data).
- `--real` (desktop and Android) reads your configured addons from `%APPDATA%\kolnoa\data\state.json` and copies them into a separate, signed-out test engine. Only the test profile gets resume points for *Dexter: Resurrection* S2E4 (10 minutes) and *Project Hail Mary* (15 minutes). Tests check for a backdrop, muted playback advancing in the card, and the same player continuing with sound after *Resume*. Desktop also checks saved progress and Hebrew subtitles.
- Results: `test/.out/<suite>.json` and screenshots in `test/.out/<suite>/`.
- `tools/demo-provider.mjs`: the same URLs with ten invented channels, a day of guide, movies, series and generated artwork, for README screenshots (`FAKE_PORT=9001 node tools/demo-provider.mjs`, then `seed()` from `test/lib.mjs`).

The `kolnoa-tester` agent (`.claude/agents/kolnoa-tester.md`) runs all of it in Claude Code, reviews the screenshots for layout and focus problems, and reports failures with the likely cause.

### Releasing

The in-app updater finds releases by this contract, so keep it:

1. Bump the version in `package.json` and `android-native/app/build.gradle` (`versionName`, and raise `versionCode`).
2. Build: `npm run dist:win`, `npm run android` (TV + phone). Copy the files into one folder under these exact names: `Kolnoa-Setup-X.Y.Z.exe`, `Kolnoa-Portable-X.Y.Z.exe`, `Kolnoa-TV-X.Y.Z.apk`, `Kolnoa-Mobile-X.Y.Z.apk`.
3. In that folder: `sha256sum Kolnoa-* > SHA256SUMS.txt`.
4. Tag the commit that was built and publish: `gh release create vX.Y.Z --target <full commit sha> --title "Kolnoa X.Y.Z" --notes-file notes.md Kolnoa-* SHA256SUMS.txt`. The release notes are what *Settings → Updates* shows.

Tests use a fake release feed (`KOLNOA_UPDATE_API`, `KOLNOA_VERSION` — see `test/lib.mjs`); on Windows set `FAKE_PORT` (e.g. 9000) if 8901 is in a reserved port range.

## Legal

Kolnoa is a player. It ships with no channels, playlists, addons or media, and doesn't host or provide any: you bring your own IPTV subscription and the addons you choose to install. Use it only with content you have the right to watch. Kolnoa is an independent project, not affiliated with or endorsed by Stremio.

Licensed under the [MIT License](LICENSE).

Live TV (the channel page, the TV guide, the live player's panel and its programme pictures) is BobTV's design and code, reused with its author's permission: [BobTV](https://github.com/BenYak1/BobTV) by BenYak1.

## Not included

Chromecast, Trakt, library sync back to the Stremio account (import is one-way), multi-screen view. The engine has no auth. The desktop app binds to 127.0.0.1; the dev server (`npm run dev`) listens on the LAN. PINs are a household convenience, not security. `state.json` holds the Stremio session key and IPTV credentials.
