// Lumo for macOS: Electron shell around the same web UI as the Android TV app.
const { app, BrowserWindow, ipcMain, net, powerMonitor, shell, Menu } = require('electron');
app.setName('Lumo');
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

require('./proxy.cjs').install(require('electron'));
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const netModule = require('node:net');

const WIN = process.platform === 'win32';
const DEV_URL = process.env.LUMO_DEV_URL; // e.g. http://localhost:5173 for live reload

/* ---------------- window ---------------- */

// Only the Lumo-specific digest leaves the main process.
ipcMain.handle('lumo:statsCode', async () => {
  const exec = require('node:util').promisify(require('node:child_process').execFile);
  const { stdout } = WIN
    ? await exec(path.join(process.env.SystemRoot, 'System32', 'reg.exe'),
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], { windowsHide: true })
    : await exec('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']);
  const id = (WIN ? /MachineGuid\s+REG_SZ\s+([\da-f-]+)/i : /"IOPlatformUUID"\s*=\s*"([\da-f-]+)"/i).exec(stdout)?.[1];
  if (!id) throw new Error('Device code unavailable');
  const hash = require('node:crypto').createHash('sha256').update('lumo|' + id.toLowerCase()).digest();
  const bits = hash.readUIntBE(0, 5);
  return Array.from({ length: 8 }, (_, i) =>
    '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[Math.floor(bits / 32 ** (7 - i)) % 32]).join('');
});

let win = null;
let linksReady = false;

