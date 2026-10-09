// Bundles the engine for the Android app (nodejs-mobile, Node 18) into build/android-engine/nodejs/, which the
// native app packs as assets. A version stamp tells the app when to replace its unpacked copy.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'build', 'android-engine', 'nodejs');
fs.rmSync(OUT, { recursive: true, force: true });

await build({
  entryPoints: [path.join(ROOT, 'server', 'android.js')],
  outdir: OUT, entryNames: 'index', chunkNames: 'chunk-[hash]', outExtension: { '.js': '.mjs' }, splitting: true,
  bundle: true, platform: 'node', format: 'esm', target: 'node18', minify: true, legalComments: 'none',
  // Native / dev-only modules: optional at runtime (ws, webtorrent fall back or the feature turns off).
  external: ['vite', 'node-datachannel', 'bufferutil', 'utf-8-validate', 'fs-native-extensions', 'ffmpeg-static', 'ffprobe-static'],
  // CommonJS deps call require() for builtins; give the ESM bundle a real one.
  banner: { js: "import { createRequire as __cr } from 'module'; import { fileURLToPath as __fu } from 'url'; import { dirname as __dn } from 'path'; const require = __cr(import.meta.url); const __filename = __fu(import.meta.url); const __dirname = __dn(__filename);" },
  logLevel: 'warning',
});
fs.writeFileSync(path.join(OUT, 'package.json'), JSON.stringify({ name: 'kolnoa-engine', main: 'index.mjs', type: 'module' }));
fs.writeFileSync(path.join(OUT, 'version.txt'), String(Date.now()));
console.log('engine bundle:', (fs.readdirSync(OUT).reduce((n, f) => n + fs.statSync(path.join(OUT, f)).size, 0) / 1e6).toFixed(1), 'MB');
