// Lumo for macOS: Electron shell around the same web UI as the Android TV app.
const { app, BrowserWindow, ipcMain, net, shell, Menu } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const DEV_URL = process.env.LUMO_DEV_URL; // e.g. http://localhost:5173 for live reload

/* ---------------- window ---------------- */

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0f1115',
    title: 'Lumo',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 8 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  // never navigate away from the app; open external links in the browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (DEV_URL && url.startsWith(DEV_URL)) return;
    if (!url.startsWith('file://')) e.preventDefault();
  });
  win.on('closed', () => (win = null));
}

function buildMenu() {
  const template = [
    { role: 'appMenu' },
    { role: 'editMenu' },
    {
      label: 'Вигляд',
      submenu: [
        { role: 'reload', label: 'Перезавантажити' },
        { role: 'toggleDevTools', label: 'Інструменти розробника' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Звичайний розмір' },
        { role: 'zoomIn', label: 'Збільшити' },
        { role: 'zoomOut', label: 'Зменшити' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'На весь екран' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------------- HTTP without CORS ---------------- */

ipcMain.handle('lumo:fetch', async (_e, url, init) => {
  if (!/^https?:\/\//i.test(url)) return { status: 0, text: '', error: 'bad-url' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeout || 20000);
  try {
    const res = await net.fetch(url, {
      method: init.method || 'GET',
      headers: init.headers || {},
      body: init.body,
      signal: ctrl.signal,
      bypassCustomProtocolHandlers: true,
    });
    return { status: res.status, text: await res.text() };
  } catch (err) {
    return { status: 0, text: '', error: err && err.name === 'AbortError' ? 'timeout' : String(err && err.message) };
  } finally {
    clearTimeout(timer);
  }
});

/* ---------------- external players ---------------- */

const APP_DIRS = ['/Applications', path.join(os.homedir(), 'Applications')];
const findApp = (name) => APP_DIRS.map((d) => path.join(d, name + '.app')).find((p) => fs.existsSync(p));
const MPV_BINS = ['/opt/homebrew/bin/mpv', '/usr/local/bin/mpv'];
const findMpv = () => {
  const app = findApp('mpv');
  if (app) return path.join(app, 'Contents', 'MacOS', 'mpv');
  return MPV_BINS.find((p) => fs.existsSync(p));
};

const PLAYERS = {
  iina: {
    name: 'IINA',
    installed: () => !!findApp('IINA'),
    open: (url, title) => {
      // IINA URL scheme; mpv_* params are passed to its mpv core
      const q = 'url=' + encodeURIComponent(url) + (title ? '&mpv_force-media-title=' + encodeURIComponent(title) : '');
      return shell.openExternal('iina://weblink?' + q);
    },
  },
  vlc: {
    name: 'VLC',
    installed: () => !!findApp('VLC'),
    open: (url, title) =>
      new Promise((resolve, reject) => {
        const bin = path.join(findApp('VLC'), 'Contents', 'MacOS', 'VLC');
        const args = [url, '--meta-title=' + (title || 'Lumo'), '--no-video-title-show'];
        const p = spawn(bin, args, { detached: true, stdio: 'ignore' });
        p.on('error', reject);
        p.unref();
        setTimeout(resolve, 300);
      }),
  },
  infuse: {
    name: 'Infuse',
    installed: () => !!findApp('Infuse 7') || !!findApp('Infuse'),
    open: (url) => shell.openExternal('infuse://x-callback-url/play?url=' + encodeURIComponent(url)),
  },
  mpv: {
    name: 'mpv',
    installed: () => !!findMpv(),
    open: (url, title) =>
      new Promise((resolve, reject) => {
        const p = spawn(findMpv(), ['--force-window=immediate', '--force-media-title=' + (title || 'Lumo'), url], {
          detached: true,
          stdio: 'ignore',
        });
        p.on('error', reject);
        p.unref();
        setTimeout(resolve, 300);
      }),
  },
};
const AUTO_ORDER = ['iina', 'vlc', 'infuse', 'mpv'];

ipcMain.handle('lumo:players', () =>
  Object.entries(PLAYERS).map(([id, p]) => ({ id, name: p.name, installed: p.installed() })),
);

ipcMain.handle('lumo:openPlayer', async (_e, url, title, wanted) => {
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Невірне посилання на потік' };
  let id = wanted && PLAYERS[wanted] && PLAYERS[wanted].installed() ? wanted : null;
  if (wanted && !id) {
    // chosen player missing → fall back to auto, but say so
    id = AUTO_ORDER.find((k) => PLAYERS[k].installed());
    if (!id) return { ok: false, error: `${PLAYERS[wanted] ? PLAYERS[wanted].name : wanted} не встановлено. Встанови IINA або VLC.` };
  }
  if (!id) id = AUTO_ORDER.find((k) => PLAYERS[k].installed());
  if (!id) return { ok: false, error: 'Не знайдено плеєра. Встанови IINA (iina.io) або VLC.' };
  try {
    await PLAYERS[id].open(url, title);
    return { ok: true, used: PLAYERS[id].name };
  } catch (err) {
    return { ok: false, error: 'Не вдалося запустити ' + PLAYERS[id].name + ': ' + (err && err.message) };
  }
});

/* ---------------- lifecycle ---------------- */

app.setName('Lumo');
app.whenReady().then(() => {
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (!win) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
