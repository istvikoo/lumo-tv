// Run from the project root with node_modules/.bin/electron dev/navigation.test.cjs.
// Use real Chromium layout, no network, accounts or device settings.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');
const fs = require('node:fs');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { partition: 'motion-test' } });
  const page = win.webContents;
  await page.loadURL('about:blank');
  await page.insertCSS(fs.readFileSync('src/styles.css', 'utf8'));
  const code = buildSync({
    entryPoints: ['src/nav.ts'], bundle: true, globalName: 'nav', write: false, define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
  await page.executeJavaScript(code + '\nvoid 0');
  for (const mode of ['p-desktop', 'p-android m-remote']) {
    const result = await page.executeJavaScript(`(() => {
      document.documentElement.className = '${mode}';
      const card = '<div tabindex="0" class="card f"><div class="poster"></div></div>';
      const row = '<section class="row"><button class="row-all f">All</button>' +
        '<div class="row-scroll"><div class="row-track">' + card.repeat(40) + '</div></div></section>';
      document.body.innerHTML = '<div class="screen rows">' + row.repeat(10) + '</div>';
      const root = document.querySelector('.rows');
      const tracks = root.querySelectorAll('.row-track');
      tracks[0].parentElement.scrollLeft = tracks[0].children[4].offsetLeft - tracks[0].children[0].offsetLeft;
      nav.focusEl(tracks[0].children[6]);
      const geom = Element.prototype.getBoundingClientRect;
      let count = 0;
      Element.prototype.getBoundingClientRect = function() { count++; return geom.call(this); };
      try {
        nav.move(root, 'down');
        const index = [...tracks[1].children].indexOf(document.activeElement);
        const downReads = count;
        nav.move(root, 'up');
        const onAll = document.activeElement.matches('.row-all');
        nav.move(root, 'up');
        const back = document.activeElement === tracks[0].children[6];
        nav.move(root, 'right');
        const right = document.activeElement === tracks[0].children[7];
        const prepared = tracks[0].classList.contains('traversing');
        nav.move(root, 'down');
        const released = !root.querySelector('.traversing');
        return { index, downReads, onAll, back, right, prepared, released };
      } finally {
        Element.prototype.getBoundingClientRect = geom;
      }
    })()`);
    console.log(mode, result);
    assert.equal(result.index, 2);
    assert.ok(result.onAll && result.back && result.right);
    assert.ok(result.prepared && result.released);
    assert.ok(result.downReads < 30, 'Down should not scan all 400 posters');
  }
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
