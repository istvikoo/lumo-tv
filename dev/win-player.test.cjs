// Run with Electron on Windows after npm run win:player. Requires ffmpeg.
// Set LUMO_TEST_EDGE=1 on an unobstructed display to verify the fullscreen border.
const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { PLAYERS } = require('../desktop/players.cjs');

async function test() {
  const player = PLAYERS.lumo;
  assert(player.installed());
  const video = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24,drawbox=y=0:h=32:color=black:t=fill',
    '-t', '12', '-c:v', 'libx264', '-g', '24', '-f', 'matroska', '-'], { maxBuffer: 8 << 20 });
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') return;
    if (req.url !== '/stream') return res.writeHead(404).end();
    const start = Number(req.headers.range?.match(/^bytes=(\d+)/)?.[1] || 0);
    res.writeHead(start ? 206 : 200, { 'Content-Type': 'video/x-matroska', 'Accept-Ranges': 'bytes',
      ...(start ? { 'Content-Range': 'bytes ' + start + '-' + (video.length - 1) + '/' + video.length } : {}),
      'Content-Length': video.length - start }).end(video.subarray(start));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const win = new BrowserWindow({ width: 960, height: 600, autoHideMenuBar: true });
  await win.loadURL('data:text/html,<body style="background:red">Lumo');
  const points = [], loading = [];
  const play = (path, tracks = {}, start = 3000) => player.open(base + path, 'Lumo test', start,
    p => points.push(p), win, state => loading.push(state), tracks);
  const slow = await play('/slow');
  await sleep(600);
  slow.stop();
  assert.equal((await slow.done).code, 4);
  assert(loading.length && !loading.some(x => x.ready));
  const missing = await play('/missing');
  assert.equal((await missing.done).endBy, 'error');
  const session = await play('/stream', { info: 'Stats', paused: 'Paused', history: 'History' });
  const ui = win.getChildWindows()[0].getChildWindows()[0];
  const errors = [];
  ui.webContents.on('console-message', (details) => {
    if (details.level === 'error') errors.push(details.message);
  });
  for (let i = 0; i < 80 && !points.length; i++) await sleep(100);
  assert(points.length && points[0].position >= 2900 && points[0].position < 5000, JSON.stringify(points[0]));
  assert(loading.at(-1).ready);
  assert(ui.isVisible());
  assert(ui.isFocused());
  if (process.env.LUMO_TEST_EDGE) {
    await ui.webContents.executeJavaScript("window.player.send('fullscreen')");
    await sleep(3800);
    assert(win.isFullScreen());
    assert(await ui.webContents.executeJavaScript("document.body.classList.contains('idle')"));
    const { desktopCapturer, screen } = require('electron');
    const display = screen.getDisplayMatching(win.getBounds());
    const { width, height } = screen.dipToScreenRect(win, display.bounds);
    const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
    const frame = screens.find(s => s.display_id === String(display.id)).thumbnail;
    // The test video has a black strip above the pattern. A visible native
    // frame or a rounded corner leaks the red background of the parent window.
    assert.deepEqual(frame.getSize(), { width, height });
    const pixels = frame.toBitmap();
    for (let i = 0; i < width * 2; i++) {
      const offset = i * 4;
      assert(Math.max(pixels[offset], pixels[offset + 1], pixels[offset + 2]) <= 12,
        'Unexpected top edge at ' + (i % width) + ',' + Math.floor(i / width));
    }
    await ui.webContents.executeJavaScript("window.player.send('fullscreen')");
    await sleep(500);
  }
  if (process.env.LUMO_TEST_FRAME) {
    await sleep(500);
    const { screen } = require('electron');
    const { x, y, width, height } = screen.dipToScreenRect(win, win.getContentBounds());
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing
      $b = New-Object Drawing.Bitmap ${width},${height}
      $g = [Drawing.Graphics]::FromImage($b)
      $g.CopyFromScreen(${x},${y},0,0,$b.Size)
      $b.Save("$env:LUMO_TEST_FRAME")`]);
  }
  win.setSize(1100, 700);
  await sleep(400);
  assert.deepEqual(ui.getBounds(), win.getContentBounds());
  const send = (...args) => ui.webContents.executeJavaScript('window.player.send(...' + JSON.stringify(args) + ')');
  const key = keyCode => {
    ui.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    ui.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  };
  assert.equal(await ui.webContents.executeJavaScript("document.querySelector('#heading').textContent"), 'Lumo test');
  key('Space');
  await sleep(350);
  const paused = points.at(-1).position;
  await sleep(450);
  assert.equal(points.at(-1).position, paused);
  key('I');
  await sleep(300);
  assert(await ui.webContents.executeJavaScript("document.querySelector('#panel').textContent.includes('Stats')"));
  key('Escape');
  await sleep(150);
  key('F');
  await sleep(500);
  assert(win.isFullScreen());
  assert.deepEqual(ui.getBounds(), win.getContentBounds());
  key('F');
  await sleep(500);
  assert(!win.isFullScreen());
  await send('seek', 10);
  await sleep(500);
  assert(Math.abs(points.at(-1).position - 10000) < 200);
  await send('set', ['pause', false]);
  const result = await session.done;
  assert.equal(result.endBy, 'playback_completion');
  assert(result.position > 11000);
  assert.match(result.journal, /seek 0:10/);
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  assert.deepEqual(errors, []);
  const episodes = { labels: ['S01E01', 'S01E02'], names: ['One', 'Two'], seasons: [1, 1],
    watched: [false, false], index: 0, autoNext: true, previous: false, searching: false };
  points.length = 0;
  const series = await play('/stream', { episodes, episodeLine: '{0}/{1}', episode: '{0}', nextIn: '{0}' });
  const controls = win.getChildWindows()[0].getChildWindows()[0];
  for (let i = 0; i < 50 && !points.length; i++) await sleep(100);
  await controls.webContents.executeJavaScript("document.querySelector('#next').click()");
  assert.equal((await series.done).episodeName, 'S01E02');
  assert.equal(win.getChildWindows().length, 0);
  points.length = 0;
  const fresh = await play('/stream', {}, 0);
  const overlay = win.getChildWindows()[0].getChildWindows()[0];
  for (let i = 0; i < 50 && !points.length; i++) await sleep(100);
  assert(points[0].position < 1500);
  overlay.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  assert.equal((await fresh.done).endBy, undefined);
  assert(win.isFocused());
  server.close();
  win.destroy();
}
setTimeout(() => { console.error('timeout'); app.exit(1); }, 30000);
app.whenReady().then(test).then(() => { console.log('Windows player OK'); app.exit(0); },
  err => { console.error(err); app.exit(1); });
