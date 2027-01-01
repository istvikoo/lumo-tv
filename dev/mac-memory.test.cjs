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
  // Each track: [language, title, disposition].
  const tracks = (audio, subs) => execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24',
    '-f', 'lavfi', '-i', 'sine', '-i', srt, '-map', '0', ...audio.flatMap(() => ['-map', '1']), ...subs.flatMap(() => ['-map', '2']),
    '-t', '8', '-c:v', 'libx264', '-c:a', 'aac', '-c:s', 'srt',
    ...[['a', audio], ['s', subs]].flatMap(([type, list]) => list.flatMap(([language, title, disposition], i) =>
      [`-metadata:s:${type}:${i}`, 'language=' + language, `-metadata:s:${type}:${i}`, 'title=' + title, `-disposition:${type}:${i}`, disposition || '0'])),
    '-f', 'matroska', '-'], { maxBuffer: 20000000 });
  films['/tags'] = tracks([['rus', 'Дубляж', 'default'], ['hun', ''], ['ukr', ''], ['eng', 'Original']],
    [['ukr', 'Повні', 'default'], ['rus', '', 'forced'], ['ukr', '', 'forced'], ['hun', 'Forced'], ['eng', 'Full']]);
  films['/names'] = tracks([['eng', 'Original', 'default'], ['eng', 'Ukr / Rus'], ['eng', 'Українська (студія)'], ['eng', 'Hunter']],
    [['eng', 'Українські повні'], ['eng', 'Укр. форсовані']]);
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
  async function open(file, series, trackLanguage) {
    let on;
    const session = await player.open(`http://127.0.0.1:${server.address().port}${file}`, 'T', 0, (p, state) => { on = state.playing; },
      win, () => {}, { series, trackLanguage, episodes });
    while (!on) await wait(50);
    await wait(300);
    // -1 = only read
    const read = () => remote(-1).split(' ');
    return { state: () => read().slice(0, 4), tracks: () => [read()[4], read()[0]], end: async how => { how ? remote(how) : session.stop(); return session.done; } };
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

    // [audio, subtitles] of a file, with the language of Settings. Ordinary subtitles never start on their own.
    const picked = async (file, language, series = 0) => {
      const s = await open(file, series, language), result = s.tracks();
      await s.end();
      return result;
    };
    assert.deepEqual(await picked('/tags', 'uk'), ['3', '3'], 'uk');
    assert.deepEqual(await picked('/tags', 'hu'), ['2', '4'], 'hu: three letters in the file, forced by name');
    assert.deepEqual(await picked('/tags', 'en'), ['4', 'no'], 'en: no forced subtitles');
    assert.deepEqual(await picked('/tags', ''), ['3', '3'], 'any language: forced ones follow the audio');
    assert.deepEqual(await picked('/names', 'uk'), ['3', '2'], 'no language tags: by names');
    assert.deepEqual(await picked('/names', 'hu'), ['1', 'no'], 'no such language');
    // A choice made for the series comes first, "off" too. An old one does not say whether it was forced.
    prefs.setUserDefault('Lumo.Audio.' + SERIES, 'dictionary', { lang: 'ru', name: 'Дубляж', index: 0 });
    prefs.setUserDefault('Lumo.Subs.' + SERIES, 'dictionary', { lang: 'en', name: '', index: 0 });
    assert.deepEqual(await picked('/tags', 'uk', SERIES), ['1', '5'], 'the choice for the series');
    for (const [row, sid] of [[2, '3'], [0, '1'], [-1, 'no']]) {
      s = await open('/tags', SERIES, 'uk');
      remote(SUBS, row);
      await s.end();
      assert.deepEqual(await picked('/tags', 'uk', SERIES), ['1', sid], 'subtitles chosen in row ' + row);
    }
    console.log('OK: subtitles, style, speed, volume, tracks');
  } finally {
    for (const kind of ['Subs', 'Audio']) prefs.removeUserDefault(`Lumo.${kind}.${SERIES}`);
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
