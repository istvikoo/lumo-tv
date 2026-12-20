// Run with node_modules/.bin/electron dev/updatePrompt.test.cjs.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { partition: 'update-test', backgroundThrottling: false } });
  const page = win.webContents;
  await page.loadFile('../src/styles.css');
  const code = buildSync({
    stdin: { contents: "export * from './src/ui/updatePrompt'; export { newestBuild, checkUpdate } from './src/update'; export { grabbed } from './src/input';", resolveDir: process.cwd() },
    bundle: true, globalName: 'promptTest', write: false,
    define: { 'import.meta.env': '{}', __APP_VERSION__: '"1.0.0"' },
  }).outputFiles[0].text;
  await page.executeJavaScript(`
    document.body.innerHTML = '<div id="app"><button id="prev">Home</button></div>';
    document.querySelector('#prev').focus();
    window.lumo = { onUpdateProgress(cb) { this.progress = cb; }, update() {
      this.progress(42);
      return new Promise(resolve => { window.finish = resolve });
    }};
    window.cacheRelease = () => localStorage.setItem('update', JSON.stringify({
      version: '1.1.0', at: Date.now(), notes: '- <br>', url: 'mock'
    }));
    cacheRelease();
    ${code}
    promptTest.startUpdates();
  `);
  const run = script => page.executeJavaScript(script);
  assert.equal(await run('document.activeElement.matches(".primary")'), true);
  assert.equal(await run('document.querySelector(".update-notes").textContent'), '• <br>');
  assert.equal(await run('promptTest.grabbed("right"); document.activeElement.matches(".btn:not(.primary)")'), true);
  assert.equal(await run('promptTest.grabbed("back"); document.activeElement.id'), 'prev');
  await run('promptTest.remindUpdate()');
  assert.equal(await run('!!document.querySelector(".update-prompt")'), false);
  await run('const now = Date.now(); Date.now = () => now + 10800000; cacheRelease(); promptTest.remindUpdate()');
  assert.equal(await run('promptTest.grabbed("ok"); document.querySelector("[role=status]").textContent.includes("42%")'), true);
  await run('finish({error:"offline"})');
  assert.equal(await run('document.activeElement.matches(".primary") && document.body.innerText.includes("offline")'), true);
  assert.equal(await run('promptTest.grabbed("right"); promptTest.grabbed("ok"); document.activeElement.id'), 'prev');
  await run(`
    const release = (tag_name, name, extra = {}) => ({
      tag_name, body: ' ' + tag_name + ' ', assets: [{ name, state: 'uploaded', browser_download_url: tag_name + '/' + name }], ...extra
    });
    const builds = [
      release('v1.12.0', 'Lumo-mac.zip'), release('v1.10.0', 'Lumo.apk'),
      release('v1.9.0', 'Lumo.apk'), release('v1.11.0', 'Lumo-Setup.exe'),
      release('v2.0.0', 'Lumo.apk', { prerelease: true }), release('v3.0.0', 'Lumo.apk', { draft: true })
    ];
  `);
  assert.deepEqual(await run("promptTest.newestBuild(builds, 'Lumo.apk')"), {
    version: '1.10.0', notes: 'v1.10.0', url: 'v1.10.0/Lumo.apk'
  });
  assert.equal(await run("promptTest.newestBuild(builds, 'Lumo-Setup.exe').version"), '1.11.0');
  assert.equal(await run("promptTest.newestBuild(builds.slice(0, 1), 'Lumo.apk')"), null);
  await run(`
    void (window.lumo.fetch = async url => ({ status: 200, text: JSON.stringify(
      url.endsWith('&page=1') ? Array(100).fill(builds[1]) : [builds[0]]
    ) }));
  `);
  assert.equal(await run('promptTest.checkUpdate().then(r => r.version)'), '1.12.0');
  await run("window.lumo.fetch = async () => ({ status: 200, text: '[]' }); true");
  assert.equal(await run('promptTest.checkUpdate()'), null);
  console.log('Update prompt passed');
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
