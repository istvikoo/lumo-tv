// Run with Electron on Windows after npm run win:player. Requires ffmpeg.
// Set LUMO_TEST_EDGE=1 on an unobstructed display to verify the fullscreen border.
const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const profile = fs.mkdtempSync(path.join(app.getPath('temp'), 'lumo-player-'));
app.setPath('userData', profile);
const { PLAYERS } = require('../desktop/players.cjs');

async function test() {
  const player = PLAYERS.lumo;
  assert(player.installed());
  const metadata = path.join(profile, 'chapters.txt');
  const film = path.join(profile, 'sample.mkv');
  fs.writeFileSync(metadata, ';FFMETADATA1\n' + ['Start', 'Middle', 'Final'].map((title, i) =>
    `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${4000 * i}\nEND=${4000 * (i + 1)}\ntitle=${title}\n`).join(''));
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24,drawbox=y=0:h=32:color=black:t=fill',
    '-f', 'srt', '-i', 'pipe:0', '-f', 'ffmetadata', '-i', metadata, '-map_chapters', '2', '-c:s', 'srt', '-metadata:s:s:0', 'language=ukr',
    '-t', '12', '-c:v', 'libx264', '-g', '24', film], { input: '1\n00:00:00,000 --> 00:00:11,000\nTest\n\n' });
  const video = fs.readFileSync(film);
  fs.unlinkSync(film);
  fs.unlinkSync(metadata);
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') return;
    if (req.url !== '/stream') return res.writeHead(404).end();
    const start = Number(req.headers.range?.match(/^bytes=(\d+)/)?.[1] || 0);
    res.writeHead(req.headers.range ? 206 : 200, { 'Content-Type': 'video/x-matroska', 'Accept-Ranges': 'bytes',
      ...(req.headers.range ? { 'Content-Range': 'bytes ' + start + '-' + (video.length - 1) + '/' + video.length } : {}),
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
  const checkTimeline = async () => {
    assert.deepEqual(await ui.webContents.executeJavaScript(`
      Array.from(document.querySelectorAll('#marks span'), mark => {
        const rail = document.getElementById('seek').getBoundingClientRect();
        const rect = mark.getBoundingClientRect();
        return [Math.round((rect.x + rect.width / 2 - rail.x) / rail.width * 12), rect.width, rect.height > 0];
      })
    `), [[4, 2, true], [8, 2, true]]);
  };
  await checkTimeline();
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
  await checkTimeline();
  assert.equal(await ui.webContents.executeJavaScript(`(() => {
    const slider = document.getElementById('seek');
    const box = slider.getBoundingClientRect();
    slider.dispatchEvent(new PointerEvent('pointermove', { clientX: box.left + box.width * .55 }));
    const text = document.getElementById('seekHint').textContent;
    slider.dispatchEvent(new PointerEvent('pointerleave'));
    return text;
  })()`), '00:06  ·  Middle');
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
  assert.deepEqual(await ui.webContents.executeJavaScript(`(async () => {
    showPanel('subs');
    const rows = [...document.querySelectorAll('#panel .row')];
    const flags = rows.map(row => row.textContent.match(/^\\p{Regional_Indicator}{2}/u)?.[0] || '');
    const fonts = await document.fonts.load('15px ' + getComputedStyle(rows[1]).fontFamily, '🇺🇦');
    showPanel('');
    return [flags, fonts.length, ['hun', 'en', 'en-US', 'pt-BR', 'zh-Hant-TW', 'und', 'zzz', 'bad tag', ''].map(trackFlag)];
  })()`), [['', '🇺🇦'], 1, ['🇭🇺', '🇬🇧', '🇺🇸', '🇧🇷', '🇹🇼', '', '', '', '']]);
  assert.deepEqual(await ui.webContents.executeJavaScript(`(() => {
    const menu = document.getElementById('panel');
    const rightClick = () => document.body.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    const prevented = !rightClick();
    const opened = !menu.hidden && menu.classList.contains('stats');
    rightClick();
    return [prevented, opened, menu.hidden];
  })()`), [true, true, true]);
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
  const series = await play('/stream', { series: 42, episodes, season: 'Season {0}', episodeLine: '{0}/{1}', episode: '{0}', nextIn: '{0}' });
  const controls = win.getChildWindows()[0].getChildWindows()[0];
  for (let i = 0; i < 50 && !points.length; i++) await sleep(100);
  assert.deepEqual(await controls.webContents.executeJavaScript(`(() => {
    const activate = (button, code) => {
      button.focus({ focusVisible: true });
      button.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
    };
    showPanel('episodes');
    $('panel').querySelector('.row.active').click();
    const dismissedPanel = $('panel').hidden && !ending;

    card = { deadline: 0, total: duration };
    $('card').hidden = false;
    activate($('cancel'), 'Enter');
    const canceledCard = $('card').hidden && !ending;

    skipUntil = now() + 10000;
    $('skip').hidden = false;
    activate($('episodes'), 'Space');
    const openedPanel = panel === 'episodes' && !$('skip').hidden;
    showPanel('');

    const original = chapters;
    chapters = [];
    $('skip').click();
    chapters = original;
    return [dismissedPanel, canceledCard, openedPanel, $('skip').hidden];
  })()`), [true, true, true, true]);
  await controls.webContents.executeJavaScript(`
    for (const pair of [['sid', 1], ['speed', 1.5], ['volume', 47], ['sub-scale', 1.25]]) window.player.send('set', pair);
    document.querySelector('#next').click();
  `);
  assert.equal((await series.done).episodeName, 'S01E02');
  assert.equal(win.getChildWindows().length, 0);
  points.length = 0;
  const next = await play('/stream', { series: 42 });
  const nextUI = win.getChildWindows()[0].getChildWindows()[0];
  for (let i = 0; i < 50 && !points.length; i++) await sleep(100);
  await sleep(450);
  assert.deepEqual(await nextUI.webContents.executeJavaScript("[p.sid, rate, volume, p['sub-scale']]"), [1, 1.5, 47, 1.25]);
  await nextUI.webContents.executeJavaScript(`
    window.player.send('set', ['sid', 'no']);
    seek(9);
    close();
  `);
  assert.equal((await next.done).position, 9000);
  // «Off» chosen above is remembered for the series
  points.length = 0;
  const off = await play('/stream', { series: 42, smooth: true });
  const offHost = win.getChildWindows()[0], offUI = offHost.getChildWindows()[0];
  // Windows animates a window that opens: the dark one must be there whole before there is a picture under it
  let dark = 0, picture = 0;
  for (let i = 0; i < 1000 && !picture; i++) {
    if (!dark && offUI.isVisible()) dark = Date.now();
    if (offHost.isVisible()) picture = Date.now();
    await sleep(5);
  }
  assert(dark && picture - dark >= 200, 'dark for ' + (picture - dark) + ' ms before the picture');
  for (let i = 0; i < 50 && !points.length; i++) await sleep(100);
  await sleep(450);
  assert(['no', false].includes(await offUI.webContents.executeJavaScript('p.sid')));
  // …and this time the picture came out of the dark: nothing may stay over it
  assert.equal(await offUI.webContents.executeJavaScript("getComputedStyle(document.body, '::before').visibility"), 'hidden');
  await offUI.webContents.executeJavaScript('close()');
  await off.done;
  points.length = 0;
  const fresh = await play('/stream', {}, 0);
  const overlay = win.getChildWindows()[0].getChildWindows()[0];
  for (let i = 0; i < 50 && !points.length; i++) await sleep(100);
  assert(points[0].position < 1500);
  assert.deepEqual(await overlay.webContents.executeJavaScript("[rate, volume, p['sub-scale']]"), [1, 47, 1.25]);
  overlay.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  assert.equal((await fresh.done).endBy, undefined);
  assert(win.isFocused());
  server.close();
  win.destroy();
}
setTimeout(() => { console.error('timeout'); app.exit(1); }, 45000);
app.whenReady().then(test).then(() => { console.log('Windows player OK'); app.exit(0); },
  err => { console.error(err); app.exit(1); });
