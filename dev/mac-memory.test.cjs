// What the macOS player remembers. Run bash scripts/mac-player.sh first. Requires ffmpeg.
const { app, BrowserWindow, systemPreferences: prefs } = require('electron');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const player = require('../desktop/mac-player.cjs');
const { remote } = require('../vendor/lumo-player/LumoPlayer.node');

const SERIES = 987654321, SUBS = 8, STYLE = 9, RATE = 10, VOLUME = 11, NEXT = 3;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const keys = { 'Lumo.Volume': 'double', 'Lumo.SubStyle': 'dictionary' };

async function test() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-memory-'));
  const srt = path.join(dir, 'a.srt');
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:20,000\nLumo\n');
  // The second file has the tracks in another order.
  const film = (...subs) => execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-i', srt,
    '-map', '0', '-map', '1', '-map', '1', '-t', '20', '-c:v', 'libx264', '-c:s', 'srt',
    ...subs.flatMap((lang, i) => ['-metadata:s:s:' + i, 'language=' + lang]), '-f', 'matroska', '-'], { maxBuffer: 20000000 });
  const films = { '/1': film('eng', 'ukr'), '/2': film('ukr', 'eng') };
  fs.rmSync(dir, { recursive: true });
  const server = http.createServer((req, res) => {
    const data = films[req.url], at = Number(/=(\d+)/.exec(req.headers.range)?.[1] || 0);
    res.writeHead(206, { 'Content-Range': `bytes ${at}-${data.length - 1}/${data.length}`, 'Accept-Ranges': 'bytes' }).end(data.subarray(at));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const win = new BrowserWindow({ width: 640, height: 400, show: false });
  win.showInactive();
  await win.loadURL('about:blank');
  const episodes = { labels: ['S01E01', 'S01E02'], names: ['', ''], seasons: [1, 1], watched: [false, false], index: 0, autoNext: true };
  async function open(file, series) {
    let on;
    const session = await player.open(`http://127.0.0.1:${server.address().port}${file}`, 'T', 0, (p, state) => { on = state.playing; },
      win, () => {}, { series, episodes });
    while (!on) await wait(50);
    await wait(300);
    // -1 = only read
    return { state: () => remote(-1).split(' '), end: async how => { how ? remote(how) : session.stop(); return session.done; } };
  }
  const before = Object.entries(keys).map(([key, type]) => [key, type, prefs.getUserDefault(key, type)]);
  try {
    let s = await open('/1', SERIES);
    assert.deepEqual(s.state().slice(0, 2), ['no', '1']);
    const scale = +s.state()[3];
    remote(SUBS, 1); // the Ukrainian track
    remote(STYLE, 12);
    remote(STYLE, 2);
    remote(RATE, 150);
    remote(VOLUME, 40);
    await wait(200);
    assert.deepEqual(s.state(), ['2', '1.5', '40', '1.1'], 'was ' + scale);
    assert.equal((await s.end(NEXT)).episodeName, 'S01E02');

    s = await open('/2', SERIES);
    assert.deepEqual(s.state(), ['1', '1.5', '40', '1.1'], 'the next episode');
    await s.end();
    s = await open('/2', SERIES);
    assert.deepEqual(s.state(), ['1', '1', '40', '1.1'], 'opened again');
    remote(SUBS, -1);
    await s.end();
    s = await open('/1', SERIES);
    assert.equal(s.state()[0], 'no', 'switched off');
    remote(SUBS, 0);
    remote(VOLUME, 0);
    await s.end();
    s = await open('/1', 0);
    assert.equal(s.state()[0], 'no', 'a film');
    await s.end();
    assert.equal(prefs.getUserDefault('Lumo.Volume', 'double'), 40);
    console.log('OK: subtitles, style, speed, volume');
  } finally {
    prefs.removeUserDefault('Lumo.Subs.' + SERIES);
    for (const [key, type, value] of before) {
      if (type === 'double' ? value : Object.keys(value || {}).length) prefs.setUserDefault(key, type, value);
      else prefs.removeUserDefault(key);
    }
    server.closeAllConnections();
    server.close();
  }
}
setTimeout(() => { console.error('Timeout'); app.exit(1); }, 60000);
app.whenReady().then(test).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
