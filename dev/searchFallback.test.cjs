// Run from the project root with node_modules/.bin/electron dev/searchFallback.test.cjs.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { partition: 'search-fallback-test', backgroundThrottling: false } });
  const page = win.webContents;
  await page.loadURL('about:blank');
  const code = buildSync({
    stdin: { contents: `
      import { searchScreen } from './src/screens/search';
      import { reset, back } from './src/router';
      import { saveSettings } from './src/store';
      window.startSearch = () => {
        saveSettings({ tmdbKey: 'demo', posterTint: '0' });
        reset(searchScreen());
      };
      window.back = back;
    `, resolveDir: process.cwd() },
    bundle: true, write: false, define: { 'import.meta.env': '{}', __APP_VERSION__: '"test"' },
  }).outputFiles[0].text;
  const run = script => page.executeJavaScript(script);
  await run(`
    document.documentElement.className = 'p-desktop';
    document.body.innerHTML = '<div id="app"></div><div id="toast"></div>';
    Object.defineProperty(window, 'localStorage', { value: {
      getItem(k) { return this[k] ?? null }, setItem(k,v) { this[k] = String(v) }, removeItem(k) { delete this[k] }
    } });
    let failing = ['movie', 'tv'];
    let aniRequests = 0;
    let tmdbRequests = [];
    const response = (data, status = 200) => ({ status, text: JSON.stringify(data) });
    window.lumo = { fetch: async (url) => {
      const u = new URL(url);
      if (u.hostname === 'graphql.anilist.co') {
        aniRequests++;
        return response({ data: { p0: { media: [{ id: 2, format: 'TV', status: 'FINISHED', title: { english: 'Anime result' } }] } } });
      }
      const type = u.pathname.match(/\\/search\\/(movie|tv)$/)?.[1];
      if (type) {
        tmdbRequests.push(type);
        if (failing.includes(type)) return response({}, 503);
        return response({ results: [{ id: 1, title: type === 'movie' ? 'Movie result' : 'TV result', release_date: '2000-01-01' }] });
      }
      return response({ results: [] });
    }};
    ${code}
    startSearch();
    const query = value => {
      const input = document.querySelector('.search-input');
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    };
    const snapshot = () => ({
      errors: document.querySelectorAll('.search-results .error').length,
      retries: document.querySelectorAll('.search-results .error button').length,
      titles: Array.from(document.querySelectorAll('.search-results .card-title'), el => el.textContent),
      torrent: document.querySelector('.search-torrents')?.textContent,
      busy: document.querySelector('.search-bar').classList.contains('busy'),
    });
    const waitFor = async predicate => {
      for (let i = 0; i < 200; i++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error('Search timed out: ' + JSON.stringify(snapshot()));
    };
    query('Cowboy Bebop');
    waitFor(() => snapshot().titles.includes('Anime result'));
  `);
  let result = await run('snapshot()');
  assert.equal(result.errors, 1);
  assert.equal(result.retries, 1);
  assert.deepEqual(result.titles, ['Anime result']);
  assert.match(result.torrent, /Cowboy Bebop/);
  assert.equal(result.busy, false);
  assert.equal(await run('aniRequests'), 1);
  await run(`
    document.querySelector('.search-torrents').click();
    if (!document.querySelector('.page.torrents h1').textContent.includes('Cowboy Bebop')) throw new Error('Torrent query lost');
    back();
    failing = [];
    document.querySelector('.search-results .error button').click();
    waitFor(() => snapshot().titles.length === 3);
  `);
  result = await run('snapshot()');
  assert.equal(result.errors, 0);
  assert.deepEqual(result.titles, ['Movie result', 'TV result', 'Anime result']);
  assert.equal(await run('tmdbRequests.length'), 4);
  await run(`
    failing = ['tv'];
    query('Black Clover');
    waitFor(() => snapshot().titles.length === 2);
  `);
  result = await run('snapshot()');
  assert.equal(result.errors, 1);
  assert.equal(result.retries, 1);
  assert.deepEqual(result.titles, ['Movie result', 'Anime result']);
  assert.match(result.torrent, /Black Clover/);
  assert.equal(result.busy, false);
  await run(`
    failing = ['movie', 'tv'];
    tmdbRequests = [];
    query('Акіра');
    waitFor(() => snapshot().titles.length === 1 && snapshot().titles[0] === 'Anime result');
  `);
  result = await run('snapshot()');
  assert.equal(result.errors, 1);
  assert.equal(result.retries, 1);
  assert.match(result.torrent, /Акіра/);
  assert.deepEqual(await run('tmdbRequests.sort()'), ['movie', 'tv']);
  assert.equal(await run('aniRequests'), 3);
  console.log('Search fallback passed');
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
