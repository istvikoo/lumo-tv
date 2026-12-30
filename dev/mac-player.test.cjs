// Local smoke test for macOS. Run bash scripts/mac-player.sh first. Requires ffmpeg.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { PLAYERS, AUTO_ORDER } = require('../desktop/players.cjs');

async function test() {
  const win = new BrowserWindow({ width: 960, height: 600, titleBarStyle: 'hiddenInset', closable: false });
  await win.loadURL('data:text/html,<body style="background:red"><input autofocus>');
  app.focus({ steal: true });
  win.focus();
  assert(PLAYERS.lumo.installed());
  assert(!AUTO_ORDER.includes('lumo'));
  const video = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24',
    '-t', '6', '-c:v', 'libx264', '-f', 'matroska', '-'], { maxBuffer: 4000000 });
  // The credits chapter starts later than the guess (the middle of a short file).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-player-'));
  const meta = path.join(dir, 'chapters.txt');
  fs.writeFileSync(meta, ';FFMETADATA1\n' + [[0, 5, 'Opening'], [5, 20, 'Chapter 2'], [20, 30, 'Ending']]
    .map(([a, b, name]) => `[CHAPTER]\nTIMEBASE=1/1\nSTART=${a}\nEND=${b}\ntitle=${name}\n`).join(''));
  const long = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24', '-i', meta,
    '-map_metadata', '1', '-t', '30', '-c:v', 'libx264', '-g', '48', '-f', 'matroska', '-'], { maxBuffer: 20000000 });
  fs.rmSync(dir, { recursive: true });
  const audio = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine', '-t', '3', '-f', 'matroska', '-']);
  const ranges = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/warm.mkv') {
      ranges.push([req.headers.range, req.headers.authorization]);
      return res.writeHead(206).end('x');
    }
    if (req.url === '/slow') return;
    if (req.url === '/audio') return res.writeHead(200, { 'Content-Length': audio.length }).end(audio);
    if (req.url === '/broken' || req.url === '/header') {
      // The connection ends in the middle, and every retry too.
      const start = Number(req.headers.range?.match(/^bytes=(\d+)-/)?.[1] || 0);
      const half = req.url === '/header' ? 3000 : Math.floor(long.length / 3);
      if (start >= half) return req.socket.destroy();
      res.writeHead(206, { 'Content-Range': `bytes ${start}-${long.length - 1}/${long.length}`, 'Accept-Ranges': 'bytes' });
      return res.write(long.subarray(start, half), () => res.destroy());
    }
    if (req.url === '/long') {
      const start = Number(req.headers.range?.match(/^bytes=(\d+)-/)?.[1] || 0);
      res.writeHead(206, { 'Content-Range': `bytes ${start}-${long.length - 1}/${long.length}`, 'Accept-Ranges': 'bytes' });
      return res.end(long.subarray(start));
    }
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
    // The page can only have the focus while the user has not gone to another window.
    const focused = win.isFocused();
    if (focused) assert(await win.webContents.executeJavaScript('document.hasFocus()'));
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    assert(win.isVisible());
    // The player takes every key and click of its window. From here on those of the user must not reach it:
    // Escape on the card of the next episode cancels it.
    win.setIgnoreMouseEvents(true);
    win.setFocusable(false);
    win.blur();
    assert.equal(result.endBy, 'playback_completion');
    assert(points.length > 1 && points[0].position >= 2900 && points[0].position < 4500);
    assert(result.position > 5000 && result.duration >= 5900);
    const missing = await play('/missing');
    assert.match(missing.journal, /^waits 0, stalls 0, 0s in all: start 0:03 .* unfinished$/);
    assert.deepEqual([missing.code, missing.endBy], [4, 'error']);

    await PLAYERS.lumo.warmIndex(base.replace('//', '//user:p%40ss@') + '/warm.mkv', 9e6, true);
    const auth = 'Basic ' + Buffer.from('user:p@ss').toString('base64');
    assert.deepEqual(ranges.sort(), [['bytes=0-8388607', auth], ['bytes=7951424-', auth]]);
    const episodes = { labels: ['S01E01', 'S01E02'], names: ['One', 'Two'], seasons: [1, 1], watched: [false, false],
      index: 0, autoNext: true, searching: false };
    const series = async (path, from, menu, act) => {
      let last = 0, card;
      const session = await PLAYERS.lumo.open(base + path, 'Lumo test', from, (p, state) => {
        last = p.position;
        if (state.prepareNext) card ??= p.position;
      }, win, () => {}, { episodes: menu, nextIn: '{0}', episodeLine: '{0} {1}' });
      act?.(session);
      return { ...await session.done, card, last };
    };
    const started = Date.now();
    const counted = await series('/stream', 3000, episodes);
    assert.equal(counted.episodeName, 'S01E02');
    assert.equal(counted.endBy, 'playback_completion');
    assert(Date.now() - started > 10000, 'countdown');
    const single = await series('/stream', 3000, { ...episodes, autoNext: false });
    assert.equal(single.episodeName, undefined);
    assert.equal(single.endBy, 'playback_completion');
    // Another menu may arrive while it plays.
    const credits = await series('/long', 12000, { ...episodes, autoNext: false }, session =>
      setTimeout(() => session.episodes({ ...episodes, labels: ['S01E01', 'S01E02', 'S02E01'], names: ['', '', ''],
        seasons: [1, 1, 2], watched: [true, false, false] }), 1500));
    assert.equal(credits.episodeName, 'S01E02', JSON.stringify(credits));
    assert(credits.card >= 20000 && credits.card < 24000, 'card at ' + credits.card);
    // Media keys: 0 play, 1 pause, 3 next, 4 previous, 5 skip. A repeated pause must not resume.
    const { remote } = require('../vendor/lumo-player/LumoPlayer.node');
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    let at = 0, on = false;
    const keys = await PLAYERS.lumo.open(base + '/long', 'Lumo test', 1000, (p, state) => {
      at = p.position;
      on = state.playing;
    }, win, () => {}, { episodes });
    while (!on) await wait(50);
    remote(1);
    remote(1);
    await wait(400);
    assert(!on, 'paused');
    const before = at;
    remote(5, 10);
    await wait(1000);
    assert(Math.abs(at - before - 10000) < 200, 'skip from ' + before + ' to ' + at);
    remote(0);
    remote(0);
    await wait(700);
    assert(on, 'resumed');
    remote(3);
    await wait(1000);
    assert(at >= 19900 && at < 21500, 'next chapter at ' + at);
    remote(4);
    await wait(1000);
    assert(at >= 4900 && at < 6500, 'previous chapter at ' + at);
    keys.stop();
    assert.equal((await keys.done).episodeName, undefined);
    // No chapters in this file: the same key opens the next episode.
    on = false;
    const plain = await PLAYERS.lumo.open(base + '/stream', 'Lumo test', 0, (p, state) => { on = state.playing; },
      win, () => {}, { episodes });
    while (!on) await wait(50);
    remote(3);
    const next = await plain.done;
    assert.deepEqual([next.episodeName, next.endBy], ['S01E02', undefined]);
    remote(2); // after the player is closed
    for (const path of ['/header', '/audio']) {
      const failed = await series(path, 0, episodes);
      assert.equal(failed.endBy, 'error', path + ' ' + JSON.stringify(failed));
    }
    const broken = await series('/broken', 0, episodes);
    assert.equal(broken.endBy, 'error');
    assert.equal(broken.episodeName, undefined);
    console.log('OK: HTTP MKV, resume, progress, EOF, HTTP error, next episode, credits, media keys, broken stream');
    if (!focused) console.warn('NOT CHECKED: focus back on the page. Another window took it, leave the computer alone for the first 10 seconds');
  } finally {
    server.close();
  }
}
app.whenReady().then(test).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
