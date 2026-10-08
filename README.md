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
  - `store.js`: JSON state in `data/state.json`.
  - `torrent.js`: the torrent engine.
  - `media.js`: ffprobe, transcode, subtitles, hash, proxy.
  - `subs.js`: subtitle parsers.
- `client/`: React app (Vite).
  - `lib/addons.js`: protocol client.
  - `lib/store.js`: state and library logic.
  - `pages/`: one file per screen.

## Not included

Chromecast, Trakt sync, and live two-way Stremio account sync (import is one-way). The server has no auth: keep it on a trusted LAN.
