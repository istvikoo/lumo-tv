// Lumo for macOS: Electron shell around the same web UI as the Android TV app.
const { app, BrowserWindow, ipcMain, net, shell, Menu } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const netModule = require('node:net');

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
    titleBarStyle: 'hiddenInset', // macOS; Windows keeps its own title bar
    trafficLightPosition: { x: 14, y: 8 },
    autoHideMenuBar: true, // Windows: no File / Edit bar over the app (Alt shows it)
    icon: process.platform === 'win32' ? path.join(__dirname, '..', 'build', 'icon.png') : undefined,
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

const MENU = {
  uk: ['Вигляд', 'Перезавантажити', 'Інструменти розробника', 'Звичайний розмір', 'Збільшити', 'Зменшити', 'На весь екран'],
  ru: ['Вид', 'Перезагрузить', 'Инструменты разработчика', 'Обычный размер', 'Увеличить', 'Уменьшить', 'На весь экран'],
  en: ['View', 'Reload', 'Developer Tools', 'Actual Size', 'Zoom In', 'Zoom Out', 'Full Screen'],
};

function buildMenu() {
  // the system's language: the setting in Lumo is not known here
  const m = MENU[app.getLocale().slice(0, 2)] || MENU.en;
  const template = [
    { role: 'appMenu' },
    { role: 'editMenu' },
    {
      label: m[0],
      submenu: [
        { role: 'reload', label: m[1] },
        { role: 'toggleDevTools', label: m[2] },
        { type: 'separator' },
        { role: 'resetZoom', label: m[3] },
        { role: 'zoomIn', label: m[4] },
        { role: 'zoomOut', label: m[5] },
        { type: 'separator' },
        { role: 'togglefullscreen', label: m[6] },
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

const MAC_PLAYERS = {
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
const MAC_ORDER = ['iina', 'vlc', 'infuse', 'mpv'];


/* Windows (0.30.0): players are .exe files in the usual places; the stream address goes as the first argument. */
const WIN = process.platform === 'win32';
const winDirs = () =>
  [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]
    .filter(Boolean);
const findExe = (...rel) => {
  for (const d of winDirs()) for (const r of rel) {
    const p = path.join(d, r);
    if (fs.existsSync(p)) return p;
  }
  return null;
};
const runDetached = (bin, args) =>
  new Promise((resolve, reject) => {
    const p = spawn(bin, args, { detached: true, stdio: 'ignore', windowsHide: false });
    p.on('error', reject);
    p.unref();
    setTimeout(resolve, 300);
  });
const WIN_PLAYERS = {
  vlc: {
    name: 'VLC',
    bin: () => findExe('VideoLAN\\VLC\\vlc.exe'),
    args: (url, title) => [url, '--meta-title=' + (title || 'Lumo'), '--no-video-title-show'],
  },
  potplayer: {
    name: 'PotPlayer',
    bin: () => findExe('DAUM\\PotPlayer\\PotPlayerMini64.exe', 'DAUM\\PotPlayer\\PotPlayerMini.exe', 'PotPlayer\\PotPlayerMini64.exe'),
    args: (url) => [url],
  },
  mpchc: {
    name: 'MPC-HC',
    bin: () => findExe('MPC-HC\\mpc-hc64.exe', 'MPC-HC\\mpc-hc.exe', 'K-Lite Codec Pack\\MPC-HC64\\mpc-hc64.exe'),
    args: (url) => [url],
  },
  mpcbe: {
    name: 'MPC-BE',
    bin: () => findExe('MPC-BE x64\\mpc-be64.exe', 'MPC-BE\\mpc-be.exe'),
    args: (url) => [url],
  },
  mpv: {
    name: 'mpv',
    bin: () =>
      findExe('mpv\\mpv.exe') ||
      [process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'scoop', 'apps', 'mpv', 'current', 'mpv.exe')].find((p) => p && fs.existsSync(p)) ||
      null,
    args: (url, title) => ['--force-window=immediate', '--force-media-title=' + (title || 'Lumo'), url],
  },
};
for (const p of Object.values(WIN_PLAYERS)) {
  p.installed = () => !!p.bin();
  p.open = (url, title) => runDetached(p.bin(), p.args(url, title));
}
const WIN_ORDER = ['vlc', 'potplayer', 'mpchc', 'mpcbe', 'mpv'];

const PLAYERS = WIN ? WIN_PLAYERS : MAC_PLAYERS;
const AUTO_ORDER = WIN ? WIN_ORDER : MAC_ORDER;
const SUGGEST = WIN ? 'VLC (videolan.org) або PotPlayer' : 'IINA (iina.io) або VLC';

ipcMain.handle('lumo:players', () =>
  Object.entries(PLAYERS).map(([id, p]) => ({ id, name: p.name, installed: p.installed() })),
);

ipcMain.handle('lumo:openPlayer', async (_e, url, title, wanted) => {
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Невірне посилання на потік' };
  let id = wanted && PLAYERS[wanted] && PLAYERS[wanted].installed() ? wanted : null;
  if (wanted && !id) {
    // chosen player missing → fall back to auto, but say so
    id = AUTO_ORDER.find((k) => PLAYERS[k].installed());
    if (!id) return { ok: false, error: `${PLAYERS[wanted] ? PLAYERS[wanted].name : wanted} не встановлено. Встанови ${SUGGEST}.` };
  }
  if (!id) id = AUTO_ORDER.find((k) => PLAYERS[k].installed());
  if (!id) return { ok: false, error: 'Не знайдено плеєра. Встанови ' + SUGGEST + '.' };
  try {
    await PLAYERS[id].open(url, title);
    return { ok: true, used: PLAYERS[id].name };
  } catch (err) {
    return { ok: false, error: 'Не вдалося запустити ' + PLAYERS[id].name + ': ' + (err && err.message) };
  }
});

/* ---------------- built-in ("local") TorrServer ---------------- */
// The official TorrServer MatriX build ships inside Lumo.app (Contents/Resources/torrserver)
// and runs as a child process bound to 127.0.0.1 only. Started on demand, stopped on quit.

const TS_FIRST_PORT = 18090; // not 8090, so it never clashes with a TorrServer the user runs himself
const ts = { proc: null, port: 0, version: '', error: '', starting: null, stopping: false };

function tsBinary() {
  const packed = path.join(process.resourcesPath || '', 'torrserver', 'TorrServer');
  if (app.isPackaged && fs.existsSync(packed)) return packed;
  return path.join(__dirname, '..', 'vendor', 'torrserver', 'darwin-arm64', 'TorrServer');
}

/** A TorrServer left over from a Lumo that crashed / was force-quit: stop it. */
function killStale(dir) {
  const pidFile = path.join(dir, 'lumo.pid');
  try {
    const pid = +fs.readFileSync(pidFile, 'utf8');
    if (pid > 0) {
      // only if that pid is really our bundled TorrServer
      const cmd = require('node:child_process').execFileSync('ps', ['-o', 'command=', '-p', String(pid)]).toString();
      if (cmd.includes('TorrServer') && cmd.includes(dir)) process.kill(pid, 'SIGKILL');
    }
  } catch {
    /* no pid file / process already gone */
  }
  try {
    fs.unlinkSync(pidFile);
  } catch {
    /* ignore */
  }
}

function portFree(port) {
  return new Promise((resolve) => {
    const srv = netModule.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function tsCall(pathName, body) {
  const res = await net.fetch(`http://127.0.0.1:${ts.port}${pathName}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

/** Cache size in MB; TorrServer keeps the rest of its settings in its own data dir. */
async function tsApplyCache(cacheMB) {
  if (!cacheMB) return;
  const sets = JSON.parse(await tsCall('/settings', { action: 'get' }));
  const want = cacheMB * 1024 * 1024;
  if (sets.CacheSize === want) return;
  sets.CacheSize = want;
  await tsCall('/settings', { action: 'set', sets });
}

function tsStatus() {
  const running = !!ts.proc && !!ts.port && !ts.starting;
  return {
    running,
    starting: !!ts.starting,
    url: running ? `http://127.0.0.1:${ts.port}` : '',
    port: ts.port,
    version: ts.version,
    error: ts.error,
  };
}

async function tsStart(cacheMB) {
  if (ts.proc && !ts.starting) {
    try {
      await tsApplyCache(cacheMB);
    } catch {
      /* keep running with the old cache size */
    }
    return tsStatus();
  }
  if (ts.starting) return ts.starting;
  ts.starting = (async () => {
    ts.error = '';
    const bin = tsBinary();
    if (!fs.existsSync(bin)) throw new Error('Вбудований TorrServer не знайдено: ' + bin);
    const dir = path.join(app.getPath('userData'), 'torrserver');
    fs.mkdirSync(dir, { recursive: true });
    killStale(dir);
    let port = TS_FIRST_PORT;
    for (let tries = 0; !(await portFree(port)); tries++) {
      if (tries === 0) await new Promise((r) => setTimeout(r, 500)); // a just-killed stale one frees the port
      else if (++port > TS_FIRST_PORT + 20) throw new Error('Немає вільного порту');
    }
    const proc = spawn(
      bin,
      ['--port', String(port), '--ip', '127.0.0.1', '--path', dir, '--logpath', path.join(dir, 'torrserver.log')],
      { stdio: 'ignore' },
    );
    ts.proc = proc;
    ts.port = port;
    try {
      fs.writeFileSync(path.join(dir, 'lumo.pid'), String(proc.pid));
    } catch {
      /* not critical */
    }
    ts.stopping = false;
    proc.on('error', (e) => (ts.error = 'Не вдалося запустити: ' + e.message));
    proc.on('exit', (code, signal) => {
      if (ts.proc === proc) {
        if (!ts.stopping) ts.error = `TorrServer зупинився (${signal || 'код ' + code})`;
        ts.proc = null;
        ts.port = 0;
        ts.version = '';
      }
    });
    // wait until it answers
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (!ts.proc) throw new Error(ts.error || 'TorrServer завершився одразу після запуску');
      try {
        ts.version = (await tsCall('/echo')).trim();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    if (!ts.version) {
      tsStop();
      throw new Error('TorrServer не відповів за 15 с');
    }
    try {
      await tsApplyCache(cacheMB);
    } catch {
      /* default cache is fine */
    }
  })()
    .catch((e) => {
      ts.error = e.message || String(e);
    })
    .then(() => {
      ts.starting = null;
      return tsStatus();
    });
  return ts.starting;
}

function tsStop() {
  const proc = ts.proc;
  if (!proc) return tsStatus();
  ts.stopping = true;
  ts.proc = null;
  ts.port = 0;
  ts.version = '';
  try {
    proc.kill('SIGTERM');
    setTimeout(() => {
      if (proc.exitCode === null) proc.kill('SIGKILL');
    }, 3000);
  } catch {
    /* already gone */
  }
  return tsStatus();
}

ipcMain.handle('lumo:tsLocal', async (_e, action, opts = {}) => {
  if (action === 'start') return tsStart(opts.cacheMB);
  if (action === 'stop') return tsStop();
  if (action === 'restart') {
    tsStop();
    await new Promise((r) => setTimeout(r, 800));
    return tsStart(opts.cacheMB);
  }
  return tsStatus();
});

app.on('before-quit', () => tsStop());

/* ---------------- lumo:// links ---------------- */

const pendingUrls = [];
function sendUrl(url) {
  if (win && !win.webContents.isLoading()) win.webContents.send('lumo:url', url);
  else pendingUrls.push(url);
}
app.on('open-url', (e, url) => {
  e.preventDefault();
  sendUrl(url);
  if (win) win.show();
});
ipcMain.on('lumo:url-ready', () => {
  while (pendingUrls.length) win.webContents.send('lumo:url', pendingUrls.shift());
});
app.setAsDefaultProtocolClient('lumo');

/* ---------------- in-app update (src/update.ts) ---------------- */

// Lumo-mac.zip from a GitHub release → unpack → after Lumo quits, a detached shell swaps
// Lumo.app (the old one is kept until the copy succeeds) and opens it again.
// Squirrel / electron-updater would need an Apple Developer ID signature; we are ad-hoc signed.
const run = (cmd, args) =>
  new Promise((resolve, reject) =>
    require('node:child_process').execFile(cmd, args, (err, _o, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve())),
  );

let updating = false;

/** Download a URL into a file, telling the page the percent. */
async function download(e, url, file) {
  const res = await net.fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(file);
  const reader = res.body.getReader();
  let done = 0;
  let last = -1;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    out.write(Buffer.from(value));
    done += value.length;
    const pct = total ? Math.floor((done * 100) / total) : 0;
    if (pct !== last) e.sender.send('lumo:update-progress', (last = pct));
  }
  await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  if (total && done !== total) throw new Error('файл обірвався');
}

/**
 * Windows (0.30.0): Lumo-Setup.exe from the release, run silently over the installed one (NSIS one-click,
 * per user: no admin), `--force-run` starts Lumo again when it is done. The installer closes Lumo itself.
 */
async function updateWindows(e, url) {
  updating = true;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-update-'));
  try {
    const exe = path.join(tmp, 'Lumo-Setup.exe');
    await download(e, url, exe);
    spawn(exe, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.quit(), 500);
    return { ok: true };
  } catch (err) {
    updating = false;
    fs.rmSync(tmp, { recursive: true, force: true });
    return { error: 'Не вдалося оновити: ' + (err && err.message) };
  }
}

ipcMain.handle('lumo:update', async (e, url) => {
  if (updating) return { error: 'Оновлення вже завантажується' };
  if (!app.isPackaged) return { error: 'Оновлення працює лише у зібраному Lumo.app' };
  if (!/^https:\/\/github\.com\//.test(url)) return { error: 'Невідоме посилання на оновлення' };
  if (WIN) return updateWindows(e, url);
  const appPath = path.resolve(process.execPath, '../../..');
  if (!appPath.endsWith('.app')) return { error: 'Не знайдено Lumo.app' };
  try {
    fs.accessSync(path.dirname(appPath), fs.constants.W_OK);
  } catch {
    return { error: 'Немає права змінювати ' + path.dirname(appPath) };
  }
  updating = true;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-update-'));
  try {
    const res = await net.fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const total = Number(res.headers.get('content-length')) || 0;
    const zip = path.join(tmp, 'Lumo-mac.zip');
    const out = fs.createWriteStream(zip);
    const reader = res.body.getReader();
    let done = 0;
    let last = -1;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      out.write(Buffer.from(value));
      done += value.length;
      const pct = total ? Math.floor((done * 100) / total) : 0;
      if (pct !== last) e.sender.send('lumo:update-progress', (last = pct));
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    if (total && done !== total) throw new Error('файл обірвався');
    const unpacked = path.join(tmp, 'x');
    await run('ditto', ['-x', '-k', zip, unpacked]);
    const fresh = path.join(unpacked, 'Lumo.app');
    if (!fs.existsSync(path.join(fresh, 'Contents/MacOS'))) throw new Error('в архіві немає Lumo.app');
    await run('xattr', ['-cr', fresh]);
    await run('codesign', ['--verify', '--deep', '--strict', fresh]);
    const script =
      'while kill -0 "$PID" 2>/dev/null; do sleep 0.3; done; ' +
      'rm -rf "$OLD"; mv "$APP" "$OLD" && if ditto "$NEW" "$APP"; then rm -rf "$OLD"; else rm -rf "$APP"; mv "$OLD" "$APP"; fi; ' +
      'open "$APP"; rm -rf "$TMP"';
    spawn('/bin/sh', ['-c', script], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, PID: String(process.pid), APP: appPath, OLD: appPath + '.old', NEW: fresh, TMP: tmp },
    }).unref();
    setTimeout(() => app.quit(), 300);
    return { ok: true };
  } catch (err) {
    updating = false;
    fs.rmSync(tmp, { recursive: true, force: true });
    return { error: 'Не вдалося оновити: ' + (err && err.message) };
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
