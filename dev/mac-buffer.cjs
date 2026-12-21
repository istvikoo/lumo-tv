// Run with Electron after scripts/mac-player.sh. Pass one HTTP URL per line on stdin.
const { app, BrowserWindow } = require('electron');
const native = require('../vendor/lumo-player/LumoPlayer.node');
const { setTimeout: wait } = require('node:timers/promises');
const { createInterface } = require('node:readline');

async function measure(win, url) {
  const baseline = process.argv.includes('--baseline');
  const immediate = process.argv.includes('--immediate');
  const fixed = process.argv.includes('--fixed');
  const duration = Number(process.env.LUMO_TEST_SECONDS || 10) * 1000;
  native.open(win.getNativeWindowHandle(), url, 0, JSON.stringify({ benchmark: true, baseline, fixed, immediate }));
  let start, peak = 0;
  const deadline = Date.now() + 35000 + duration;
  while (Date.now() < deadline) {
    await wait(150);
    const [status, ms, , ready, , , first, buffer, stalls, stalled, expanded] = native.poll(-1, -1);
    if (status) throw Error('Playback ended early');
    if (!ready) continue;
    start ??= Date.now();
    peak = Math.max(peak, process.memoryUsage.rss());
    if (Date.now() - start >= duration) {
      native.stop();
      console.log({ baseline, fixed, immediate, first, ms, buffer, stalls, stalled, expanded, peakRSSMiB: Math.round(peak / 1048576) });
      return;
    }
  }
  native.stop();
  throw Error('Timeout');
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 960, height: 600 });
  await win.loadURL('about:blank');
  for await (const url of createInterface({ input: process.stdin })) {
    if (url) await measure(win, url);
  }
  app.exit(0);
}).catch(error => { console.error(error.message); app.exit(1); });
