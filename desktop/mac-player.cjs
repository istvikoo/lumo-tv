const fs = require('node:fs');
const path = require('node:path');

const root = __dirname.includes('app.asar/') ? process.resourcesPath : path.resolve(__dirname, '../vendor');
const bin = path.join(root, 'lumo-player', 'LumoPlayer.node');

module.exports = {
  name: 'Lumo Player (Beta)',
  installed: () => process.platform === 'darwin' && fs.existsSync(bin),
  async open(url, title, from, progress, win, loading = () => {}, tracks, requestStats = () => {}) {
    const native = require(bin);
    native.open(win.getNativeWindowHandle(), url, (from || 0) / 1000, JSON.stringify({ ...tracks, title: title || 'Lumo' }));
    let stop;
    const missing = [-1, -1, -1, -1, -1, -1];
    let metrics = missing, nextRequest = 0, expires = 0;
    function stats(speed, peers, upload, seeders, loaded, total) {
      metrics = [
        Number.isFinite(speed) && speed >= 0 ? speed : -1,
        Number.isInteger(peers) && peers >= 0 ? peers : -1,
        Number.isFinite(upload) && upload >= 0 ? upload : -1,
        Number.isInteger(seeders) && seeders >= 0 ? seeders : -1,
        Number.isFinite(loaded) && loaded >= 0 ? loaded : -1,
        Number.isFinite(total) && total >= 0 ? total : -1,
      ];
      expires = Date.now() + 5000;
    }
    const done = new Promise((resolve) => {
      // 0 playing, 1 dismissed, 2 finished, 3 failed
      let ready = false;
      function update([status, position, duration, shown, percent, visible]) {
        const last = duration ? { position: Math.round(position), duration: Math.round(duration) } : null;
        if (!status) {
          if (!ready) {
            ready = !!shown;
            loading({ ready, percent });
          }
          if (!visible) {
            nextRequest = expires = 0;
          } else if (Date.now() >= nextRequest) {
            nextRequest = Date.now() + 2000;
            requestStats();
          }
          if (last) progress(last);
          return;
        }
        clearInterval(timer);
        win.removeListener('close', stop);
        const endBy = status === 2 ? 'playback_completion' : status === 3 ? 'error' : undefined;
        resolve({ code: last ? -1 : 4, ...last, endBy });
      }
      stop = () => update(native.stop());
      const timer = setInterval(() => update(native.poll(...(Date.now() < expires ? metrics : missing))), 150);
      win.once('close', stop);
    });
    return { done, stop, stats };
  },
};
