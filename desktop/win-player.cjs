const { app, BaseWindow, BrowserWindow, ipcMain, powerSaveBlocker } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const mpv = require('./win-mpv.cjs');
const newJournal = require('./journal.cjs');
const { warmIndex } = require('./mac-player.cjs'); // portable HTTP range prefetch

// Chromium's DirectComposition surface otherwise obscures the child HWND
// even while mpv reports successful presentation. Set before Electron is ready.
app.commandLine.appendSwitch('disable-direct-composition');

const writable = new Set(['pause', 'mute', 'volume', 'speed', 'aid', 'sid', 'sub-delay', 'audio-delay',
  'sub-scale', 'sub-border-style', 'sub-pos', 'sub-color', 'sub-back-color']);
const missing = Array(7).fill(-1);
let active;

function audioPreference(series, list, selected) {
  if (!Number.isSafeInteger(series) || !series || !list) return;
  const file = path.join(app.getPath('userData'), 'win-audio.json');
  let prefs = {};
  try { prefs = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first use */ }
  const audio = list.filter(t => t.type === 'audio');
  if (selected === undefined) {
    const saved = prefs?.[series];
    if (!saved) return;
    const matches = audio.filter(t => t.lang === saved.lang);
    return (matches.find(t => t.title && t.title === saved.title) || matches[saved.index])?.id;
  }
  const track = audio.find(t => t.id === Number(selected));
  if (!track) return;
  const { lang, title } = track;
  const index = audio.filter(t => t.lang === lang).indexOf(track);
  try { fs.writeFileSync(file, JSON.stringify({ ...prefs, [series]: { lang, title, index } })); } catch { /* optional */ }
}

