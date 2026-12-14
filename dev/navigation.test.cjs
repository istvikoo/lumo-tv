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
    const menuChecks = await page.executeJavaScript(`(() => {
      const root = document.createElement('div');
      root.className = 'screen with-menu';
      root.innerHTML = '<div class="menu"><button class="menu-item f active">Home</button></div>' +
        '<div class="rows content"><div class="catalog-skeleton"></div></div>';
      document.body.replaceChildren(root);
      const menu = root.querySelector('.menu');
      const opened = () => menu.classList.contains('open');
      nav.focusFirst(root);
      const loading = opened();
      nav.move(root, 'down');
      const loadingDown = opened();
      nav.move(root, 'left');
      const loadingLeft = opened();
      root.querySelector('.rows').innerHTML = '<section class="row"><div class="row-scroll"><div class="row-track">' +
        '<div tabindex="0" class="card f"><div class="poster"></div></div>'.repeat(15) + '</div></div></section>';
      const cards = root.querySelectorAll('.card');
      nav.focusEl(cards[3]);
      for (let i = 0; i < 6; i++) nav.move(root, 'left', i > 0);
      const held = opened(), atStart = document.activeElement === cards[0];
      nav.move(root, 'left');
      const fresh = opened();
      nav.move(root, 'right');
      const returned = !opened() && document.activeElement === cards[0];
      nav.focusEl(cards[14]);
      nav.move(root, 'right');
      return { loading, loadingDown, loadingLeft, held, atStart, fresh, returned, rightEdge: opened() };
    })()`);
    console.log(mode, result, menuChecks);
    assert.deepEqual(menuChecks, { loading:false, loadingDown:false, loadingLeft:true, held:false,
      atStart:true, fresh:true, returned:true, rightEdge:false });
    assert.equal(result.index, 2);
    assert.ok(result.onAll && result.back && result.right);
    assert.ok(result.prepared && result.released);
    assert.ok(result.downReads < 30, 'Down should not scan all 400 posters');
  }
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
