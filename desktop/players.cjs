// External players of this computer: finding them, starting a stream at a place, and (IINA, VLC, mpv)
// learning where it was stopped — see watch.cjs.
// open(url, title, from, progress): `from` in ms (0 = from the beginning, undefined = not told) →
//   { done?: Promise<answer> }; no `done` = this player never answers.
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { socketPath, watchMpv, vlcAccess, watchVlc } = require('./watch.cjs');

/** Started apart from Lumo, so it goes on playing if Lumo is closed. */
const run = (bin, args) =>
  new Promise((resolve, reject) => {
    const p = spawn(bin, args, { detached: true, stdio: 'ignore', windowsHide: false });
    let gone = false;
    p.on('exit', () => (gone = true));
    p.on('error', reject);
    p.unref();
    setTimeout(() => resolve(() => gone), 300);
  });

const seconds = (ms) => String(Math.round(ms / 1000));

/** mpv's own options, also taken by IINA. A start that is told wins over the place the player remembers. */
const mpvOptions = (title, from, sock) => [
  'force-media-title=' + (title || 'Lumo'),
  'input-ipc-server=' + sock,
  ...(from === undefined ? [] : ['start=' + seconds(from), 'resume-playback=no']),
];

async function openMpv(bin, url, title, from, progress) {
  const sock = socketPath();
  const gone = await run(bin, ['--force-window=immediate', ...mpvOptions(title, from, sock).map((x) => '--' + x), url]);
  return { done: watchMpv(sock, progress, gone) };
}

async function openVlc(bin, url, title, from, progress) {
  const access = await vlcAccess();
  const gone = await run(bin, [
    url,
    '--meta-title=' + (title || 'Lumo'),
    '--no-video-title-show',
    ...(from === undefined ? [] : ['--start-time=' + seconds(from)]),
    ...access.args,
  ]);
  return { done: watchVlc(access, progress, gone) };
}

/* Mac */
const APP_DIRS = ['/Applications', path.join(os.homedir(), 'Applications')];
const findApp = (name) => APP_DIRS.map((d) => path.join(d, name + '.app')).find((p) => fs.existsSync(p));
const inApp = (name, bin) => path.join(findApp(name), 'Contents', 'MacOS', bin);
const MPV_BINS = ['/opt/homebrew/bin/mpv', '/usr/local/bin/mpv'];
const findMpv = () => (findApp('mpv') ? inApp('mpv', 'mpv') : MPV_BINS.find((p) => fs.existsSync(p)));
const openUrl = (url) => new Promise((resolve, reject) => execFile('/usr/bin/open', [url], (err) => (err ? reject(err) : resolve())));

const MAC_PLAYERS = {
  // Opt in only. Keep the existing automatic selection order.
  ...(process.platform === 'darwin' ? { lumo: require('./mac-player.cjs') } : {}),
  iina: {
    name: 'IINA',
    installed: () => !!findApp('IINA'),
    // its command line, not iina:// links: those refuse the socket. A running IINA gets a second copy.
    open: async (url, title, from, progress) => {
      const sock = socketPath();
      const args = ['--no-stdin', url, ...mpvOptions(title, from, sock).map((x) => '--mpv-' + x)];
      await new Promise((resolve, reject) => execFile(inApp('IINA', 'iina-cli'), args, { timeout: 15000 }, (err) => (err ? reject(err) : resolve())));
      return { done: watchMpv(sock, progress) };
    },
  },
  vlc: {
    name: 'VLC',
    installed: () => !!findApp('VLC'),
    open: (url, title, from, progress) => openVlc(inApp('VLC', 'VLC'), url, title, from, progress),
  },
  infuse: {
    name: 'Infuse',
    installed: () => !!findApp('Infuse 7') || !!findApp('Infuse'),
    open: async (url) => {
      await openUrl('infuse://x-callback-url/play?url=' + encodeURIComponent(url));
      return {};
    },
  },
  mpv: {
    name: 'mpv',
    installed: () => !!findMpv(),
    open: (url, title, from, progress) => openMpv(findMpv(), url, title, from, progress),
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
/** These can be told where to start, but don't say where they were stopped. */
const silent = (bin, startArgs) => async (url, title, from) => {
  await run(bin(), [url, ...(from ? startArgs(from) : [])]);
  return {};
};
const WIN_PLAYERS = {
  vlc: {
    name: 'VLC',
    bin: () => findExe('VideoLAN\\VLC\\vlc.exe'),
    open: (url, title, from, progress) => openVlc(WIN_PLAYERS.vlc.bin(), url, title, from, progress),
  },
  potplayer: {
    name: 'PotPlayer',
    bin: () => findExe('DAUM\\PotPlayer\\PotPlayerMini64.exe', 'DAUM\\PotPlayer\\PotPlayerMini.exe', 'PotPlayer\\PotPlayerMini64.exe'),
    open: silent(() => WIN_PLAYERS.potplayer.bin(), (ms) => ['/seek=' + new Date(ms).toISOString().slice(11, 19)]),
  },
  mpchc: {
    name: 'MPC-HC',
    bin: () => findExe('MPC-HC\\mpc-hc64.exe', 'MPC-HC\\mpc-hc.exe', 'K-Lite Codec Pack\\MPC-HC64\\mpc-hc64.exe'),
    open: silent(() => WIN_PLAYERS.mpchc.bin(), (ms) => ['/start', String(ms)]),
  },
  mpcbe: {
    name: 'MPC-BE',
    bin: () => findExe('MPC-BE x64\\mpc-be64.exe', 'MPC-BE\\mpc-be.exe'),
    open: silent(() => WIN_PLAYERS.mpcbe.bin(), (ms) => ['/start', String(ms)]),
  },
  mpv: {
    name: 'mpv',
    bin: () =>
      findExe('mpv\\mpv.exe') ||
      [process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'scoop', 'apps', 'mpv', 'current', 'mpv.exe')].find((p) => p && fs.existsSync(p)) ||
      null,
    open: (url, title, from, progress) => openMpv(WIN_PLAYERS.mpv.bin(), url, title, from, progress),
  },
};
for (const p of Object.values(WIN_PLAYERS)) p.installed = () => !!p.bin();
const WIN_ORDER = ['vlc', 'potplayer', 'mpchc', 'mpcbe', 'mpv'];

module.exports = {
  PLAYERS: WIN ? { lumo: require('./win-player.cjs'), ...WIN_PLAYERS } : MAC_PLAYERS,
  AUTO_ORDER: WIN ? WIN_ORDER : MAC_ORDER,
  SUGGEST: WIN ? 'VLC (videolan.org) або PotPlayer' : 'IINA (iina.io) або VLC',
};
