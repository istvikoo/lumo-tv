// Exercise the real desktop startup, overlapping player callbacks and late search results offline.
const { app, BrowserWindow } = require('electron');
const { build } = require('esbuild');
const assert = require('node:assert/strict');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { partition: 'lumo-persistence', backgroundThrottling: false } });
  const page = win.webContents;
  page.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
  await page.loadURL('about:blank');
  const bundle = await build({
    bundle: true, write: false, loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}', __APP_VERSION__: JSON.stringify(require('../package.json').version) },
    stdin: { resolveDir: process.cwd(), contents: `
      import './src/main';
      import { getPosition, lastQuery, read } from './src/store';
      import { play } from './src/playback';
      import { openTorrents } from './src/screens/torrents';
      import { openSection } from './src/screens/sections';
      import { settingsAt } from './src/screens/settings';
      import { signOut } from './src/sync';
      import { back } from './src/router';

      const tick = () => new Promise(resolve => setTimeout(resolve, 5));
      async function until(f) {
        for (let i = 0; i < 800; i++) { // the first sync waits until the rows of Home have risen (lifecycle.ts)
          if (f()) return;
          await tick();
        }
        throw new Error('Timed out: ' + f);
      }
      window.runTest = async () => {
        await until(() => read('sync-at', 0));
        const position = getPosition('movie:1')?.p;
        const uploaded = commits.flatMap(batch => batch.writes.map(w => w.update.fields.c.stringValue)).sort();
        const a = play(session(2), '', 'A');
        const b = play(session(3), '', 'B');
        await tick();
        const place = { position: 240000, duration: 3600000 };
        notifyPlayer({ id: 2, progress: place });
        notifyPlayer({ id: 1, progress: { ...place, position: 120000 } });
        const active = () => read('playing', null)?.card.id;
        const afterProgress = active();
        notifyPlayer({ id: 1, result: { code: -1, ...place } });
        await a;
        const afterClose = active();
        notifyPlayer({ id: 2, result: { code: -1, ...place } });
        await b;
        const closed = read('playing', null);
        const earlier = play(session(5), '', 'Earlier');
        const newer = play(session(5), '', 'Newer');
        await tick();
        notifyPlayer({ id: 4, result: { code: -1, ...place } });
        await newer;
        notifyPlayer({ id: 3, result: { code: -1, ...place, position: 100000 } });
        await earlier;

        const card = session(4).card;
        openTorrents(card, 'ABC');
        await until(() => window.releaseSearch);
        back();
        openTorrents(card, 'XYZ');
        await until(() => lastQuery(card) === 'XYZ');
        releaseSearch();
        await tick();
        const query = lastQuery(card);
        back();

        // Drive two QR attempts. Leaving Settings cancels the first timer only.
        signOut();
        settingsAt('sync');
        const timers = [];
        const timeout = window.setTimeout;
        window.setTimeout = (fn, ms, ...args) => ms === 3000 ? timers.push(fn) : timeout(fn, ms, ...args);
        let polls = 0;
        window.lumo.fetch = async (url) => {
          if (url.includes('/pairs/')) polls++;
          return { status: 404, text: '{}' };
        };
        const pair = () => {
          openSection('settings');
          document.querySelector('.set-pane .set-row.action').click();
        };
        pair();
        openSection('favorites');
        pair();
        timers.shift()();
        await tick();
        const cancelledPolls = polls;
        timers.shift()();
        await tick();
        openSection('favorites');
        window.setTimeout = timeout;

        // An address typed without a protocol: it is asked, and can be changed later.
        settingsAt('servers');
        openSection('settings');
        const addresses = [];
        await tick();
        const section = document.querySelector('.set-cat.active').dataset.cat;
        const row = name => [...document.querySelectorAll('.set-pane .set-row')].find(r => r.querySelector('.set-label').textContent === name);
        const pick = async id => {
          await until(() => document.querySelector('.modal-choice'));
          if (id) [...document.querySelectorAll('.modal-choice .btn')].find(b => b.textContent.includes(id + '://')).click();
          else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
          await tick();
          addresses.push(read('user-settings', {}).tsUrl);
        };
        const type = async value => {
          row('Адреса').click();
          document.querySelector('.modal-input').value = value;
          document.querySelector('.modal .btn.primary').click();
          await tick();
        };
        await type('ts.example.com');
        await pick('https');
        row('Протокол').click();
        await pick('http');
        await type('other.example.com');
        await pick(null);
        await type('https://full.example.com:8443');
        addresses.push(read('user-settings', {}).tsUrl);
        const labels = document.querySelectorAll('.set-pane .set-row .set-label').length;
        await type('');
        addresses.push(read('user-settings', {}).tsUrl, document.querySelectorAll('.set-pane .set-row .set-label').length - labels);
        return { section, addresses, position, uploaded, afterProgress, afterClose, closed,
          positions: [2, 3, 5].map(id => getPosition('movie:' + id)?.p), query, cancelledPolls, polls };
      };
    ` },
  });
  const result = await page.executeJavaScript(`
    (async () => {
      for (const key of ['localStorage', 'sessionStorage']) {
        const items = new Map();
        Object.defineProperty(window, key, { value: {
          getItem(k) { return items.get(k) ?? null }, setItem(k,v) { items.set(k, String(v)) }, removeItem(k) { items.delete(k) }
        } });
      }
      document.body.innerHTML = '<div id="app"></div><div id="toast"></div>';
      window.session = id => ({
        card: { type: 'movie', id, title: 'Film ' + id, original: '', year: '2000', poster: null, vote: 0 },
        hash: 'test-' + id, link: '', torrent: 'Demo', label: '', file: 1, wkey: 'movie:' + id,
        videos: [[1, 'movie:' + id]], labels: [], at: Date.now() - 620000 + id,
      });
      const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
      // a source of one's own: two searches in a row on jac.red would wait for each other
      save('user-settings', { fbProject: 'demo', fbApiKey: 'demo', autoPick: '0', posterTint: '0', lang: 'uk-UA', src2Url: 'http://nas.test:9117' });
      save('fb-auth', { uid: 'demo', exp: Date.now() + 60000 });
      save('sync-uid', 'demo');
      save('sync-joined', true);
      save('playing', { ...session(1), last: { position: 600000, duration: 3600000 } });
      sessionStorage.setItem('lumo-open', 'settings');
      let watch = 0;
      window.commits = [];
      window.lumo = {
        onPlay: cb => window.notifyPlayer = cb,
        openPlayer: async () => ({ ok: true, watch: ++watch }),
        fetch: async (url, opts) => {
          if (url.endsWith(':commit')) commits.push(JSON.parse(opts.body));
          if (url.includes('indexers/')) {
            if (url.includes('ABC')) await new Promise(resolve => window.releaseSearch = resolve);
            return { status: 200, text: JSON.stringify({ Results: [{ Title: 'Demo', MagnetUri: 'demo', Tracker: 'Fixture' }] }) };
          }
          return { status: 200, text: '[]' };
        },
      };
      ${bundle.outputFiles[0].text}
      return await window.runTest();
    })()
  `);
  assert.deepEqual(result, {
    addresses: ['https://ts.example.com', 'http://ts.example.com', 'http://ts.example.com', 'https://full.example.com:8443', '', -1], // no protocol row without an address
    section: 'servers',
    position: 600, uploaded: ['hist', 'pos', 'prog'], afterProgress: 3, afterClose: 3,
    closed: null, positions: [240, 240, 240], query: 'XYZ', cancelledPolls: 0, polls: 1 });
  console.log('✓ desktop recovery, player sessions, search persistence, QR cancellation and server addresses');
  app.exit(0);
}).catch(e => { console.error(e); app.exit(1); });
