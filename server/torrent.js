// Torrent streaming engine: magnet → sequentially-prioritised HTTP range stream of one file.
import WebTorrent from 'webtorrent';
import { TMP } from './paths.js';
import path from 'node:path';

const DIR = path.join(TMP, 'torrents');
const IDLE_MS = 10 * 60 * 1000;
const META_TIMEOUT_MS = 60 * 1000;
const TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
];
const VIDEO = /\.(mkv|mp4|avi|webm|mov|m4v|ts|wmv|flv|mpg|mpeg)$/i;
const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mov: 'video/quicktime', ts: 'video/mp2t' };

const client = new WebTorrent({ maxConns: 100 });
client.on('error', (e) => console.error('webtorrent', e.message));
const entries = new Map(); // infoHash -> { torrent, ready: Promise, streams, lastUse }

function open(infoHash, sources = []) {
  infoHash = infoHash.toLowerCase();
  let e = entries.get(infoHash);
  if (!e) {
    const announce = [...new Set([...sources.filter((s) => s.startsWith('tracker:')).map((s) => s.slice(8)), ...TRACKERS])];
    const torrent = client.add(`magnet:?xt=urn:btih:${infoHash}`, { path: DIR, announce });
    const ready = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('torrent metadata timeout')), META_TIMEOUT_MS);
      torrent.once('ready', () => {
        clearTimeout(t);
        // Download only what is streamed, not the whole torrent.
        torrent.deselect(0, torrent.pieces.length - 1, false);
        torrent.files.forEach((f) => f.deselect());
        resolve(torrent);
      });
      torrent.once('error', (err) => { clearTimeout(t); reject(err); });
    });
    ready.catch(() => { entries.delete(infoHash); torrent.destroy({ destroyStore: true }); });
    e = { torrent, ready, streams: 0, lastUse: Date.now() };
    entries.set(infoHash, e);
  }
  e.lastUse = Date.now();
  return e;
}

const pickFile = (torrent, idx) => {
  if (idx != null && idx !== '' && torrent.files[+idx]) return torrent.files[+idx];
  const videos = torrent.files.filter((f) => VIDEO.test(f.name));
  return (videos.length ? videos : torrent.files).reduce((a, b) => (b.length > a.length ? b : a));
};

export async function serveFile(req, res, infoHash, idx, sources) {
  const e = open(infoHash, sources);
  const torrent = await e.ready;
  // The caller gave up while the metadata came (a source warm-up that timed out): keep the torrent connecting, stream nothing.
  if (res.destroyed || req.destroyed || !res.socket || res.socket.destroyed) { e.lastUse = Date.now(); return; }
  const file = pickFile(torrent, idx);
  // No file.select(): each read stream selects just its own range and drops it when closed, so a source warm-up
  // (64 KB) fetches its first pieces only instead of the whole movie.
  const size = file.length;
  const ext = path.extname(file.name).slice(1).toLowerCase();
  const headers = { 'Accept-Ranges': 'bytes', 'Content-Type': MIME[ext] || 'application/octet-stream', 'Access-Control-Allow-Origin': '*' };
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  let start = 0, end = size - 1;
  if (m) {
    if (m[1]) start = +m[1];
    if (m[2]) end = Math.min(+m[2], size - 1);
    if (!m[1] && m[2]) { start = size - +m[2]; end = size - 1; }
    if (start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
  } else {
    res.writeHead(200, { ...headers, 'Content-Length': size });
  }
  if (req.method === 'HEAD') return res.end();
  e.streams++;
  const stream = file.createReadStream({ start, end });
  stream.pipe(res);
  const done = () => { e.streams--; e.lastUse = Date.now(); stream.destroy(); };
  res.once('close', done);
  stream.on('error', () => res.destroy());
}

export async function stats(infoHash, sources) {
  const e = open(infoHash, sources);
  const t = e.torrent;
  return {
    name: t.name, ready: t.ready, peers: t.numPeers, downloadSpeed: t.downloadSpeed, uploadSpeed: t.uploadSpeed,
    downloaded: t.downloaded, progress: t.progress,
    files: t.ready ? t.files.map((f, i) => ({ idx: i, name: f.name, length: f.length, progress: f.progress })) : [],
  };
}

export const activeCount = () => entries.size;

// ponytail: idle torrents are dropped with their data; a size-bounded cache would keep rewatches warm.
setInterval(() => {
  for (const [hash, e] of entries) {
    if (e.streams <= 0 && Date.now() - e.lastUse > IDLE_MS) {
      entries.delete(hash);
      e.torrent.destroy({ destroyStore: true });
    }
  }
}, 60 * 1000).unref();
