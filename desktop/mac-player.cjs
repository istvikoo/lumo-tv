const fs = require('node:fs');
const path = require('node:path');

const root = __dirname.includes('app.asar/') ? process.resourcesPath : path.resolve(__dirname, '../vendor');
const bin = path.join(root, 'lumo-player', 'LumoPlayer.node');

module.exports = {
  name: 'Lumo Player (Beta)',
  installed: () => process.platform === 'darwin' && fs.existsSync(bin),
  async open(url, title, from, progress, win, loading = () => {}, tracks) {
    const native = require(bin);
    native.open(win.getNativeWindowHandle(), url, (from || 0) / 1000, JSON.stringify({ ...tracks, title: title || 'Lumo' }));
    let stop;
    const done = new Promise((resolve) => {
      // 0 playing, 1 dismissed, 2 finished, 3 failed
      let ready = false;
      function update([status, position, duration, shown, percent]) {
        const last = duration ? { position: Math.round(position), duration: Math.round(duration) } : null;
        if (!status) {
          if (!ready) {
            ready = !!shown;
            loading({ ready, percent });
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
      const timer = setInterval(() => update(native.poll()), 150);
      win.once('close', stop);
    });
    return { done, stop };
  },
};
