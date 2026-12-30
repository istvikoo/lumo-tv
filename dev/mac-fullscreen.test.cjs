// Run with Electron on macOS or Windows after building the platform player. Requires ffmpeg.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-fullscreen-'));
app.setPath('userData', profile);
app.setAsDefaultProtocolClient = () => true;
process.env.LUMO_DEV_URL = 'about:blank';
require('../desktop/main.cjs');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function test() {
  const [win] = BrowserWindow.getAllWindows();
  if (win.webContents.isLoading()) await once(win.webContents, 'did-finish-load');
  if (!win.isVisible()) await once(win, 'show');
  const js = code => win.webContents.executeJavaScript(code);
  const film = on => js(`void window.lumo.filmScreen(${on})`);
  const settled = async (full, what) => {
    for (let i = 0; i < 40 && win.isFullScreen() !== full; i++) await wait(100);
    await wait(1200); // the animation, and a wrong second switch
    assert.equal(win.isFullScreen(), full, what);
  };
  const size = win.getBounds();

  // A real film opened while the window is still growing.
  const video = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24', '-t', '30',
    '-c:v', 'libx264', '-f', 'matroska', '-'], { maxBuffer: 20000000 });
  const server = http.createServer((req, res) => {
    const at = Number(/=(\d+)/.exec(req.headers.range)?.[1] || 0);
    res.writeHead(206, { 'Content-Range': `bytes ${at}-${video.length - 1}/${video.length}`, 'Accept-Ranges': 'bytes' }).end(video.subarray(at));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  await film(true);
  const opened = await js(`window.ended = new Promise(done => window.lumo.onPlay(m => { if (m.state?.playing) window.playing = true; if ('result' in m) done(m.result); }));
    window.lumo.openPlayer('http://127.0.0.1:${server.address().port}/a.mkv', 'T', 'lumo', 0, {})`);
  assert(opened.ok, opened.error);
  await settled(true, 'film');
  assert(await js('window.playing'));
  await js(`window.lumo.cancelPlayer(${opened.watch}); window.ended`);
  await settled(true, 'closing the player leaves the window to the page');
  await film(true); // the next episode
  await settled(true, 'next episode');
  await film(false);
  await settled(false, 'after the film');
  assert.deepEqual(win.getBounds(), size);

  // The page stays dark until the window has stopped.
  for (const on of [true, false]) {
    assert.equal(await js(`window.lumo.filmScreen(${on})`), true, 'moved');
    assert.equal(win.isFullScreen(), on, 'the answer comes when the window is there');
  }
  await settled(false, 'and back');

  await film(true);
  await wait(150);
  await film(false);
  await settled(false, 'cancelled at once');

  await film(true);
  await settled(true, 'again');
  win.setFullScreen(false);
  await settled(false, 'left by hand');
  await film(true);
  await settled(false, 'the choice is kept for the next episode');
  await film(false);
  win.setFullScreen(true);
  await settled(true, 'by the viewer');
  assert.equal(await js('window.lumo.filmScreen(true)'), false, 'nothing to wait for');
  await film(false);
  await settled(true, 'it was fullscreen before the film');
  server.closeAllConnections();
  console.log('OK: fullscreen film screen');
}
const end = code => {
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); }
  catch (error) {
    // Chromium can keep the temporary profile locked until Electron exits on Windows.
    if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code)) throw error;
  }
  app.exit(code);
};
setTimeout(() => { console.error('Timeout'); end(1); }, 60000);
app.whenReady().then(test).then(() => end(0), error => { console.error(error); end(1); });
