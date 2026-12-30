// npm run test:webview — the app starts in the oldest WebView it promises (Chrome 66), an older one gets a message.
// The window is a new Chromium without the functions that came later, so this says nothing about layout.
const { app, BrowserWindow, session } = require('electron');
const { build } = require('esbuild');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const later = `
  for (const [owner, names] of [
    [Element.prototype, 'replaceChildren toggleAttribute getAnimations checkVisibility'],
    [Array.prototype, 'flat flatMap at findLast findLastIndex toSorted toReversed toSpliced with'],
    [String.prototype, 'matchAll replaceAll at'],
    [Object, 'fromEntries hasOwn groupBy'],
    [Promise, 'allSettled any withResolvers try'],
    [AbortSignal, 'timeout any'],
    [AbortSignal.prototype, 'throwIfAborted'],
    [window, 'queueMicrotask structuredClone'],
  ]) for (const name of names.split(' ')) delete owner[name];`;

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-webview-'));
  const out = await build({
    bundle: true, write: false, outdir: dir, target: 'es2017',
    define: { 'import.meta.env': '{"VITE_TMDB_API":"https://catalog.test/3"}', __APP_VERSION__: '"test"' },
    stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `import './src/main'; import { openSection } from './src/screens/sections';
      import { openDetails } from './src/screens/details'; Object.assign(window, { openSection, openDetails });` },
  });
  fs.writeFileSync(path.join(dir, 'app.js'), out.outputFiles.find((f) => f.path.endsWith('.js')).text);
  const html = fs.readFileSync('index.html', 'utf8').replace('type="module" src="/src/main.ts"', 'src="app.js"');
  assert(html.includes('app.js'));

  const start = async (name, before) => {
    const net = session.fromPartition(name).protocol;
    // nothing leaves this process
    for (const scheme of ['http', 'https']) net.handle(scheme, () => new Response('{"results":[],"genres":[]}', { headers: { 'access-control-allow-origin': '*' } }));
    const file = path.join(dir, name + '.html');
    fs.writeFileSync(file, html.replace('<body>', `<body><script>window.errors = [];
      addEventListener('error', (e) => errors.push(e.message)); addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
      ${before}</script>`));
    const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, partition: name } });
    await win.loadFile(file);
    return (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`);
  };

  const [chrome66, older] = await Promise.all([start('chrome66', later), start('older', 'delete window.AbortController;')]);
  const seen = await chrome66(`
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 60 && !document.querySelector('.menu'); i++) await wait(100);
    const count = (css) => document.querySelectorAll(css).length;
    const home = count('.menu .f');
    // a remote on Home: Back opens the side menu, there it asks before the exit
    for (let i = 0; i < 60 && !document.querySelector('.content .f'); i++) await wait(100);
    const key = (k) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const menu = () => [count('.menu.open'), document.activeElement.matches('.m-home'), count('#toast.show')].join();
    document.querySelector('.content .f').focus();
    const back = [menu()];
    key('Escape');
    back.push(menu());
    key('Escape');
    back.push(menu());
    key('ArrowRight');
    back.push(menu());
    openDetails({ type: 'movie', id: 1, title: 'Film', original: 'Film', year: '2020', poster: null, vote: 0 });
    await wait(300);
    const film = count('.details .btn');
    openSection('settings');
    await wait(300);
    return { home: home > 5, back, film: film > 0, settings: count('.settings .f') > 5, message: count('#old-webview'), errors };`);
  assert.deepEqual(seen, { home: true, back: ['0,false,0', '1,true,0', '1,true,1', '0,false,1'], film: true, settings: true, message: 0, errors: [] });
  assert.match(await older(`return document.getElementById('old-webview').textContent`), /WebView/);
  assert.deepEqual(await chrome66(`return [[1, [2, [3]]].flat(), [1, [2, [3]]].flat(2), [1, 2].flatMap((x) => [x, [x]]), Object.fromEntries(new Map([['a', 1]])), Object.keys([7])]`),
    [[1, 2, [3]], [1, 2, 3], [1, [1], 2, [2]], { a: 1 }, ['0']]);
  console.log('ok');
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
