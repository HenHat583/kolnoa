# Kolnoa

A self-hosted Stremio-style media center. It speaks the Stremio addon protocol, so any Stremio addon works.

## Run

```
start-kolnoa.bat          # builds once, opens http://localhost:8787
npm run dev               # dev mode (Vite HMR) on the same port
npm test                  # subtitle parser / hash tests
```

Other devices on the LAN (TV, phone) open the `LAN:` URL printed at startup (also in Settings).

## Features

- **Profiles** (Netflix-style): "Who's watching?", avatar + color, optional PIN, kids mode (hides adult channel groups and adult addons). Each profile has its own library, progress, settings, channel order and favorites, and can switch individual addons off.
- **Stremio account sync**: sign in under Settings. The account's addons, with their configurations, sync both ways: installs and removals here are pushed, changes in Stremio are pulled every 15 minutes or with "Sync now". You can also import the Stremio library into a profile.
- **IPTV**: Xtream Codes accounts, M3U URLs, or uploaded M3U files.
  - Live TV page: groups, channel list with now-playing and progress, preview player, schedule.
  - Full-screen watching: channel up/down, number keys to jump, info banner.
  - TV guide grid (XMLTV).
  - Catch-up (Xtream archive).
  - IPTV movies and series appear in Board, Discover and Search through a built-in addon.
  - Live playback: ffmpeg → local HLS (hls.js). Video is copied when the browser can decode it and audio is always AAC. Audio tracks are switchable.
  - Live subtitles: text and teletext tracks become a WebVTT rendition, DVB/PGS bitmaps are burned in, and CEA-608 closed captions pass through. All are drawn with the profile's subtitle style.
  - Channel customization per profile: drag/arrows to reorder channels and groups, hide, favorites, custom numbers, A–Z sort, reset. Manual guide matching (🗓) when the playlist's EPG ids don't match the guide.

- **Addons**: install by URL or `stremio://` link, official + community catalogs, configure, reorder (order = priority), uninstall.
- **Board / Discover / Search**: catalog rows, filters by type / catalog / genre, infinite scroll, search across addons.
- **Detail**: meta, cast, trailer, IMDb, seasons and episodes, mark watched, streams from all addons with per-addon filter and resume.
- **Player**: custom controls, keyboard shortcuts (space, ←/→, ↑/↓, f, m, n, g/h for subtitle delay), speed, PiP, next episode with binge-group autoplay, resume.
  - Direct play when the browser can decode the file; otherwise live remux or transcode through ffmpeg (NVENC when available), with seeking and audio-track switching.
  - Subtitles from addons (with the OpenSubtitles hash, `filename` and `videoSize` extras), the stream's own, and embedded text tracks. SRT, VTT and ASS. Legacy encodings are detected (Hebrew windows-1255 etc.). Size, delay and color settings; RTL-aware.
  - "Open in VLC" (.m3u) and copy stream URL.
- **Torrents**: built-in WebTorrent engine streams `infoHash` streams with range requests. Idle torrents are cleaned up after 10 minutes.
- **Library**: continue watching, up next, watched state, sort and filter. Shared by every device through the server.
- **Calendar + notifications** for new episodes of library series.
- **Import from Stremio**: one-time copy of account addons and library.

## Layout

- `server/`: Node HTTP server.
  - `store.js`: JSON state in `data/state.json` (profiles, account, addons, IPTV sources).
  - `stremio.js`: account sync.
  - `iptv.js`: M3U/Xtream parsing and the built-in addon.
  - `epg.js`: XMLTV.
  - `live.js`: ffmpeg → HLS sessions.
  - `torrent.js`: the torrent engine.
  - `media.js`: ffprobe, transcode, subtitles, hash, proxy.
  - `subs.js`: subtitle parsers.
- `client/`: React app (Vite).
  - `lib/addons.js`: protocol client.
  - `lib/store.js`: state and library logic.
  - `lib/tv.js`: channel ordering.
  - `pages/`: one file per screen.

## Not included

Chromecast, Trakt, library sync back to the Stremio account (the library import is one-way), DVR recording, and multi-screen view. The server has no auth (PINs are a household convenience, not security): keep it on a trusted LAN. `data/state.json` holds the Stremio session key and IPTV credentials.
