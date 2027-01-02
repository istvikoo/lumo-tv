const { app, BaseWindow, BrowserWindow, ipcMain, powerSaveBlocker } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const preferences = require('./win-preferences.cjs');
const replay = require('./replay.cjs');
const mpv = require('./win-mpv.cjs');
const newJournal = require('./journal.cjs');
const { warmIndex } = require('./mac-player.cjs'); // portable HTTP range prefetch

// Chromium's DirectComposition surface otherwise obscures the child HWND
// even while mpv reports successful presentation. Set before Electron is ready.
app.commandLine.appendSwitch('disable-direct-composition');

const writable = new Set(['pause', 'mute', 'volume', 'speed', 'aid', 'sid', 'sub-delay', 'audio-delay',
  'sub-scale', 'sub-border-style', 'sub-pos', 'sub-color', 'sub-back-color']);
const missing = Array(7).fill(-1);
const MIB = 1048576;
let active, continuation;

async function open(url, title, from = 0, progress, win, loading = () => {}, tracks = {}, requestStats = () => {}) {
  active?.();
  const started = Date.now(), journal = newJournal();
  const prefs = preferences(app.getPath('userData'), tracks.series, tracks.trackLanguage);
  let speed = continuation && continuation.series === tracks.series ? continuation.speed : 1;
  continuation = undefined;
  let local;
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
  // The controls receive a snapshot on load, then only changed mpv properties.
  let changes = {}, sendTracks = true;
  let ended = false, shown = false, readyAt = 0, loaded = false, ready = false, webReady = false, awake, last, drag;
  let menuOpened = false, prepareNext = false, visible = false, hdr = 'auto';
  let metrics = missing, expires = 0, asked = 0, useful = -1, received = 0;
  let firstMs = 0, stalls = 0, stallMs = 0, stallAt = 0, seeks = 0, lastSeekMs = 0, seekAt = 0;
  let began = started, since = started, high = -1, target, kept, eofAt = 0;
  let sampled = 0, slow = 0, expanded = false, limit = 32;
  let switchUntil = 0, waitSeconds = 1, interrupted = false;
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
    local?.close();
    prefs.flush();
    if (episodeName && tracks.series) continuation = { series: tracks.series, speed };
    if (!ui.isDestroyed()) ui.destroy();
    if (!host.isDestroyed()) host.destroy();
    if (shown && !win.isDestroyed() && !win.isMinimized()) win.focus();
    // Closing immediately after a seek can precede mpv's next position event.
    if (!endBy && target != null && last) last = { ...last, position: Math.round(target * 1000) };
    resolve({ code: last ? -1 : 4, ...last, endBy, episodeName, journal: journal.text(Date.now()) });
  }
  function stop() { finish(); }
  function fail() { finish('error'); }
  function cacheWait(seconds) {
    if (waitSeconds === seconds) return;
    waitSeconds = seconds;
    engine.command('set_property', 'cache-pause-wait', seconds);
  }
  function set(key, value) {
    if (key === 'aid' || key === 'sid') {
      if (props[key] === value || (value === 'no' && props[key] === false)) return;
      local?.switchTrack();
      interrupted = false;
      // Re-reading local packets is not a network underrun. Don't make mpv
      // accumulate a slow-stream reserve again just to start the new decoder.
      if (value !== 'no' && local && ready && !seekAt && !props.seeking && !props['paused-for-cache'] &&
          (props['demuxer-cache-duration'] > speed || props['demuxer-cache-state']?.eof)) {
        switchUntil = Date.now() + 1500;
        cacheWait(0.1);
      }
    }
    engine.command('set_property', key, value);
  }
  function load(ms) {
    switchUntil = 0;
    cacheWait(1);
    began = Date.now();
    ready = loaded = false;
    eofAt = 0;
    props['eof-reached'] = false;
    engine.command('loadfile', local?.url || url, 'replace', -1, { start: String(ms / 1000) });
  }
  function recover() {
    if (!alive() || Date.now() - began < 10000) return fail();
    kept ??= { aid: props.aid, sid: props.sid };
    load(target != null ? target * 1000 : last?.position ?? from);
  }
  function unblockSwitch(now) {
    // A blocked speculative read can hold the demuxer even with many seconds
    // cached. Free it only when a track change actually drained the packet queue.
    if (!interrupted && now < switchUntil && props['paused-for-cache'] && props['demuxer-cache-duration'] === 0) {
      interrupted = local.interruptRead();
    }
  }
  function event(msg) {
    if (msg.event === 'property-change') {
      props[msg.name] = msg.data;
      changes[msg.name] = msg.data;
    }
    if (switchUntil) unblockSwitch(Date.now());
    if (msg.event === 'file-loaded') loaded = true;
    if (msg.event === 'playback-restart' && loaded) {
      if (kept) {
        if (kept.aid != null) set('aid', kept.aid);
        if (kept.sid != null) set('sid', kept.sid);
        kept = undefined;
      }
      ready = true;
      if (seekAt) lastSeekMs = Date.now() - seekAt;
      seekAt = 0;
    }
    // Metadata may arrive after playback-restart. Restore only once per file.
    if (ready && (msg.name === 'track-list' || msg.event === 'playback-restart') && props['track-list']?.length) {
      prefs.restore(props['track-list'], set);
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
        if (key === 'speed' && Number.isFinite(val)) speed = val;
        prefs.remember(key, val, props['track-list']);
        set(key, val);
        break;
      }
      case 'seek':
        if (!Number.isFinite(value)) break;
        switchUntil = 0;
        cacheWait(1);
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
    if (now < switchUntil) return unblockSwitch(now);
    switchUntil = 0;
    // Keep real network stalls adaptive even when file size/duration are unknown.
    cacheWait(props['paused-for-cache'] && !seekAt && !props.seeking ? (expanded ? 5 : 3) : 1);
    if (now - sampled < 1000 || !props.duration || !props['file-size']) return;
    sampled = now;
    const rate = props['file-size'] / props.duration;
    const low = !props.pause && !seekAt && !props.seeking && props.duration - props['time-pos'] > 36 * speed &&
      props['demuxer-cache-duration'] < 8 * speed && props['cache-speed'] < 1.25 * rate * speed;
    slow = low ? slow + 1 : 0;
    expanded ||= slow >= 2;
    const size = Math.max(32, Math.min(192, Math.ceil(rate * speed * (expanded ? 60 : 36) / MIB)));
    local?.reserve(size * MIB, rate);
    if (limit !== size) set('demuxer-max-bytes', (limit = size) * MIB);
  }
  function tick() {
    const now = Date.now();
    if (ready && webReady && !shown) {
      if (props['track-list'] && !props['track-list'].some(t => t.type === 'video' && !t.albumart)) return fail();
      if (!readyAt) {
        readyAt = now;
        firstMs = now - started;
        loading({ ready: true, percent: 100 });
        // Windows opens a window with an animation of its own. The controls, dark until the first state, finish it
        // while the loading screen goes dark (buffering.ts): with the picture already under them it flashed.
        if (tracks.smooth) {
          align();
          ui.showInactive();
        }
      }
      // Then the picture comes out of the dark (win-controls.css).
      if (!tracks.smooth || now - readyAt >= 280) {
        shown = true;
        align();
        host.showInactive();
        ui.show();
      }
    } else if (!shown && !readyAt) loading({ ready: false, percent: props['cache-buffering-state'] ?? -1 });
    const waiting = !ready || !!seekAt || !!props.seeking || !!props['paused-for-cache'];
    const playing = shown && !waiting && !props.pause && !props['eof-reached'];
    // mpv can report playback-restart before the final seeking=false snapshot.
    const settled = ready && !seekAt && !props.seeking;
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
    if (settled && props.duration > 0 && Number.isFinite(props['time-pos'])) {
      last = { position: Math.round(props['time-pos'] * 1000), duration: Math.round(props.duration * 1000) };
      target = undefined;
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
    if (!webReady) return;
    changes['eof-reached'] = !!eofAt;
    // Keep mpv's packet ranges and per-stream counters out of the overlay.
    const cache = changes['demuxer-cache-state'];
    if (cache) changes['demuxer-cache-state'] = { eof: cache.eof, 'fw-bytes': cache['fw-bytes'] };
    ui.webContents.send('player:state', { title, ...(sendTracks && { tracks }), props: changes, metrics: current, firstMs, stalls,
      stallMs: stallMs + (stallAt ? now - stallAt : 0), seeks, lastSeekMs, expanded, fullscreen: win.isFullScreen(),
      hdr, output, waiting });
    changes = {};
    sendTracks = false;
  }
  async function start() {
    if (/^https?:/i.test(url) && !tracks.baseline) local = await replay(url).catch(() => null);
    if (ended) return local?.close();
    local?.reserve(limit * MIB, 0);
    prefs.apply(set);
    set('speed', speed);
    // The first track read is then already the one of Settings (win-preferences.cjs).
    const languages = { en: 'eng,en,ukr,uk', ru: 'rus,ru,ukr,uk', hu: 'hun,hu,ukr,uk' }[tracks.trackLanguage];
    if (languages) engine.command('set_property', 'alang', languages);
    load(from);
  }
  const engine = mpv.start(host, start, event, fail);
  const timer = setInterval(tick, 150);
  active = stop;
  ui.on('closed', stop);
  host.on('closed', stop);
  ui.webContents.on('render-process-gone', fail);
  ipcMain.on('player:action', action);
  ui.webContents.on('did-start-loading', () => { webReady = false; });
  ui.webContents.on('did-finish-load', () => {
    changes = { ...props };
    sendTracks = webReady = true;
  });
  ui.loadFile(path.join(__dirname, 'win-controls.html')).catch(fail);
  return { done, stop, stats, episodes(menu) { tracks.episodes = menu; sendTracks = true; } };
}

module.exports = {
  name: 'Lumo Player (Beta)',
  installed: () => process.platform === 'win32' && fs.existsSync(mpv.bin),
  open, warmIndex,
};
