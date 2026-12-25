// A slow or broken stream in the macOS player. Cases (stall, drop, cold, slow, audio) may be given as arguments. Run bash scripts/mac-player.sh first. Requires ffmpeg.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const player = require('../desktop/mac-player.cjs');
const newJournal = require('../desktop/journal.cjs');

function testJournal() {
  const j = newJournal();
  j.note('start', 0, 154000, 0, -1, -1);
  j.note('', 1500, 154000);
  j.note('seek', 2000, 60000, 1e6, 2e6, -1);
  j.note('seek', 3000, 3661000, 1e6, NaN, 5 * 1048576);
  j.note('', 7000);
  j.note('stall', 8000, 1000, 0, 0, 0);
  assert.equal(j.text(9000), 'waits 2, stalls 0, 6s in all: start 2:34 1.5s; '
    + 'seek 1:01:01 5.0s [read 8.0, swarm 16.0 Mbit/s, ready 5 MB]; stall 0:01 1.0s unfinished');
}

const wantedCase = name => !process.argv.some(a => /^(stall|drop|cold|slow|audio)$/.test(a)) || process.argv.includes(name);

async function test() {
  testJournal();
  const win = new BrowserWindow({ width: 640, height: 400, show: false });
  win.showInactive();
  await win.loadURL('about:blank');
  const video = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24',
    '-t', '12', '-c:v', 'libx264', '-g', '24', '-f', 'matroska', '-'], { maxBuffer: 20000000 });
  const film = !process.argv.includes('slow') && process.argv.some(a => /^(stall|drop|cold|audio)$/.test(a)) ? null
    : execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24,noise=alls=20:allf=t',
      '-t', '60', '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '3M', '-maxrate', '3M', '-bufsize', '3M', '-g', '24', '-f', 'matroska', '-'], { maxBuffer: 60000000 });
  const voices = !wantedCase('audio') ? null : execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24',
    '-f', 'lavfi', '-i', 'sine=300', '-f', 'lavfi', '-i', 'sine=600', '-map', '0', '-map', '1', '-map', '2', '-t', '60', '-c:v', 'libx264',
    '-g', '48', '-c:a', 'aac', '-f', 'matroska', '-'], { maxBuffer: 60000000 });
  const quarter = Math.floor(video.length / 4);
  const cases = process.argv.slice(2).filter(name => /^(stall|drop|cold|slow|audio)$/.test(name));
  const wanted = name => !cases.length || cases.includes(name);
  let opened = Infinity; // when the rest of the file becomes available
  const server = http.createServer((req, res) => {
    const start = Number(req.headers.range?.match(/^bytes=(\d+)-/)?.[1] || 0);
    if (req.url === '/audio') {
      // Every new request waits, as TorrServer does.
      return setTimeout(() => res.writeHead(206, { 'Content-Range': `bytes ${start}-${voices.length - 1}/${voices.length}`, 'Accept-Ranges': 'bytes' })
        .end(voices.subarray(start)), 2500);
    }
    if (req.url === '/slow') {
      // Always a little slower than the film plays.
      let at = start;
      res.writeHead(206, { 'Content-Range': `bytes ${start}-${film.length - 1}/${film.length}`, 'Accept-Ranges': 'bytes' });
      const timer = setInterval(() => {
        const next = Math.min(film.length, at + Math.ceil(film.length / 60 * 0.7 / 10));
        res.write(film.subarray(at, next));
        at = next;
        if (at === film.length) { clearInterval(timer); res.end(); }
      }, 100);
      return res.on('close', () => clearInterval(timer));
    }
    const drop = req.url !== '/stall';
    const cut = req.url === '/cold' ? 3000 : quarter;
    if (drop && start >= cut && Date.now() < opened) return req.socket.destroy();
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${video.length - 1}/${video.length}`, 'Accept-Ranges': 'bytes' });
    if (Date.now() >= opened) return res.end(video.subarray(start));
    res.write(video.subarray(start, Math.max(start, cut)), () => drop && res.destroy());
    if (drop) return;
    const timer = setInterval(() => {
      if (Date.now() < opened) return;
      clearInterval(timer);
      res.end(video.subarray(Math.max(start, cut)));
    }, 100);
    res.on('close', () => clearInterval(timer));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  async function watch(path, alive, patience, openAfter, from = 0) {
    const began = Date.now();
    opened = began + openAfter;
    let received = 0, asked = 0;
    const places = [];
    const session = await player.open(`http://127.0.0.1:${server.address().port}${path}`, 'T', from, p => places.push(p.position), win, () => {},
      { patience }, () => {
        asked++;
        if (alive) session.stats(1e5, 1, 0, 1, 0, 0, 0, received += 1000);
      });
    return { ...await session.done, places, asked, ms: Date.now() - began };
  }
  try {
    if (wanted('stall')) {
      // Silence of a dead torrent ends soon, a live one gets the longer limit and plays to the end.
      const dead = await watch('/stall', false, [3, 30], Infinity);
      assert.equal(dead.endBy, 'error');
      assert(dead.ms < 15000 && dead.asked > 0, JSON.stringify(dead));
      assert.match(dead.journal, /stall 0:0\d .* unfinished$/);
      const live = await watch('/stall', true, [3, 30], 10000);
      assert.equal(live.endBy, 'playback_completion', live.journal);
      assert.match(live.journal, /(start|stall) 0:0\d \d+\.\ds \[read [\d.]+, swarm 0\.8 Mbit\/s/);
    }
    if (wanted('drop')) {
      // Longer than libmpv retries by itself: the stream is opened again at the same place.
      const dropped = await watch('/drop', true, [15, 40], 17000);
      assert.equal(dropped.endBy, 'playback_completion', dropped.journal);
      assert(dropped.position > 11000);
      assert(dropped.places.every((p, i) => !i || p > dropped.places[i - 1] - 1000), 'went back: ' + dropped.places);
    }
    if (wanted('cold')) {
      // The first frame itself has to wait, and the resume point is kept.
      const cold = await watch('/cold', true, [15, 40], 14000, 6000);
      assert.equal(cold.endBy, 'playback_completion', cold.journal);
      assert(cold.places[0] > 4900 && cold.places[0] < 7500, 'started at ' + cold.places[0]);
      assert.match(cold.journal, /start 0:06 1\d\.\ds/);
    }
    if (wanted('slow')) {
      // Few long waits instead of a stop every second or two.
      const count = async immediate => {
        const session = await player.open(`http://127.0.0.1:${server.address().port}/slow`, 'T', 0, () => {}, win, () => {}, { immediate });
        setTimeout(session.stop, 28000);
        const { journal, position } = await session.done;
        console.log(immediate ? 'libmpv' : 'Lumo', Math.round(position), journal);
        return +/stalls (\d+)/.exec(journal)[1];
      };
      const plain = await count(true), ours = await count(false);
      assert(ours <= 2 && ours < plain, `${plain} -> ${ours}`);
    }
    if (wanted('audio')) {
      // Another voice comes from the bytes already here, without a stop.
      const { remote } = require('../vendor/lumo-player/LumoPlayer.node');
      const session = await player.open(`http://127.0.0.1:${server.address().port}/audio`, 'T', 0, () => {}, win, () => {}, {});
      setTimeout(() => remote(7, 2), 12000);
      setTimeout(session.stop, 17000);
      const { journal, position } = await session.done;
      assert.match(journal, /stalls 0,/);
      assert(position > 5000, journal);
    }
    console.log('OK: journal,', cases.join(', ') || 'stall, drop, cold, slow, audio');
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
app.whenReady().then(test).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
