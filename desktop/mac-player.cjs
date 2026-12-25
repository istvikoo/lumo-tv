const { powerSaveBlocker } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const newJournal = require('./journal.cjs');
const replay = require('./replay.cjs');

const root = __dirname.includes('app.asar/') ? process.resourcesPath : path.resolve(__dirname, '../vendor');
const bin = path.join(root, 'lumo-player', 'LumoPlayer.node');

/** Only a head start: the player requests the same data itself. */
async function warm(url, range) {
  try {
    const { username, password } = url;
    const plain = new URL(url);
    plain.username = plain.password = '';
    const headers = { Range: range };
    if (username) headers.Authorization = 'Basic ' + Buffer.from(decodeURIComponent(username) + ':' + decodeURIComponent(password)).toString('base64');
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30000);
    try {
      const res = await fetch(plain, { headers, signal: abort.signal });
      if (res.status !== 206) return abort.abort();
      for await (const _ of res.body);
    } finally {
      clearTimeout(timer);
    }
  } catch { /* the player reports its own errors */ }
}

module.exports = {
  name: 'Lumo Player (Beta)',
  installed: () => process.platform === 'darwin' && fs.existsSync(bin),
  /** The MKV index is at the end of the file. TorrServer fetches it while the player opens. */
  async warmIndex(link, fileBytes, start) {
    if (!/^https?:\/\//i.test(link) || !(fileBytes > 0)) return;
    const url = new URL(link);
    await Promise.all([
      start && warm(url, `bytes=0-${Math.min(fileBytes, 8 << 20) - 1}`),
      /\.mkv$/i.test(url.pathname) && warm(url, `bytes=${Math.max(0, fileBytes - (1 << 20))}-`),
    ]);
  },
  async open(url, title, from, progress, win, loading = () => {}, tracks, requestStats = () => {}) {
    const native = require(bin);
    const local = /^https?:/i.test(url) && !tracks?.baseline ? await replay(url).catch(() => null) : null;
    try {
      native.open(win.getNativeWindowHandle(), local?.url || url, (from || 0) / 1000, JSON.stringify({ ...tracks, title: title || 'Lumo' }));
    } catch (e) {
      local?.close();
      throw e;
    }
    let stop;
    const missing = [-1, -1, -1, -1, -1, -1];
    let metrics = missing, asked = -Infinity, expires = 0;
    let ahead = -1, useful = -1, receivedAt = -Infinity;
    const journal = newJournal();
    journal.note('start', Date.now(), from || 0);
    function stats(speed, peers, upload, seeders, loaded, total, ready, received) {
      ahead = Number.isFinite(ready) ? ready : -1;
      if (Number.isFinite(received)) {
        // loaded_size shrinks when the server evicts pieces. This counter only grows.
        if (useful >= 0 && received !== useful) receivedAt = Date.now();
        useful = received;
      }
      metrics = [
        Number.isFinite(speed) && speed >= 0 ? speed : -1,
        Number.isInteger(peers) && peers >= 0 ? peers : -1,
        Number.isFinite(upload) && upload >= 0 ? upload : -1,
        Number.isInteger(seeders) && seeders >= 0 ? seeders : -1,
        Number.isFinite(loaded) && loaded >= 0 ? loaded : -1,
        Number.isFinite(total) && total >= 0 ? total : -1,
      ];
      expires = Date.now() + 8000;
    }
    const done = new Promise((resolve) => {
      // 0 playing, 1 dismissed, 2 finished, 3 failed
      let ready = false;
      let awake; // keeps the display on while it plays
      function keepAwake(on) {
        if (on === (awake !== undefined)) return;
        if (on) awake = powerSaveBlocker.start('prevent-display-sleep');
        else {
          powerSaveBlocker.stop(awake);
          awake = undefined;
        }
      }
      // 6–10 are for dev/mac-buffer.cjs
      function update([status, position, duration, shown, percent, visible, , , , , , menuOpened, playing, prepareNext, wait, read, episodeName]) {
        const now = Date.now();
        if (!status) journal.note(['', 'start', 'seek', 'stall'][wait], now, ready ? position : from || 0, read, now < expires ? metrics[0] : -1, ahead);
        keepAwake(!status && (!!playing || !!wait));
        const last = duration ? { position: Math.round(position), duration: Math.round(duration) } : null;
        if (!status) {
          local?.fit(duration);
          if (!ready) {
            ready = !!shown;
            loading({ ready, percent });
          }
          if ((visible || wait || playing) && now - asked >= (visible || wait ? 2000 : 6000)) {
            asked = now;
            requestStats();
          }
          if (last) progress(last, { menuOpened: !!menuOpened, playing: !!playing, prepareNext: !!prepareNext });
          return;
        }
        clearInterval(timer);
        local?.close();
        win.removeListener('close', stop);
        const endBy = status === 2 ? 'playback_completion' : status === 3 ? 'error' : undefined;
        resolve({ code: last ? -1 : 4, ...last, ...(episodeName ? { episodeName } : {}), endBy, journal: journal.text(now) });
      }
      stop = () => update(native.stop());
      const timer = setInterval(() => update(native.poll(...(Date.now() < expires ? metrics : missing),
        // The swarm has delivered data within the last 20 seconds.
        Date.now() - receivedAt < 20000 ? 1 : 0)), 150);
      win.once('close', stop);
    });
    return { done, stop, stats, episodes: menu => native.episodes(JSON.stringify(menu)) };
  },
};
