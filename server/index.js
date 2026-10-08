// Kolnoa server: state API + streaming server (torrents, transcode, subtitles, proxy) + client.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const store = await import('./store.js');
import * as torrent from './torrent.js';
import * as media from './media.js';

const PORT = +process.env.PORT || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const DEV = process.argv.includes('--dev');
const DIST = path.resolve('dist');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

await store.load();

const json = (res, data, status = 200) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(data));
};
const body = async (req) => {
  let s = '';
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : null;
};
const lanUrls = () => Object.values(os.networkInterfaces()).flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => `http://${i.address}:${PORT}`);

async function api(req, res, url) {
  const q = url.searchParams;
  const p = url.pathname;
  const s = store.get();
  let m;

  if (p === '/api/state' && req.method === 'GET') return json(res, { ...s, server: { lan: lanUrls(), torrents: torrent.activeCount() } });
  if (p === '/api/addons' && req.method === 'PUT') { s.addons = await body(req); store.save(); return json(res, s.addons); }
  if (p === '/api/settings' && req.method === 'PUT') { s.settings = { ...s.settings, ...(await body(req)) }; store.save(); return json(res, s.settings); }
  if ((m = p.match(/^\/api\/library\/(.+)$/))) {
    const id = decodeURIComponent(m[1]);
    if (req.method === 'PUT') { s.library[id] = await body(req); store.save(); return json(res, s.library[id]); }
    if (req.method === 'DELETE') { delete s.library[id]; store.save(); return json(res, { ok: true }); }
  }
  if (p === '/api/library' && req.method === 'POST') { // bulk import
    for (const item of await body(req)) s.library[item._id] = item;
    store.save();
    return json(res, s.library);
  }

  // Stremio account API, relayed server-side (no CORS for third-party origins). Used only for the one-time import.
  if ((m = p.match(/^\/api\/stremio\/(login|logout|addonCollectionGet|datastoreGet)$/)) && req.method === 'POST') {
    const r = await fetch(`https://api.strem.io/api/${m[1]}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(await body(req)) });
    return json(res, await r.json(), r.status);
  }

  const headers = q.get('h') ? JSON.parse(q.get('h')) : undefined;
  if (p === '/api/probe') return json(res, await media.probe(media.assertHttp(q.get('url')), headers));
  if (p === '/api/subtitles') return json(res, await media.subtitles(q.get('url'), q.get('lang') || ''));
  if (p === '/api/subtitles/embedded') return json(res, await media.embeddedSubtitles(`${q.get('url')}#${q.get('index')}`, q.get('url'), q.get('index'), headers));
  if (p === '/api/hash') return json(res, await media.videoHash(media.assertHttp(q.get('url')), headers));
  if ((m = p.match(/^\/api\/torrent\/([0-9a-fA-F]{40})\/stats$/))) return json(res, await torrent.stats(m[1], q.getAll('tr')));
  return json(res, { error: 'not found' }, 404);
}

async function serveStatic(req, res, url) {
  let file = path.join(DIST, path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, ''));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

let vite;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    let m;
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if ((m = url.pathname.match(/^\/torrent\/([0-9a-fA-F]{40})(?:\/(\d+))?/))) return await torrent.serveFile(req, res, m[1], m[2], url.searchParams.getAll('tr'));
    if (url.pathname === '/transcode') return await media.transcode(req, res, url.searchParams, store.get().settings);
    if (url.pathname === '/proxy') return await media.proxy(req, res, url.searchParams);
    if (vite) return vite.middlewares(req, res);
    return await serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) json(res, { error: e.message }, e.status || 500);
    else res.destroy();
  }
});

if (DEV) {
  const { createServer } = await import('vite');
  vite = await createServer({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
}

server.listen(PORT, HOST, () => {
  console.log(`Kolnoa on http://localhost:${PORT}`);
  for (const u of lanUrls()) console.log(`  LAN: ${u}`);
});
