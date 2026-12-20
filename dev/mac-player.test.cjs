// Local smoke test for macOS. Run bash scripts/mac-player.sh first. Requires ffmpeg.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const { PLAYERS, AUTO_ORDER } = require('../desktop/players.cjs');

async function test() {
  const win = new BrowserWindow({ width: 960, height: 600, titleBarStyle: 'hiddenInset' });
  await win.loadURL('data:text/html,<body style="background:red"><input autofocus>');
  assert(PLAYERS.lumo.installed());
  assert(!AUTO_ORDER.includes('lumo'));
  const video = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24',
    '-t', '6', '-c:v', 'libx264', '-f', 'matroska', '-'], { maxBuffer: 4000000 });
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') return;
    if (req.url !== '/stream') return res.writeHead(404).end();
    const start = Number(req.headers.range?.match(/^bytes=(\d+)-/)?.[1] || 0);
    if (req.headers.range) res.setHeader('Content-Range', `bytes ${start}-${video.length - 1}/${video.length}`);
    res.writeHead(req.headers.range ? 206 : 200, { 'Content-Length': video.length - start, 'Accept-Ranges': 'bytes' });
    res.end(video.subarray(start));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const points = [];
    const loading = [];
    const slow = await PLAYERS.lumo.open(base + '/slow', 'Cancel', 0, () => assert.fail('Unexpected progress'),
      win, state => loading.push(state));
    await new Promise(resolve => setTimeout(resolve, 600));
    assert(loading.length && loading.every(state => !state.ready));
    slow.stop();
    assert.equal((await slow.done).code, 4);
    loading.length = 0;
    const play = async path => (await PLAYERS.lumo.open(base + path, 'Lumo test', 3000, p => {
      points.push(p);
      if (points.length === 1) win.setSize(1100, 700);
    }, win, state => loading.push(state))).done;
    const result = await play('/stream');
    assert(loading.at(-1)?.ready);
    assert(await win.webContents.executeJavaScript('document.hasFocus()'));
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    assert(win.isVisible());
    assert.equal(result.endBy, 'playback_completion');
    assert(points.length > 1 && points[0].position >= 2900 && points[0].position < 4500);
    assert(result.position > 5000 && result.duration >= 5900);
    assert.deepEqual(await play('/missing'), { code: 4, endBy: 'error' });
    console.log('OK: HTTP MKV, resume, progress, EOF, HTTP error');
  } finally {
    server.close();
  }
}
app.whenReady().then(test).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
