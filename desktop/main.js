// Kolnoa desktop app: runs the engine in-process (127.0.0.1 only) and shows the UI in its own window.
// Closing the window while recordings are scheduled keeps Kolnoa in the tray so they still happen.
import { app, BrowserWindow, Tray, Menu, nativeImage, shell, dialog, screen } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(HERE, '..');
const ICON = path.join(HERE, 'icon.png');

if (!app.requestSingleInstanceLock()) app.quit();
// video.audioTracks: the player switches a file's audio language in place instead of reloading it.
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');

// Free = nothing answers on it (a dev server on 0.0.0.0 doesn't stop a 127.0.0.1 bind on Windows, so probe by connecting)
// and we may bind it (Windows reserves whole port ranges for Hyper-V / WSL / Docker: nothing answers there, but listen fails with EACCES).
const freePort = (p) => new Promise((res) => {
  const c = net.connect(p, '127.0.0.1');
  c.once('connect', () => { c.destroy(); res(false); }).once('error', () => {
    const s = net.createServer().once('error', () => res(false));
    s.listen(p, '127.0.0.1', () => s.close(() => res(true)));
  });
});
// The UI's saved state (chosen profile, caches) belongs to its origin, so a port we had to fall back to is reused next time.
const PORT_FILE = () => path.join(app.getPath('userData'), 'port');

async function startEngine() {
  const data = path.join(app.getPath('userData'), 'data');
  // First run: adopt the data of the Kolnoa folder this app was developed from (profiles, addons, playlists).
  const legacy = path.join(app.getPath('home'), 'Desktop', 'kolnoa', 'data');
  if (!fs.existsSync(path.join(data, 'state.json')) && fs.existsSync(path.join(legacy, 'state.json'))) {
    fs.cpSync(legacy, data, { recursive: true, filter: (src) => !src.includes(`${path.sep}recordings${path.sep}`) });
  }
  process.env.KOLNOA_DATA = data;
  process.env.KOLNOA_DIST = path.join(APP, 'dist');
  process.env.HOST = '127.0.0.1';
  // The installed (NSIS) app can replace itself from the engine's updater; the portable exe and dev runs only link to the release.
  if (app.isPackaged && process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_FILE) process.env.KOLNOA_INSTALLER = '1';
  globalThis.KOLNOA_QUIT = () => { quitting = true; app.quit(); };
  // Prefer an installed (usually newer) ffmpeg; fall back to the bundled one.
  if (spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status !== 0) {
    const unpacked = (p) => p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    const { default: ffmpeg } = await import('ffmpeg-static');
    const { default: ffprobe } = await import('ffprobe-static');
    process.env.KOLNOA_FFMPEG = unpacked(ffmpeg);
    process.env.KOLNOA_FFPROBE = unpacked(ffprobe.path);
  }
  let saved = 0;
  try { saved = +fs.readFileSync(PORT_FILE(), 'utf8') || 0; } catch {}
  for (const p of [8787, 8788, 8789, saved, 0]) if (p === 0 || (await freePort(p))) { process.env.PORT = String(p); break; }
  const engine = await import(pathToFileURL(path.join(APP, 'server', 'index.js')).href);
  const port = await engine.ready;
  try { fs.writeFileSync(PORT_FILE(), String(port)); } catch {}
  return port;
}

let win, tray, port, quitting = false;

// Window size, position and maximized state, kept between runs.
const BOUNDS = () => path.join(app.getPath('userData'), 'window.json');
const savedBounds = () => { try { return JSON.parse(fs.readFileSync(BOUNDS(), 'utf8')); } catch { return {}; } };
const saveBounds = () => { try { fs.writeFileSync(BOUNDS(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch {} };

function createWindow() {
  let b = savedBounds();
  // A window saved on a monitor that is gone would open where nobody can see it.
  if (b.x != null && !screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y - 20 && b.y < a.y + a.height - 100)) b = { width: b.width, height: b.height, maximized: b.maximized };
  // KOLNOA_SCREEN=<monitor name>: open centred on that monitor (the test suites keep their windows off the main screen).
  const on = process.env.KOLNOA_SCREEN && screen.getAllDisplays().find((d) => d.label.toLowerCase().includes(process.env.KOLNOA_SCREEN.toLowerCase()));
  if (on) { const a = on.workArea, w = Math.min(b.width || 1440, a.width), h = Math.min(b.height || 900, a.height); b = { width: w, height: h, x: a.x + ((a.width - w) >> 1), y: a.y + ((a.height - h) >> 1) }; }
  win = new BrowserWindow({
    width: b.width || 1440, height: b.height || 900, x: b.x, y: b.y, minWidth: 900, minHeight: 600, backgroundColor: '#0a0b0e', title: 'Kolnoa', icon: ICON,
    autoHideMenuBar: true, show: false,
    // The app draws its own (dark) title area; Windows keeps its real minimize / maximize / close buttons on top of it.
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#f5f1e8', height: 40 },
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  if (b.maximized) win.maximize();
  win.on('close', saveBounds);
  win.loadURL(`http://127.0.0.1:${port}/`);
  win.once('ready-to-show', () => win.show());
  // External links (IMDb, addon configure pages) open in the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`http://127.0.0.1:${port}`)) { e.preventDefault(); shell.openExternal(url); } });
  win.on('close', async (e) => {
    if (quitting) return;
    const pending = await fetch(`http://127.0.0.1:${port}/api/recordings`).then((r) => r.json()).then((l) => l.some((x) => ['scheduled', 'recording'].includes(x.status))).catch(() => false);
    if (pending) { e.preventDefault(); win.hide(); showTray(); }
  });
  win.on('closed', () => { win = null; });
}

function showTray() {
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Kolnoa — recordings scheduled');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Kolnoa', click: () => (win ? win.show() : createWindow()) },
    { type: 'separator' },
    { label: 'Quit (cancels pending recordings)', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', () => (win ? win.show() : createWindow()));
}

app.on('second-instance', () => { if (win) { win.show(); win.focus(); } else createWindow(); });
app.on('window-all-closed', () => { if (!tray) app.quit(); });
app.on('before-quit', () => { quitting = true; });

app.whenReady().then(async () => {
  try {
    port = await startEngine();
  } catch (e) {
    dialog.showErrorBox('Kolnoa could not start', e.stack || e.message);
    return app.quit();
  }
  createWindow();
});
