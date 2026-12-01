// Design review environment: an isolated engine with the public Cinemeta catalog (real posters and backdrops)
// plus the fake IPTV playlist. Prints the URL and keeps running until Ctrl+C.
//   node test/design-env.mjs [port]
import { provider, engine, api, PROVIDER } from './lib.mjs';

await provider();
const e = await engine('design', { port: process.argv[2] || '8790', dev: true }); // Vite HMR: UI edits show up live
const call = api(e.base);
const cinemeta = 'https://v3-cinemeta.strem.io/manifest.json';
const [cm, kt] = await Promise.all([fetch(cinemeta).then((r) => r.json()), fetch(`${PROVIDER}/addon/manifest.json`).then((r) => r.json())]);
let st = await call('POST', '/api/profiles', { name: 'Noa', avatar: '🦊', color: '#F59E0B' });
await call('POST', '/api/profiles', { name: 'Kids', avatar: '🐼', color: '#10B981', kids: true });
await call('PUT', '/api/addons', [{ transportUrl: cinemeta, manifest: cm, flags: {} }, { transportUrl: `${PROVIDER}/addon/manifest.json`, manifest: kt, flags: {} }]);
await call('POST', '/api/iptv/sources', { type: 'm3u', name: 'Fake', url: `${PROVIDER}/list.m3u` });
console.log(`design env on ${e.base}`);
