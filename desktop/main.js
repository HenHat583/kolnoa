// Kolnoa desktop app: runs the engine in-process (127.0.0.1 only) and shows the UI in its own window.
// Closing the window while recordings are scheduled keeps Kolnoa in the tray so they still happen.
import { app, BrowserWindow, Tray, Menu, nativeImage, shell, dialog } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(HERE, '..');
const ICON = path.join(HERE, 'icon.png');

if (!app.requestSingleInstanceLock()) app.quit();

// Free = nothing answers on it (a dev server on 0.0.0.0 doesn't stop a 127.0.0.1 bind on Windows, so probe by connecting).
const freePort = (p) => new Promise((res) => {
  const c = net.connect(p, '127.0.0.1');
  c.once('connect', () => { c.destroy(); res(false); }).once('error', () => res(true));
});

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
  // Prefer an installed (usually newer) ffmpeg; fall back to the bundled one.
  if (spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status !== 0) {
    const unpacked = (p) => p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    const { default: ffmpeg } = await import('ffmpeg-static');
    const { default: ffprobe } = await import('ffprobe-static');
    process.env.KOLNOA_FFMPEG = unpacked(ffmpeg);
    process.env.KOLNOA_FFPROBE = unpacked(ffprobe.path);
  }
  for (const p of [8787, 8788, 8789, 0]) if (p === 0 || (await freePort(p))) { process.env.PORT = String(p); break; }
  const engine = await import(pathToFileURL(path.join(APP, 'server', 'index.js')).href);
  return engine.ready;
}

let win, tray, port, quitting = false;

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: '#0c0b14', title: 'Kolnoa', icon: ICON,
    autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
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
