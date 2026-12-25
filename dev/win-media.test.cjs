// Run with Electron. Feed the real controls mpv snapshots without opening a stream.
if (process.type === 'renderer') {
  const { ipcRenderer } = require('electron');
  window.handlers = {};
  window.player = {
    onState: callback => ipcRenderer.on('player:state', (_, state) => callback(state)),
    send: (...args) => ipcRenderer.send('player:action', ...args),
  };
  navigator.mediaSession.setActionHandler = (name, handler) => { handlers[name] = handler; };
} else {
  require('electron').app.whenReady().then(test).then(() => {
    console.log('Windows media controls OK');
    require('electron').app.exit(0);
  }, error => { console.error(error); require('electron').app.exit(1); });
}

async function test() {
  const { BrowserWindow, ipcMain } = require('electron');
  const assert = require('node:assert/strict');
  const path = require('node:path');
  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload: __filename, contextIsolation: false },
  });
  win.webContents.on('console-message', details => console.error(details.message));
  const run = script => win.webContents.executeJavaScript(script);
  await win.loadFile(path.join(__dirname, '../desktop/win-controls.html'));
  const sent = [];
  ipcMain.on('player:action', (_, ...args) => {
    if (args[1]?.[0] !== 'sub-pos') sent.push(args);
  });
  const props = { duration: 100, 'time-pos': 7, speed: 1.5 };
  const tracks = { heading: 'Series', subtitle: 'S01E01' };
  const snapshot = () => win.webContents.send('player:state', { tracks, props });
  snapshot();
  const state = () => run('navigator.mediaSession.playbackState');
  assert.equal(await state(), 'playing');
  assert.equal(await run("document.querySelectorAll('#marks span').length"), 0);
  props['chapter-list'] = [{ time: 0, title: 'Start' }, { time: 25, title: 'Scene' }, { time: 100, title: 'End' }];
  snapshot();
  assert.deepEqual(await run("Array.from(document.querySelectorAll('#marks span'), m => m.style.left)"), ['25%']);
  delete props['chapter-list'];
  snapshot();
  assert.equal(await run("document.querySelectorAll('#marks span').length"), 0);
  assert.deepEqual(await run('[navigator.mediaSession.metadata.title, navigator.mediaSession.metadata.artist]'),
    ['Series', 'S01E01']);
  assert.equal(await run('!!handlers.nexttrack || !!handlers.previoustrack'), false);
  await run(`
    handlers.pause();
    handlers.seekbackward({});
    handlers.seekforward({ seekOffset: 4 });
    handlers.seekto({ seekTime: 123 });
  `);
  assert.deepEqual(sent, [['set', ['pause', true]], ['seek', 0], ['seek', 11], ['seek', 100]]);
  Object.assign(tracks, { locale: 'uk', buffering: 'Wait', torrentSpeed: '↓ {0}', torrentPeers: 'Peers {0}' });
  win.webContents.send('player:state', { tracks, props, waiting: true, metrics: [1572864, 0] });
  assert.equal(await run("waitStart = now() - 500; tick(); $('waiting').textContent"), 'Wait  ·  ↓ 1,5  ·  Peers 0');
  win.webContents.send('player:state', { tracks, props, waiting: true, metrics: [-1, -1] });
  assert.equal(await run("tick(); $('waiting').textContent"), 'Wait');
  props.pause = true;
  snapshot();
  assert.equal(await state(), 'paused');
  await run('handlers.play()');
  assert.deepEqual(sent.at(-1), ['set', ['pause', false]]);
  tracks.episodes = { labels: ['S01E01', 'S01E02'], index: 0, autoNext: true };
  snapshot();
  assert.equal(await run('!!handlers.nexttrack && !handlers.previoustrack'), true);
  tracks.episodes.index = 1;
  tracks.episodes.previous = true;
  snapshot();
  assert.equal(await run('!handlers.nexttrack && !!handlers.previoustrack'), true);
  await run('handlers.previoustrack()');
  assert.deepEqual(sent.at(-1), ['episode', 'S01E01', false]);
  snapshot();
  assert.equal(await state(), 'none');
  assert.equal(await run('navigator.mediaSession.metadata'), null);
  assert.equal(await run('Object.values(handlers).every(handler => handler === null)'), true);
  assert.equal(await run(`
    (async () => {
      const create = URL.createObjectURL;
      let blob;
      URL.createObjectURL = value => create(blob = value);
      const audio = silentAudio();
      URL.createObjectURL = create;
      const bytes = await blob.arrayBuffer();
      URL.revokeObjectURL(audio.src);
      const samples = await new OfflineAudioContext(1, 8000, 8000).decodeAudioData(bytes);
      return samples.getChannelData(0).every(sample => sample === 0);
    })()
  `), true);
  win.destroy();
}
