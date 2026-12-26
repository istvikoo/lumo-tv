// Windows with ffmpeg and npm run win:player. Run with Electron from the project root.
const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const player = require('../desktop/win-player.cjs');
const delayed = process.argv.includes('--delayed');
const large = delayed || process.argv.includes('--large');

const profile = fs.mkdtempSync(path.join(app.getPath('temp'), 'lumo-switch-'));
app.setPath('userData', profile);

async function test() {
  assert(player.installed());
  const file = path.join(profile, 'sample.mkv');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', large ? 'testsrc2=size=720x400:rate=24,noise=alls=18:allf=t' : 'testsrc2=size=320x180:rate=24',
    '-f', 'lavfi', '-i', 'sine=440', '-f', 'lavfi', '-i', 'sine=880', '-f', 'srt', '-i', 'pipe:0',
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-map', '3:s',
    '-metadata:s:s:1', 'title=Second', '-t', large ? '72' : '12', '-c:v', 'libx264', '-g', '24', '-c:a', 'aac',
    ...(large ? ['-preset', 'ultrafast', '-b:v', '7M', '-maxrate', '7M', '-bufsize', '7M'] : []),
    '-c:s', 'srt', file], { input: '1\n00:00:00,000 --> 00:00:11,000\nTest\n\n' });
  const video = fs.readFileSync(file);
  fs.unlinkSync(file);
  assert(large ? video.length > 48 * 1024 * 1024 : video.length < 4 * 1024 * 1024);
  const requests = [];
  let resume;
  const server = http.createServer((req, res) => {
    const range = /^bytes=(\d+)-$/.exec(req.headers.range);
    requests.push(req.headers.range);
    if (!range) return res.writeHead(416).end();
    const start = Number(range[1]);
    res.writeHead(206, { 'Content-Type': 'video/x-matroska', 'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${video.length - 1}/${video.length}`,
      'Content-Length': video.length - start });
    // Keep the index accessible but hold the next torrent piece through the switches.
    const boundary = 16 * 1024 * 1024;
    if (delayed && start <= boundary) {
      resume = () => res.end(video.subarray(boundary));
      return res.write(video.subarray(start, boundary));
    }
    res.end(video.subarray(start));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const win = new BrowserWindow({ width: 640, height: 360 });
  let session;
  try {
    await win.loadURL('about:blank');
    const url = `http://127.0.0.1:${server.address().port}/sample.mkv`;
    session = await player.open(url, 'Switch test', 0, () => {}, win);
    const ui = win.getChildWindows()[0].getChildWindows()[0].webContents;
    const send = ui.send.bind(ui);
    let packets = 0, snapshots = 0, bytes = 0, fullBytes = 0;
    const props = {};
    let tracks;
    ui.send = (channel, data, ...rest) => {
      if (channel === 'player:state') {
        packets++;
        if (data.tracks) { tracks = data.tracks; snapshots++; }
        Object.assign(props, data.props);
        bytes += Buffer.byteLength(JSON.stringify(data));
        fullBytes += Buffer.byteLength(JSON.stringify({ ...data, tracks, props }));
      }
      return send(channel, data, ...rest);
    };
    const run = script => ui.executeJavaScript(script);
    async function until(check) {
      for (let i = 0; i < 80; i++) {
        await sleep(75);
        const snapshot = await run('({ time: p["time-pos"], aid: p.aid, sid: p.sid, stallMs: state.stallMs, ' +
          'waiting: state.waiting, ahead: p["demuxer-cache-duration"], cached: p["demuxer-cache-state"]?.eof })');
        if (!snapshot.waiting && check(snapshot)) return snapshot;
      }
      assert.fail('Timed out waiting for playback, requests: ' + requests.join(', '));
    }
    let current = await until(s => (large ? !s.cached : s.cached) && s.time >= 1 && s.aid === 1);
    assert(requests.includes('bytes=0-'));
    assert.equal(snapshots, 1);
    session.episodes({ labels: ['S01E01'], seasons: [1], index: 0, autoNext: false });
    const initial = requests.length;
    console.log('Initial fill', video.length, 'bytes', requests);
    for (const [key, id] of [['aid', 2], ['sid', 1], ['sid', 2], ['sid', 'no'], ['aid', 1]]) {
      await run(`window.player.send('set', ${JSON.stringify([key, id])})`);
      const next = await until(s => s[key] === (id === 'no' ? false : id) && s.time >= current.time + 0.5);
      const stall = next.stallMs - current.stallMs;
      console.log(key, id, 'position', next.time, 'stall ms', stall, 'new requests', requests.length - initial);
      assert(stall < 500);
      assert.deepEqual(requests.slice(initial), []);
      current = next;
    }
    assert.equal(await run('episodes.labels[0]'), 'S01E01');
    assert.equal(snapshots, 2);
    assert(bytes < fullBytes);
    console.log('State packets, JSON bytes vs full snapshots:', packets, bytes, fullBytes);
    if (delayed) {
      resume();
      const resumed = await until(s => s.ahead > 24 && s.time > current.time);
      assert.equal(requests.length, initial);
      console.log('Stream continued, seconds cached:', resumed.ahead);
    }
  } finally {
    session?.stop();
    server.close();
    server.closeAllConnections();
    win.destroy();
  }
}

app.whenReady().then(test).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
