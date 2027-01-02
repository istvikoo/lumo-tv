// Exercise real focus, button redraws and OK handling without a player or network.
const { app, BrowserWindow } = require('electron');
const { build } = require('esbuild');
const assert = require('node:assert/strict');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const page = win.webContents;
  await page.loadURL('about:blank');
  const bundle = await build({
    bundle: true, write: false, define: { 'import.meta.env': '{}' },
    stdin: { resolveDir: process.cwd(), contents: `
      import { openDetails } from './src/screens/details';
      import { cardEl } from './src/ui/card';
      import { setProgress } from './src/store';
      import { isTicked } from './src/ticks';
      import { okDown, okUp } from './src/input';
      window.runTest = async () => {
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        const movie = { type: 'movie', id: 42, title: 'Movie' };
        setProgress({ card: movie, label: '', hash: 'test', watched: 0, total: 1 });
        openDetails(movie, true);
        await wait(0);
        const initial = plays;
        const btn = document.querySelector('[data-b="prog"]');
        btn.focus();
        okDown(btn, false);
        okDown(btn, true);
        okUp();
        const afterHold = plays;
        const focused = document.activeElement.dataset.b;
        okDown(document.activeElement, false);
        okUp();
        calls.length = 0;
        for (const id of [-7, 8]) {
          const el = cardEl({ ...movie, id });
          document.body.append(el);
          el.focus();
          // Offscreen windows can set activeElement without emitting focus.
          el.dispatchEvent(new FocusEvent('focus'));
          await wait(660);
        }
        return { initial, afterHold, focused, ticked: isTicked(movie, null), afterClick: plays, calls };
      };
    ` },
    plugins: [{ name: 'offline', setup(b) {
      b.onLoad({ filter: /screens[\\/]open\.ts$/ }, () => ({
        contents: 'export function openTorrent(){ window.plays++ } export function openRelease(){} export function playOffer(){ window.plays++ }'
      }));
      b.onLoad({ filter: /api[\\/]title\.ts$/ }, () => ({
        contents: 'export async function details(type,id){ window.calls.push(id); return {} } export function recommendations(){} export function forYou(){}'
      }));
    } }],
  });
  const result = await page.executeJavaScript(`
    Object.defineProperty(window, 'localStorage', { value: {
      getItem(k) { return this[k] }, setItem(k,v) { this[k] = v }, removeItem(k) { delete this[k] }
    } });
    // Simulate a foreground catalog in the hidden test window.
    Object.defineProperty(document, 'hidden', { value: false });
    document.body.innerHTML = '<div id="app"></div><div id="toast"></div>';
    window.plays = 0;
    window.calls = [];
    ${bundle.outputFiles[0].text}
    window.runTest()
  `);
  console.log(result);
  assert.deepEqual(result, { initial: 1, afterHold: 1, focused: 'prog', ticked: true, afterClick: 2, calls: [8] });
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