async function open(url, title, from = 0, progress, win, loading = () => {}, tracks = {}, requestStats = () => {}) {
  active?.();
  const started = Date.now(), journal = newJournal();
  const fullscreen = win.isFullScreen();
  // Keep the catalogue alive under a native video surface. The transparent
  // owned window keeps HTML controls above Direct3D without copying frames.
  const options = { ...win.getContentBounds(), show: false, frame: false, skipTaskbar: true,
    // Windows 11 otherwise paints a one-pixel border and exposes the catalogue at the corners.
    thickFrame: false, roundedCorners: false, resizable: false, hasShadow: false,
    fullscreenable: false, title: 'Lumo' };
  const host = new BaseWindow({ ...options, parent: win, focusable: false, backgroundColor: '#000000' });
  const ui = new BrowserWindow({ ...options, parent: host, transparent: true,
    webPreferences: { preload: path.join(__dirname, 'win-preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ui.webContents.on('will-navigate', e => e.preventDefault());
  let resolve;
  const done = new Promise(r => { resolve = r; });
  const props = {};
  let ended = false, shown = false, loaded = false, ready = false, webReady = false, awake, last, drag;
  let menuOpened = false, prepareNext = false, visible = false, hdr = 'auto';
  let metrics = missing, expires = 0, asked = 0, useful = -1, received = 0;
  let firstMs = 0, stalls = 0, stallMs = 0, stallAt = 0, seeks = 0, lastSeekMs = 0, seekAt = 0;
  let began = started, since = started, high = -1, target, kept, eofAt = 0;
  let sampled = 0, slow = 0, expanded = false, limit = 32;
  journal.note('start', started, from);
  function stats(...values) {
    metrics = missing.map((_, i) => Number.isFinite(values[i]) && values[i] >= 0 ? values[i] : -1);
    expires = Date.now() + 8000;
    if (Number.isFinite(values[7])) {
      if (useful >= 0 && values[7] > useful) received = Date.now();
      useful = values[7];
    }
  }
  const alive = () => Date.now() - received < 20000;
  function align() {
    if (ended || win.isMinimized()) return;
    const bounds = win.getContentBounds();
    host.setBounds(bounds);
    ui.setBounds(bounds);
  }
  function focus() {
    if (shown && !ended && !win.isMinimized()) ui.focus();
  }
  function restore() {
    align();
    if (shown && !ended) {
      host.showInactive();
      ui.show();
    }
  }
  const listeners = { resize: align, move: align, focus, restore, 'enter-full-screen': align,
    'leave-full-screen': align, close: stop, closed: stop };
  for (const [event, fn] of Object.entries(listeners)) win.on(event, fn);
  function keepAwake(on) {
    if (on && awake === undefined) awake = powerSaveBlocker.start('prevent-display-sleep');
    if (!on && awake !== undefined) {
      powerSaveBlocker.stop(awake);
      awake = undefined;
    }
  }
  function finish(endBy, episodeName) {
    if (ended) return;
    ended = true;
    active = undefined;
    clearInterval(timer);
    keepAwake(false);
    ipcMain.removeListener('player:action', action);
    for (const [event, fn] of Object.entries(listeners)) win.removeListener(event, fn);
    engine.close();
    if (!ui.isDestroyed()) ui.destroy();
    if (!host.isDestroyed()) host.destroy();
    if (!win.isDestroyed()) {
      if (win.isFullScreen() !== fullscreen) win.setFullScreen(fullscreen);
      if (shown && !win.isMinimized()) win.focus();
    }
    resolve({ code: last ? -1 : 4, ...last, endBy, episodeName, journal: journal.text(Date.now()) });
  }
  function stop() { finish(); }
  function fail() { finish('error'); }
  function set(key, value) { engine.command('set_property', key, value); }
  function load(ms) {
    began = Date.now();
    ready = loaded = false;
    eofAt = 0;
    props['eof-reached'] = false;
    engine.command('loadfile', url, 'replace', -1, { start: String(ms / 1000) });
  }
  function recover() {
    if (!alive() || Date.now() - began < 10000) return fail();
    kept ??= { aid: props.aid, sid: props.sid };
    load(target != null ? target * 1000 : last?.position ?? from);
  }
  let restoredAudio = false;
  function event(msg) {
    if (msg.event === 'property-change') {
      props[msg.name] = msg.data;
      // Track metadata can arrive after playback-restart.
      if (msg.name === 'track-list' && loaded && !restoredAudio && msg.data?.some(t => t.type === 'audio')) {
        restoredAudio = true;
        const aid = audioPreference(tracks.series, msg.data);
        if (aid) set('aid', aid);
      }
    }
    if (msg.event === 'file-loaded') loaded = true;
    if (msg.event === 'playback-restart' && loaded) {
      if (!ready) {
        const aid = kept?.aid ?? (restoredAudio ? undefined : audioPreference(tracks.series, props['track-list']));
        restoredAudio ||= !!props['track-list']?.some(t => t.type === 'audio');
        if (aid) set('aid', aid);
        if (kept?.sid != null) set('sid', kept.sid);
        kept = undefined;
      }
      ready = true;
      target = undefined;
      if (seekAt) lastSeekMs = Date.now() - seekAt;
      seekAt = 0;
    }
    if (msg.event === 'end-file' && msg.reason !== 'stop') recover();
  }
  function action(e, name, value, completed) {
    if (ended || e.sender !== ui.webContents) return;
    switch (name) {
      case 'close': return stop();
      case 'complete': return finish('playback_completion');
      case 'episode':
        if (tracks.episodes?.labels.includes(value)) finish(completed ? 'playback_completion' : undefined, value);
        break;
      case 'menu': menuOpened = !!value; break;
      case 'stats': visible = !!value; break;
      case 'prepare': prepareNext = true; break;
      case 'fullscreen': win.setFullScreen(!win.isFullScreen()); break;
      case 'minimize': win.minimize(); break;
      case 'drag':
        if (!win.isMaximized() && !win.isFullScreen() && Array.isArray(value) && value.every(Number.isFinite)) {
          drag ??= win.getPosition();
          win.setPosition(Math.round(drag[0] + value[0]), Math.round(drag[1] + value[1]));
        }
        break;
      case 'dragEnd': drag = undefined; break;
      case 'hdr':
        if (!['hdr', 'sdr', 'auto'].includes(value)) break;
        hdr = value;
        set('target-colorspace-hint', hdr === 'sdr' ? 'no' : hdr === 'hdr' ? 'yes' : 'auto');
        set('target-prim', hdr === 'sdr' ? 'bt.709' : hdr === 'hdr' ? 'bt.2020' : 'auto');
        set('target-trc', hdr === 'sdr' ? 'srgb' : hdr === 'hdr' ? 'pq' : 'auto');
        break;
      case 'set': {
        if (!Array.isArray(value) || !writable.has(value[0])) break;
        const [key, val] = value;
        if (!['string', 'number', 'boolean'].includes(typeof val)) break;
        if (key === 'aid') audioPreference(tracks.series, props['track-list'], val);
        set(key, val);
        break;
      }
      case 'seek':
        if (!Number.isFinite(value)) break;
        target = Math.max(0, Math.min(value, props.duration || Infinity));
        seekAt = since = Date.now();
        high = -1;
        seeks++;
        journal.note('seek', seekAt, target * 1000);
        engine.command('seek', target, 'absolute+exact');
        break;
    }
  }

  function adapt(now) {
    if (now - sampled < 1000 || !props.duration || !props['file-size']) return;
    sampled = now;
    const rate = props['file-size'] / props.duration;
    const low = !props.pause && !props.seeking && props.duration - props['time-pos'] > 36 &&
      props['demuxer-cache-duration'] < 8 && props['cache-speed'] < 1.25 * rate;
    slow = low ? slow + 1 : 0;
    expanded ||= slow >= 2;
    const size = Math.max(32, Math.min(192, Math.ceil(rate * (expanded ? 60 : 36) / 1048576)));
    if (limit !== size) set('demuxer-max-bytes', (limit = size) * 1048576);
  }
  function tick() {
    const now = Date.now();
    if (ready && webReady && !shown) {
      if (props['track-list'] && !props['track-list'].some(t => t.type === 'video' && !t.albumart)) return fail();
      shown = true;
      firstMs = now - started;
      align();
      host.showInactive();
      ui.show();
      loading({ ready: true, percent: 100 });
    } else if (!shown) loading({ ready: false, percent: props['cache-buffering-state'] ?? -1 });
    const waiting = !ready || !!seekAt || !!props.seeking || !!props['paused-for-cache'];
    const playing = shown && !waiting && !props.pause && !props['eof-reached'];
    const kind = !shown ? 'start' : seekAt || props.seeking ? 'seek' : waiting ? 'stall' : '';
    if (kind === 'stall') {
      if (!stallAt) { stallAt = now; stalls++; }
    } else if (stallAt) {
      stallMs += now - stallAt;
      stallAt = 0;
    }
    const current = now < expires ? metrics : missing;
    journal.note(kind, now, target != null ? target * 1000 : last?.position ?? from, props['cache-speed'], current[0], current[6]);
    keepAwake(playing || waiting);
    if ((visible || playing || waiting) && now - asked >= (visible || waiting ? 2000 : 6000)) {
      asked = now;
      requestStats();
    }
    const ahead = props['demuxer-cache-time'] ?? -1;
    if (!waiting || (shown && props.pause) || ahead > high) {
      since = now;
      high = ahead;
    }
    if (now - since > (alive() ? 300000 : 60000)) return fail();
    if (!shown) return;
    if (ready && !seekAt && props.duration > 0 && Number.isFinite(props['time-pos'])) {
      last = { position: Math.round(props['time-pos'] * 1000), duration: Math.round(props.duration * 1000) };
    }
    if (last) progress(last, { menuOpened, playing, prepareNext });
    if (ended) return;
    if (ready && props['eof-reached'] && !waiting) {
      if (last && last.duration - last.position > Math.min(60000, Math.max(2000, last.duration * 0.02))) return recover();
      eofAt ||= now;
      if (!tracks.episodes || now - eofAt > 30000) return finish('playback_completion');
    } else eofAt = 0;
    adapt(now);
    const output = ['pq', 'hlg'].includes(props['video-target-params']?.gamma) ? 'HDR' : 'SDR';
    ui.webContents.send('player:state', { title, tracks, props: { ...props, 'eof-reached': !!eofAt }, metrics: current, firstMs, stalls,
      stallMs: stallMs + (stallAt ? now - stallAt : 0), seeks, lastSeekMs, expanded, fullscreen: win.isFullScreen(),
      hdr, output, waiting });
  }
  const engine = mpv.start(host, () => load(from), event, fail);
  const timer = setInterval(tick, 150);
  active = stop;
  ui.on('closed', stop);
  host.on('closed', stop);
  ui.webContents.on('render-process-gone', fail);
  ipcMain.on('player:action', action);
  ui.loadFile(path.join(__dirname, 'win-controls.html')).then(() => { webReady = true; }, fail);
  return { done, stop, stats, episodes(menu) { tracks.episodes = menu; } };
}

module.exports = {
  name: 'Lumo Player (Beta)',
  installed: () => process.platform === 'win32' && fs.existsSync(mpv.bin),
  open, warmIndex,
};