function showWindow() {
  if (!win) {
    if (app.isReady()) createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

let firstWindow = true;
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
  // after an update while the Mac was idle: do not cover what is on the screen
  const quiet = firstWindow && process.argv.includes('--lumo-background');
  firstWindow = false;
  win.once('ready-to-show', () => quiet ? win.showInactive() : win.show());
  win.webContents.on('did-navigate', () => { linksReady = film = false; });
  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  // never navigate away from the app; open external links in the browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (DEV_URL && url.startsWith(DEV_URL)) return;
    // only its own page again (a reload): another local file would get the preload bridge
    if (url !== win.webContents.getURL()) e.preventDefault();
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

const requests = new Map();
ipcMain.on('lumo:cancelFetch', (event, id) => requests.get(event.sender.id + ':' + id)?.abort());
ipcMain.handle('lumo:fetch', async (event, url, init) => {
  if (!/^https?:\/\//i.test(url)) return { status: 0, text: '', error: 'bad-url' };
  const ctrl = new AbortController();
  const key = init.id && event.sender.id + ':' + init.id;
  if (key) requests.set(key, ctrl);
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
    if (key && requests.get(key) === ctrl) requests.delete(key);
    clearTimeout(timer);
  }
});

/* ---------------- external players ---------------- */

const { PLAYERS, AUTO_ORDER, SUGGEST } = require('./players.cjs');

ipcMain.handle('lumo:players', () =>
  Object.entries(PLAYERS).map(([id, p]) => ({ id, name: p.name, installed: p.installed() })),
);

/**
 * `from` (ms): where to start; 0 = from the beginning, undefined = up to the player.
 * `watch` in the answer: the player will tell where it was stopped — 'lumo:play' messages with this id,
 * { progress } while it plays and { result } once at the end.
 */
let plays = 0;
const embedded = new Map();
ipcMain.on('lumo:cancelPlayer', (e, id) => {
  if (e.sender === win?.webContents) embedded.get(id)?.stop();
});
ipcMain.on('lumo:playerStats', (e, id, ...values) => {
  if (e.sender === win?.webContents) embedded.get(id)?.stats(...values);
});
ipcMain.on('lumo:playerEpisodes', (e, id, menu) => {
  if (e.sender === win?.webContents) embedded.get(id)?.episodes(menu);
});
// A film fills the display from its loading screen on. Afterwards the window is as it was.
// Between episodes nothing changes, so leaving fullscreen by hand lasts until the player is closed.
let film = false, wasFullscreen = false;
let moving = null, moved = Promise.resolve(false);
/** Resolves when the window has stopped: true = it was moving. */
ipcMain.handle('lumo:filmScreen', (e, on) => {
  if (!['darwin', 'win32'].includes(process.platform) || e.sender !== win?.webContents) return false;
  if (film === !!on) return moved;
  film = !!on;
  if (film) wasFullscreen = win.isFullScreen();
  const to = film || wasFullscreen;
  if (!moving && win.isFullScreen() === to) moved = Promise.resolve(false);
  else {
    const mine = moving = moved = new Promise(done => {
      win.once(to ? 'enter-full-screen' : 'leave-full-screen', () => done(true));
      setTimeout(done, 2000, true); // the page must not stay dark
    });
    mine.then(() => { if (moving === mine) moving = null; });
  }
  // Electron queues this if the window is still on its way to fullscreen.
  win.setFullScreen(to);
  return moved;
});
ipcMain.handle('lumo:warmIndex', (e, url, fileBytes, start) => {
  if (e.sender === win?.webContents && PLAYERS.lumo?.warmIndex) return PLAYERS.lumo.warmIndex(url, fileBytes, start);
});
ipcMain.handle('lumo:openPlayer', async (e, url, title, wanted, from, tracks) => {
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
    const watch = ++plays;
    const tell = (msg) => !e.sender.isDestroyed() && e.sender.send('lumo:play', { id: watch, ...msg });
    const start = Number.isFinite(from) && from >= 0 ? from : undefined;
    const { done, stop, stats, episodes } = await PLAYERS[id].open(url, title, start, (progress, state) => tell({ progress, state }), win,
      (loading) => tell({ loading }), tracks, () => tell({ requestStats: true }));
    if (stop) {
      embedded.set(watch, { stop, stats, episodes });
      done.then(() => embedded.delete(watch));
    }
    if (done) done.then((result) => tell({ result }), () => tell({ result: null }));
    return { ok: true, embedded: !!stop, used: PLAYERS[id].name, ...(done ? { watch } : {}) };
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
  if (win && linksReady) win.webContents.send('lumo:url', url);
  else pendingUrls.push(url);
}
app.on('open-url', (e, url) => {
  e.preventDefault();
  sendUrl(url);
  showWindow();
});
// Windows passes protocol links on the command line, including on a second launch.
function readLaunchUrl(argv) {
  const url = argv.find(arg => /^lumo:\/\//i.test(arg));
  if (url) sendUrl(url);
}
if (WIN) readLaunchUrl(process.argv);
app.on('second-instance', (_event, argv) => {
  showWindow();
  readLaunchUrl(argv);
});
ipcMain.on('lumo:url-ready', (event) => {
  if (!win || event.sender !== win.webContents) return;
  linksReady = true;
  while (pendingUrls.length) win.webContents.send('lumo:url', pendingUrls.shift());
});
app.setAsDefaultProtocolClient('lumo');

/* ---------------- in-app update (src/update.ts) ---------------- */

// Mac: Lumo-mac.zip from a GitHub release is unpacked and checked next to Lumo.app while Lumo runs.
// The apps are swapped when Lumo quits (swap.cjs): by the user, by the button, or while the Mac is idle.
// Squirrel / electron-updater would need an Apple Developer ID signature; we are ad-hoc signed.
const run = (cmd, args) =>
  new Promise((resolve, reject) =>
    require('node:child_process').execFile(cmd, args, (err, _o, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve())),
  );

const downloadFile = require('./download.cjs');
const { releaseDigest, verifyFile } = require('./release-check.cjs');

async function download(url, file, progress) {
  const digest = await releaseDigest(url, WIN ? 'Lumo-Setup.exe' : 'Lumo-mac.zip',
    app.getVersion(), (address, options) => net.fetch(address, options));
  await downloadFile(url, file, progress);
  await verifyFile(file, digest);
}

const swap = require('./swap.cjs');
const winUpdate = require('./win-update.cjs');
let winCleanup;
let updating = false;
let staging = null; // the promise of a running stage()
let staged = null; // { url, app, fresh, open }: ready to replace Lumo.app

async function stage(url, appPath, onProgress) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-update-'));
  // same volume as Lumo.app: the swap is a rename
  const fresh = path.join(path.dirname(appPath), '.Lumo-update.app');
  try {
    const file = path.join(tmp, 'Lumo-mac.zip');
    await download(url, file, onProgress);
    const unpacked = path.join(tmp, 'x');
    await run('ditto', ['-x', '-k', file, unpacked]);
    const app = path.join(unpacked, 'Lumo.app');
    if (!fs.existsSync(path.join(app, 'Contents/MacOS'))) throw new Error('в архіві немає Lumo.app');
    staged = null;
    await fs.promises.rm(fresh, { recursive: true, force: true });
    await run('ditto', [app, fresh]);
    await run('xattr', ['-cr', fresh]);
    await run('codesign', ['--verify', '--deep', '--strict', fresh]);
    staged = { url, app: appPath, fresh, open: '' };
  } catch (err) {
    await fs.promises.rm(fresh, { recursive: true, force: true }).catch(() => {});
    throw err;
  } finally {
    await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

app.on('will-quit', () => {
  if (staged) swap(process.pid, staged.app, staged.fresh, staged.open).unref();
});

/** `quiet` (Mac): only get it ready, Lumo keeps running. */
ipcMain.handle('lumo:update', async (e, url, quiet) => {
  if (updating) return { error: 'Оновлення вже завантажується' };
  if (!app.isPackaged) return { error: 'Оновлення працює лише у зібраному Lumo.app' };
  if (!/^https:\/\/github\.com\//.test(url)) return { error: 'Невідоме посилання на оновлення' };
  // on a Mac the window can be closed during the download
  const onProgress = pct => !e.sender.isDestroyed() && e.sender.send('lumo:update-progress', pct);
  if (!WIN) {
    const appPath = path.resolve(process.execPath, '../../..');
    if (!appPath.endsWith('.app')) return { error: 'Не знайдено Lumo.app' };
    try {
      fs.accessSync(path.dirname(appPath), fs.constants.W_OK);
    } catch {
      return { error: 'Немає права змінювати ' + path.dirname(appPath) };
    }
    try {
      if (staged?.url !== url) await (staging ??= stage(url, appPath, onProgress).finally(() => { staging = null; }));
      if (staged?.url !== url) throw new Error('Оновлення вже завантажується');
      if (!quiet) {
        staged.open = 'front';
        setTimeout(() => app.quit(), 300);
      }
      return { ok: true };
    } catch (err) {
      return { error: 'Не вдалося оновити: ' + (err && err.message) };
    }
  }
  updating = true;
  try {
    await winCleanup;
    // NSIS closes Lumo and restarts it after installation.
    await winUpdate.install(app.getPath('userData'), file => download(url, file, onProgress));
    setTimeout(() => app.quit(), 500);
    return { ok: true };
  } catch (err) {
    updating = false;
    return { error: 'Не вдалося оновити: ' + (err && err.message) };
  }
});

// The page asks while nothing plays. An external player may still read from the built-in TorrServer.
ipcMain.on('lumo:updateIdle', () => {
  if (!staged || ts.proc || embedded.size || powerMonitor.getSystemIdleTime() < 5 * 60) return;
  staged.open = 'back';
  app.quit();
});

/* ---------------- lifecycle ---------------- */

app.whenReady().then(() => {
  if (WIN && app.isPackaged) winCleanup = winUpdate.cleanup(app.getPath('userData')).catch(() => {});
  buildMenu();
  if (!win) createWindow();
  app.on('activate', showWindow);
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || (staged && !ts.proc)) app.quit();
});
