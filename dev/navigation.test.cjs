// Run from the project root with node_modules/.bin/electron dev/navigation.test.cjs.
// Use real Chromium layout, no network, accounts or device settings.
const { app, BrowserWindow } = require('electron');
const { buildSync } = require('esbuild');
const assert = require('node:assert/strict');
const fs = require('node:fs');

app.whenReady().then(async () => {
  // Offscreen rendering keeps animation frames running in the hidden test window.
  const win = new BrowserWindow({ show: false, width: 1280, height: 800, webPreferences: { partition: 'motion-test', offscreen: true } });
  const page = win.webContents;
  await page.loadURL('about:blank');
  await page.insertCSS(fs.readFileSync('src/styles.css', 'utf8'));
  const platform = buildSync({
    entryPoints: ['src/platform.ts'], bundle: true, write: false, define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
  for (const [os, top] of [['win32', 0], ['darwin', 28]]) {
    const layout = await page.executeJavaScript(`(() => {
      document.documentElement.className = '';
      window.lumo = { os: '${os}' };
      ${platform}
      delete window.lumo;
      document.body.innerHTML = '<div class="tint"><div></div></div><div id="app"><div class="screen with-menu"><div class="menu"></div></div></div><button class="back-btn show"></button>';
      const bounds = selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return [rect.top, innerHeight - rect.bottom];
      };
      const closed = bounds('.menu');
      document.querySelector('.menu').classList.add('open');
      const opened = bounds('.menu');
      document.querySelector('#app').innerHTML = '<div class="screen details"><div class="details-scroll"><div class="details-head"><h1>Film</h1></div><div style="height:3000px"></div></div></div>';
      const scroll = document.querySelector('.details-scroll');
      const card = document.createElement('div');
      card.className = 'card focused';
      document.body.append(card);
      const style = getComputedStyle(card);
      return [closed, opened, bounds('.details-scroll'), bounds('.back-btn')[0],
        getComputedStyle(document.body, '::before').content !== 'none',
        style.transform === 'none' && style.willChange === 'auto', scroll.offsetWidth - scroll.clientWidth,
        Math.abs(Math.round(scroll.querySelector('h1').getBoundingClientRect().top - 5 * parseFloat(getComputedStyle(document.documentElement).fontSize)))];
    })()`);
    // On a Mac the menu and a film's page run up behind the title bar, its text does not; no scrollbars.
    assert.deepEqual(layout, [[0, 0], [0, 0], [0, 0], top + 10, top > 0, os === 'win32', os === 'win32' ? 8 : 0, top], os);
  }
  assert.deepEqual(await page.executeJavaScript(`(() => {
    document.documentElement.className = 'p-desktop';
    document.body.innerHTML = '<div class="screen"><div class="overlay buffer-screen"><button class="buffer-back">←</button></div></div><button class="back-btn show">←</button>';
    const visible = () => [...document.querySelectorAll('button')].filter(el => el.offsetWidth).map(el => el.className);
    const during = visible();
    document.querySelector('.buffer-screen').remove();
    return [during, visible()];
  })()`), [['buffer-back'], ['back-btn show']]);
  const code = buildSync({
    entryPoints: ['src/nav.ts'], bundle: true, globalName: 'nav', write: false, define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
  await page.executeJavaScript(code + '\nvoid 0');
  // A finger: focus that comes by itself neither moves the page nor draws a frame; a key brings both back.
  assert.deepEqual(await page.executeJavaScript(`(() => {
    document.documentElement.className = 'p-android m-touch';
    document.body.innerHTML = '<div class="screen rows"><div style="height:3000px"></div>' +
      '<button class="btn f">1</button><button class="btn f">2</button></div>';
    const root = document.querySelector('.rows');
    const state = () => [root.scrollTop > 0, document.querySelectorAll('.focused').length, document.activeElement.textContent];
    nav.focusFirst(root);
    const finger = state();
    nav.usingKeys(true);
    nav.move(root, 'right');
    const key = state();
    nav.usingKeys(false);
    return [finger, key, document.querySelectorAll('.focused').length];
  })()`), [[false, 0, '1'], [true, 1, '2'], 0]);
  // A title's page: "down" to its posters puts the row in the middle, a quarter larger, and hides the rest, "up" brings it back.
  assert.deepEqual(await page.executeJavaScript(`(() => {
    document.documentElement.className = 'p-android m-remote economy'; // economy: no glide to wait for
    const card = '<div tabindex="0" class="card f"><div class="poster"></div><div style="height:5rem"></div></div>';
    document.body.innerHTML = '<div class="screen details"><div class="details-scroll"><div class="details-head" style="height:600px"><button class="btn f">Play</button></div>' +
      '<div class="details-rows"><section class="row"><h2>More</h2><div class="row-scroll"><div class="row-track">' + card.repeat(20) + '</div></div></section></div></div></div>';
    const root = document.querySelector('.details'), scroll = document.querySelector('.details-scroll');
    const state = () => {
      const r = document.querySelector('.row').getBoundingClientRect();
      return [Math.abs(r.top + r.height / 2 - innerHeight / 2) < 2, getComputedStyle(document.querySelector('.details-head')).opacity, Math.round(document.querySelector('.poster').offsetWidth * r.width / document.querySelector('.row').offsetWidth / parseFloat(getComputedStyle(document.documentElement).fontSize) * 4) / 4, document.activeElement.textContent];
    };
    nav.focusFirst(root);
    const start = state();
    nav.move(root, 'down');
    const down = state();
    nav.move(root, 'up');
    return [start, down, state()];
  })()`), [[false, '1', 13, 'Play'], [true, '0', 16.25, ''], [false, '1', 13, 'Play']]);
  // Rows with the remote: scrollTop is at the new place at once and the block of rows catches up from where it was seen;
  // the row with the focus is in the middle, the others are dimmed; the open menu dims them all.
  assert.deepEqual(await page.executeJavaScript(`(async () => {
    document.documentElement.className = 'p-android m-remote';
    const card = '<div tabindex="0" class="card f"><div class="poster"></div><div style="height:5rem"></div></div>';
    const row = '<section class="row"><h2>Row</h2><div class="row-scroll"><div class="row-track">' + card.repeat(9) + '</div></div></section>';
    document.body.innerHTML = '<div class="screen with-menu"><div class="menu"><button class="menu-item f active">Home</button></div><div class="rows"><div class="rows-in">' + row.repeat(8) + '</div></div></div>';
    const root = document.querySelector('.screen'), scroll = document.querySelector('.rows'), inner = document.querySelector('.rows-in');
    const rows = [...document.querySelectorAll('.row')];
    const seen = () => rows[0].getBoundingClientRect().top;
    const settled = () => inner.getAnimations().forEach(a => a.finish());
    const middle = i => { const r = rows[i].getBoundingClientRect(); return Math.abs(r.top + r.height / 2 - innerHeight / 2) < 2; };
    const lit = () => rows.map((r, i) => r.matches('.dim > .lit') ? i : '').join('');
    nav.focusFirst(root);
    nav.move(root, 'down');
    settled();
    const at = seen(), top = scroll.scrollTop;
    nav.move(root, 'down');
    const jump = Math.abs(seen() - at) < 2 && scroll.scrollTop > top; // nothing has moved yet for the eye
    await new Promise(r => setTimeout(r, 150));
    // the last frame may be old on a busy computer: compare at the time nav.ts turns at (30 ms ahead)
    const run = inner.getAnimations()[0];
    run.currentTime = performance.now() - run.startTime + 30;
    const way = seen();
    nav.move(root, 'down');
    const turn = Math.abs(seen() - way) < 40; // a new target on the way: no jump
    settled();
    const third = [middle(3), lit()];
    // a row that is still rising gets to the middle too
    nav.move(root, 'up');
    settled();
    rows[3].classList.add('arriving');
    document.documentElement.classList.add('starting'); // under the logo of a cold start it waits
    const held = !rows[3].getAnimations().some(a => a.animationName === 'rise');
    document.documentElement.classList.remove('starting');
    const low = rows[3].getAnimations().some(a => a.animationName === 'rise');
    nav.move(root, 'down');
    settled();
    rows[3].classList.remove('arriving');
    third.push(held && low && middle(3));
    // in a hurry: the focus stays on the screen
    for (let i = 0; i < 3; i++) nav.move(root, 'down');
    const r = document.activeElement.getBoundingClientRect(), near = r.bottom > 0 && r.top < innerHeight;
    for (let i = 0; i < 6; i++) nav.move(root, 'down');
    settled();
    const end = [Math.round(scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop), lit()];
    nav.focusEl(document.querySelector('.menu-item'));
    rows.forEach(r => r.getAnimations().forEach(a => a.finish()));
    const behind = rows.every(r => getComputedStyle(r).opacity === '0.3');
    nav.move(root, 'right');
    return [jump, turn, near, third, end, behind, document.activeElement.matches('.card') && lit()];
  })()`), [true, true, true, [true, '3', true], [0, '7'], true, '7']);
  // A page of posters («Всі», Закладки, Історія) moves the same way: a row in the middle, the others dimmed, layers only around it.
  assert.deepEqual(await page.executeJavaScript(`(async () => {
    document.documentElement.className = 'p-android m-remote';
    const card = '<div tabindex="0" class="card f"><div class="poster"></div><div style="height:5rem"></div></div>';
    document.body.innerHTML = '<div class="screen with-menu"><div class="menu"><button class="menu-item f active">Home</button></div>' +
      '<div class="page content grid-page"><div class="grid-in"><h1>All</h1><div class="grid">' + card.repeat(61) + '</div></div></div></div>';
    const root = document.querySelector('.screen'), scroll = document.querySelector('.grid-page'), inner = document.querySelector('.grid-in');
    const grid = document.querySelector('.grid'), cards = [...grid.children];
    const per = cards.findIndex(c => c.offsetTop !== cards[0].offsetTop);
    const seen = () => cards[0].getBoundingClientRect().top;
    const settled = () => { inner.getAnimations().forEach(a => a.finish()); cards.forEach(c => c.getAnimations().forEach(a => a.finish())); };
    const is = i => cards.indexOf(document.activeElement) === i;
    const row = cls => { const n = cards.flatMap((c, i) => c.matches(cls) ? [Math.floor(i / per)] : []); return n.length + ':' + [...new Set(n)]; };
    const middle = () => { const r = document.activeElement.getBoundingClientRect(); return Math.abs(r.top + r.height / 2 - innerHeight / 2) < 2; };
    const clear = () => cards.filter(c => getComputedStyle(c).opacity === '1').length;
    // the last row is shorter: "down" gets to its last poster, "up" from there to the one above it, "right" stops
    const short = () => {
      while ((grid.children.length - 1) % per !== 1) grid.lastElementChild.remove();
      const all = [...grid.children], n = all.length;
      nav.focusEl(all[n - 3]);
      nav.move(root, 'down');
      const down = document.activeElement === all[n - 1];
      const stop = !nav.move(root, 'right') && document.activeElement === all[n - 1];
      nav.move(root, 'up');
      return [down, stop, document.activeElement === all[n - 1 - per], nav.move(root, 'up') && document.activeElement === all[n - 1]];
    };
    nav.focusFirst(root);
    nav.move(root, 'right');
    const top = [scroll.scrollTop, is(1), row('.lit') === per + ':0'];
    nav.move(root, 'down');
    settled();
    const at = seen(), was = scroll.scrollTop;
    nav.move(root, 'down');
    const jump = Math.abs(seen() - at) < 2 && scroll.scrollTop > was; // there at once, nothing has moved yet for the eye
    settled();
    const third = [is(2 * per + 1), middle(), row('.lit') === per + ':2', row('.near') === 5 * per + ':0,1,2,3,4', clear() === per];
    const stand = scroll.scrollTop;
    await new Promise(r => setTimeout(r, 900));
    third.push(row('.near') === 8 * per + ':0,1,2,3,4,5,6,7'); // …and more of them when nothing moves
    nav.move(root, 'right');
    const sideways = scroll.scrollTop === stand && !inner.getAnimations().length && row('.lit') === per + ':2';
    nav.move(root, 'left'); nav.move(root, 'left'); nav.move(root, 'left');
    settled();
    const menu = [document.activeElement.matches('.menu-item'), clear()];
    nav.move(root, 'right');
    settled();
    const back = [is(2 * per), scroll.scrollTop === stand, clear() === per];
    // a poster is gone: the first one of the next row takes the last place in this one
    cards[2 * per + 1].remove();
    nav.relight();
    const gone = grid.children[3 * per - 1].matches('.lit') && !grid.children[3 * per].matches('.lit');
    // in a hurry: the focus stays on the screen
    let near = true;
    for (let i = 0; i < 12; i++) {
      nav.move(root, 'down');
      const r = document.activeElement.getBoundingClientRect();
      if (i < 6) near = near && r.bottom > 0 && r.top < innerHeight; // the last row is below the middle
    }
    settled();
    const r = document.activeElement.getBoundingClientRect();
    return [top, jump, third, sideways, menu, back, gone, near, r.top >= 0 && r.bottom <= innerHeight, document.activeElement.offsetTop === grid.lastElementChild.offsetTop, short()];
  })()`), [[0, true, true], true, [true, true, true, true, true, true], true, [true, 0], [true, true, true], true, true, true, true, [true, true, true, false]]);
  // …and sideways: the row stands still while the card is on the screen, then the next (previous) screen of cards comes in one go.
  assert.deepEqual(await page.executeJavaScript(`(() => {
    document.documentElement.className = 'p-android m-remote';
    const card = '<div tabindex="0" class="card f"><div class="poster"></div></div>';
    document.body.innerHTML = '<div class="screen rows"><div class="rows-in"><section class="row"><div class="row-scroll"><div class="row-track">' + card.repeat(20) + '</div></div></section></div></div>';
    const root = document.querySelector('.screen'), scroll = document.querySelector('.row-scroll'), track = document.querySelector('.row-track');
    const go = (dir, n) => {
      const stops = [];
      for (let i = 0; i < n; i++) {
        const was = scroll.scrollLeft;
        nav.move(root, dir);
        track.getAnimations().forEach(a => a.finish());
        if (scroll.scrollLeft !== was) stops.push([...track.children].indexOf(document.activeElement));
        const r = document.activeElement.getBoundingClientRect();
        if (r.left < 0 || r.right > innerWidth + 1) stops.push('hidden');
      }
      return stops;
    };
    nav.focusEl(track.children[0]);
    const right = go('right', 13), left = go('left', 13);
    return [right, left, scroll.scrollLeft];
  })()`), [[6, 12], [11, 5], 0]);
  // "Left" from the first card of a row with «Всі»: its tile comes in before the card, one more press opens the menu, and it is
  // gone when the focus leaves. A list opened from it comes back to it. A held key and a row without «Всі» are as before.
  for (const mode of ['p-android m-remote', 'p-android m-remote economy', 'p-desktop'])
    assert.deepEqual(await page.executeJavaScript(`(() => {
      document.documentElement.className = '${mode}';
      const card = '<div tabindex="0" class="card f"><div class="poster"></div></div>';
      const row = (all) => '<section class="row"><div class="row-scroll"><div class="row-track">' + card.repeat(12) + (all ? card.replace('card', 'card card-all') : '') + '</div></div></section>';
      document.body.innerHTML = '<div class="screen with-menu"><div class="menu"><button class="menu-item f active">Home</button></div><div class="content rows"><div class="rows-in">' + row(true) + row(true) + row(false) + '</div></div></div><div class="screen"><button class="f">Other</button></div>';
      const root = document.querySelector('.screen'), tracks = [...document.querySelectorAll('.row-track')];
      let opened = 0;
      tracks[1].lastElementChild.onclick = () => opened++;
      const at = () => {
        const a = document.activeElement, i = tracks.findIndex(t => t.contains(a));
        const where = a.matches('.menu-item') ? 'menu' : a.matches('.card-lead') ? 'all' + i : i < 0 ? 'other' : i + ':' + [...tracks[i].children].indexOf(a);
        return where + '/' + document.querySelectorAll('.card-lead').length;
      };
      const go = (dir, held) => { nav.move(root, dir, held); tracks.forEach(t => t.getAnimations().forEach(a => a.finish())); return at(); };
      const first = tracks[1].children[0];
      nav.focusEl(first);
      const x = first.getBoundingClientRect().left;
      const seen = [go('left', true), go('left')];
      if (seen[1] === 'all1/1') {
        seen.push(Math.abs(document.activeElement.getBoundingClientRect().left - x) < 12); // in the first card's place (it is enlarged)
        document.activeElement.click();
        nav.focusEl(document.querySelectorAll('.screen')[1].firstElementChild);
        seen.push(opened, at());
        nav.restEl(document.querySelector('.card-lead'));
      }
      seen.push(go('right'), go('left'), go('left'), go('right'), go('left'), go('down'), go('left'));
      return seen;
    })()`), mode === 'p-desktop'
      ? ['1:0/0', 'menu/0', '0:0/0', 'menu/0', 'menu/0', '0:0/0', 'menu/0', 'menu/0', 'menu/0'] // «right» goes to what is beside the menu item
      : ['1:0/0', 'all1/1', true, 1, 'other/1', '1:0/0', 'all1/1', 'menu/0', '1:0/0', 'all1/1', '2:0/0', 'menu/0'], mode);
  // A series on a 16:9 TV: seasons | episodes in one row on the first screen, so the page stands still. "Down" gets to the
  // episode to watch, "left" from the first one to the open season, however far the seasons are scrolled; both turn like the posters do.
  win.setContentSize(1280, 720);
  assert.deepEqual(await page.executeJavaScript(`(async () => {
    while (innerHeight !== 720) await new Promise(r => setTimeout(r, 20));
    document.documentElement.className = 'p-android m-remote economy';
    const many = (n, cls, on) => Array.from({ length: n }, (_, i) => '<div tabindex="0" class="f ' + cls + (i === on ? ' active' : '') + '">' + (cls === 'chip' ? 'Season ' : '') + (i + 1) + '</div>').join('');
    document.body.innerHTML = '<div class="screen details"><div class="details-scroll"><div class="details-head wide"><div class="details-poster"></div>' +
      '<div class="details-info"><h1>Show</h1><p class="overview">' + 'word '.repeat(300) + '</p><div class="buttons"><button class="btn f">Play</button></div></div>' +
      '<div class="details-more"><div class="eps"><div class="eps-head"><b>Episodes</b></div><div class="eps-strip eps-seasons"><div class="chips">' + many(38, 'chip', 19) + '</div></div>' +
      '<div class="eps-strip"><div class="eps-grid">' + many(24, 'ep-btn', 2) + '</div></div></div></div></div><div style="height:3000px"></div></div></div>';
    const root = document.querySelector('.details'), scroll = document.querySelector('.details-scroll'), strips = [...document.querySelectorAll('.eps-strip')];
    const shown = () => {
      const r = document.activeElement.getBoundingClientRect(), p = document.activeElement.closest('.eps-strip').getBoundingClientRect();
      return r.left >= p.left - 1 && r.right <= p.right + 1 && r.top >= 0 && r.bottom <= innerHeight;
    };
    const at = () => document.activeElement.textContent;
    let seen = true;
    const go = (dir, n) => {
      let turns = 0;
      for (let i = 0; i < n; i++) {
        const was = strips.map(x => x.scrollLeft).join();
        nav.move(root, dir);
        if (strips.map(x => x.scrollLeft).join() !== was) turns++;
        seen = seen && shown();
      }
      return [at(), turns];
    };
    nav.focusFirst(root);
    const down = go('down', 1), end = go('right', 21), first = go('left', 23)[0], season = go('left', 1)[0], last = go('right', 18)[0], back = go('right', 1)[0];
    nav.move(root, 'up');
    const boxes = strips.map(x => x.getBoundingClientRect());
    return [down[0], end[0], end[1] > 0 && end[1] < 4, first, season, last, back, at(), seen, scroll.scrollTop, boxes[0].top === boxes[1].top && boxes[0].right <= boxes[1].left + 1];
  })()`), ['3', '24', true, '1', 'Season 20', 'Season 38', '3', 'Play', true, 0, true]);
  win.setContentSize(1280, 800);
  // Episodes known at once (searched for before): the row is filled before it is on the page.
  const episodes = buildSync({
    entryPoints: ['src/ui/episodes.ts'], bundle: true, globalName: 'episodes', write: false, define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
  await page.executeJavaScript(episodes + '\nvoid 0');
  assert.deepEqual(await page.executeJavaScript(`(() => {
    const got = episodes.episodesEl({ labels: [], watched: () => [], part: () => 0, tick() {}, last: '', info: '', play() {}, onFocusLost() {},
      more: { seasons: [1, 2], start: 2, load: () => ({ labels: ['S02E01', 'S02E02'], other: [], info: 'Toloka' }) } });
    return [got.el.querySelectorAll('.ep-btn').length, got.el.querySelector('.eps-info').textContent, got.season(), got.seasons];
  })()`), [2, 'Toloka', 2, [1, 2]]);
  // A TV with more than two seasons: the open one, the next one and «>» with the list of all; a season chosen there leads to its episodes.
  assert.deepEqual(await page.executeJavaScript(`(async () => {
    document.documentElement.className = 'p-android m-remote economy';
    const got = episodes.episodesEl({ labels: [], watched: () => [], part: () => 0, tick() {}, last: '', info: '', play() {}, onFocusLost() {},
      more: { seasons: [1, 2, 3, 4, 5], start: 5, load: s => ({ labels: ['S0' + s + 'E01', 'S0' + s + 'E02'], other: [], info: '' }) } });
    document.body.innerHTML = '<div class="screen details"><div class="details-head wide"><div class="details-more"></div></div></div>';
    const root = document.querySelector('.details');
    document.querySelector('.details-more').append(got.el);
    const row = () => [...got.el.querySelectorAll('.chip')].map(x => x.textContent.replace(/\\D*(\\d+)/, '$1') + (x.matches('.active') ? '*' : ''));
    const before = row();
    got.el.querySelector('.ep-btn').focus();
    nav.move(root, 'left');
    const more = document.activeElement.textContent;
    document.activeElement.click();
    const list = [...document.querySelectorAll('.modal-choice .btn')];
    list[1].click();
    await new Promise(r => setTimeout(r, 20));
    return [before, more, list.length, row(), got.season(), document.activeElement.dataset.ep, !document.querySelector('.modal-choice')];
  })()`), [['4', '5*', '>'], '>', 5, ['2*', '3', '>'], 2, 'S02E01', true]);
  // A phone: one button with the open season, which opens the list; the episodes scroll beside it on the same line.
  assert.deepEqual(await page.executeJavaScript(`(async () => {
    document.documentElement.className = 'p-android m-touch economy';
    const many = s => Array.from({ length: 20 }, (_, i) => 'S0' + s + 'E' + String(i + 1).padStart(2, '0'));
    const got = episodes.episodesEl({ labels: [], watched: () => [], part: () => 0, tick() {}, last: '', info: '', play() {}, onFocusLost() {},
      more: { seasons: [1, 2, 3], start: 1, load: s => ({ labels: many(s), other: [], info: '' }) } });
    document.body.innerHTML = '<div class="screen details"><div class="details-head wide" style="width:360px"><div class="details-info"><div class="details-more"></div></div></div></div>';
    document.querySelector('.details-more').append(got.el);
    const seasons = () => [...got.el.querySelectorAll('.chip')].map(x => x.textContent.replace(/[^0-9]/g, ''));
    const before = seasons();
    got.el.querySelector('.chip').click();
    const list = [...document.querySelectorAll('.modal-choice .btn')];
    list[1].click();
    await new Promise(r => setTimeout(r, 20));
    const chip = got.el.querySelector('.chip').getBoundingClientRect(), strip = got.el.querySelector('.eps-grid').parentElement;
    const eps = [...got.el.querySelectorAll('.ep-btn')].map(x => x.getBoundingClientRect());
    strip.scrollLeft = 1e6;
    return [before, list.length, seasons(), got.season(), eps.length, eps.every(r => r.top === eps[0].top), eps[0].left > chip.right, Math.abs(eps[0].top + eps[0].height / 2 - chip.top - chip.height / 2) < 2,
      strip.scrollLeft > 0, got.el.querySelector('.ep-btn:last-child').getBoundingClientRect().right <= strip.getBoundingClientRect().right + 1];
  })()`), [['1'], 3, ['2'], 2, 20, true, true, true, true, true]);
  // Opening a title: the poster starts where the card's is and lands where the page has its own; Back brings the card back.
  const flight = buildSync({
    stdin: { contents: "export * from './src/ui/fly'; export * from './src/router';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, globalName: 'fly', write: false, define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
  await page.executeJavaScript(flight + '\nvoid 0');
  assert.deepEqual(await page.executeJavaScript(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const box = el => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
    const near = (a, b) => a.every((x, i) => Math.abs(x - b[i]) <= 2);
    const src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="30"/>');
    const open = async (mode, margin = 300) => {
      document.documentElement.className = mode;
      document.body.innerHTML = '<div id="app"></div>';
      const list = document.createElement('div');
      list.innerHTML = '<div tabindex="0" class="card f" style="margin:' + margin + 'px"><div class="poster"><img src="' + src + '"></div></div>';
      await list.querySelector('img').decode();
      fly.reset({ el: list });
      const img = list.querySelector('img'), from = box(img);
      const s = { el: Object.assign(document.createElement('div'), { className: 'details' }) };
      const landing = fly.pushFlying(s), poster = s.el.querySelector('.fly');
      const start = !!poster && near(box(poster), from) && list.style.display === '' && getComputedStyle(s.el).opacity === '1' && getComputedStyle(s.el).animationName === 'none';
      const got = await landing;
      if (poster) await Promise.all(poster.getAnimations().map(a => a.finished)); // on a busy computer its clock starts later than the timer
      const landed = poster && box(poster);
      s.el.innerHTML = '<div class="details-head"><div class="details-poster"></div></div>';
      const end = !poster || near(box(s.el.querySelector('.details-poster')), landed);
      await wait(600);
      const hidden = list.style.display;
      const page = s.el.querySelector('.details-poster');
      if (poster) { page.innerHTML = '<img src="' + src + '">'; await page.firstChild.decode(); }
      const place = box(page);
      fly.back();
      const back = s.el.querySelector('.fly');
      const returns = !!back && near(box(back), place) && list.style.display === '';
      back?.getAnimations()[0].finish();
      const home = !!back && near(box(back), box(img));
      await wait(520);
      return [start, got === src, end, hidden, returns, home, list.style.display + img.style.visibility, !!document.querySelector('.details')];
    };
    window.flight = open;
    return [await open('p-android m-remote'), await open('p-android m-remote economy'), await open('p-desktop p-windows'), await open('p-desktop p-windows economy'), await open('p-desktop p-macos')];
  })()`), [[true, true, true, 'none', true, true, '', false], [false, false, true, 'none', false, false, '', false], [true, true, true, 'none', true, true, '', false], [false, false, true, 'none', false, false, '', false], [true, true, true, 'none', true, true, '', false]]);
  // A film given up while it loads: the shade over the picture goes together with it, not before it.
  const loadingScreen = buildSync({
    stdin: { contents: "export { buffering } from './src/ui/buffering';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, globalName: 'loadingScreen', write: false, define: { 'import.meta.env': '{}' },
  }).outputFiles[0].text;
  assert.deepEqual(await page.executeJavaScript(`(async () => {
    window.lumo = { os: 'win32', filmScreen: async () => false };
    ${loadingScreen}
    document.documentElement.className = 'p-desktop p-windows';
    document.body.innerHTML = '<div class="details"></div>';
    const s = { el: document.querySelector('.details') };
    const screen = loadingScreen.buffering(s, { id: 0, type: 'movie', title: 'Film', poster: null }, '', () => {});
    s.el.append(screen.el);
    const shade = () => +getComputedStyle(screen.el, '::after').opacity;
    const until = async f => { for (let i = 0; i < 300 && !f(); i++) await new Promise(r => setTimeout(r, 10)); return f(); };
    const shown = await until(() => !screen.el.matches('.curtain') && shade() === 1);
    screen.lift();
    const kept = shade() > 0.9;
    const gone = await until(() => !screen.el.isConnected);
    delete window.lumo;
    return [shown, kept, gone];
  })()`), [true, true, true]);
  // …with a finger: the poster has another place on a phone, on its side and on a tablet.
  const flies = [true, true, true, 'none', true, true, '', false];
  const resize = async (width, height) => {
    win.setContentSize(width, height);
    await page.executeJavaScript(`(async () => { while (innerWidth !== ${width} || innerHeight !== ${height}) await new Promise(r => setTimeout(r, 20)); })()`);
  };
  for (const size of [[360, 780], [780, 360], [800, 900]]) {
    await resize(...size);
    assert.deepEqual(await page.executeJavaScript(`flight('p-android m-touch', 100)`), flies, size.join('×'));
  }
  assert.deepEqual(await page.executeJavaScript(`flight('p-android m-touch economy', 100)`), [false, false, true, 'none', false, false, '', false]);
  await resize(1280, 800);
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
        const back = document.activeElement === tracks[0].children[6];
        nav.move(root, 'up');
        const onAll = document.activeElement.matches('.row-all');
        nav.move(root, 'down');
        nav.move(root, 'right');
        const right = document.activeElement === tracks[0].children[7];
        nav.move(root, 'down');
        return { index, downReads, onAll, back, right };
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
    assert.ok(result.downReads < 30, 'Down should not scan all 400 posters');
  }
  const screens = buildSync({
    bundle: true, write: false, define: { 'import.meta.env': '{}', __APP_VERSION__: '"test"' },
    stdin: { resolveDir: process.cwd(), contents: `
      import { movieRows } from './src/api/tmdb';
      import { proxyConfig, saveProxy } from './src/proxy';
      import { setPoster } from './src/proxyImages';
      import { openSection } from './src/screens/sections';
      import { openDetails } from './src/screens/details';
      import { openAll } from './src/screens/all';
      import { rowEl } from './src/ui/card';
      window.rowEl = rowEl;
      import { focusEl, move } from './src/nav';
      import { grabbed } from './src/input';
      import { back, current } from './src/router';
      import { saveSettings, setPosition, setProgress, write } from './src/store';
      Object.assign(window, { openDetails, focusEl, move, grabbed, current, saveSettings, setPosition, setProgress });
      window.testScreens = async () => {
        saveSettings({ tmdbKey: 'demo', autoPick: '0', posterTint: '0' });
        const cards = Array.from({ length: 80 }, (_, i) => ({
          type: 'movie', id: i + 1, title: 'Film ' + (i + 1), year: '2000', vote: 0, poster: null,
        }));
        const tick = () => new Promise(resolve => setTimeout(resolve, 0));
        const title = () => document.activeElement.querySelector('.card-title')?.textContent;
        const results = [];
        for (const mode of ['p-desktop', 'p-android m-remote']) {
          document.documentElement.className = mode;
          for (const key of ['favorites', 'history']) {
            write(key, cards);
            openSection(key);
            const root = current().el.querySelector('.content');
            const target = root.querySelectorAll('.grid .card')[39];
            focusEl(target);
            const top = root.scrollTop;
            target.click();
            await tick();
            back();
            const kept = document.activeElement === target && top > 0 && top === root.scrollTop;
            target.click();
            const remaining = cards.filter(c => c.id !== 40);
            write(key, [...remaining.slice(0, 29), cards[39], ...remaining.slice(29)]);
            back();
            const moved = title();
            document.activeElement.click();
            write(key, remaining);
            back();
            results.push({ mode, key, kept, moved, neighbour: title() });
          }
        }
        let listeners = 0, pages = 0;
        for (const method of ['addEventListener', 'removeEventListener']) {
          const original = document[method].bind(document);
          document[method] = (name, ...args) => {
            if (name === 'lumo:follows') listeners += method === 'addEventListener' ? 1 : -1;
            return original(name, ...args);
          };
        }
        const series = id => ({ ...cards[0], type: 'tv', id });
        openDetails(series(100));
        await tick();
        const subscribed = listeners;
        back();
        for (let id = 101; id <= 105; id++) {
          openDetails(series(id));
          back();
        }
        openAll({ title: 'All', load: async () => { pages++; return [cards[0]]; } }, [cards[0]]);
        back();
        await tick();
        let attempts = 0;
        movieRows.splice(0, movieRows.length, ...Array.from({ length: 5 }, (_, i) => ({
          title: 'Row ' + i,
          load: async () => {
            if (i === 0 && !attempts++) throw new Error('offline');
            return i === 0 || i === 4 ? [cards[i]] : [];
          },
        })));
        openSection('movies');
        await tick();
        const rows = current().el.querySelector('.rows');
        const later = rows.querySelector('.card-title')?.textContent;
        rows.querySelector('.row-failed button')?.click();
        await tick();
        const recovered = [...rows.querySelectorAll('.card:not(.card-all) .card-title')].map(el => el.textContent);
        movieRows[4].load = async () => [];
        attempts = 0;
        openSection('movies');
        await tick();
        const errors = current().el.querySelectorAll('.rows .error').length;

        // A title stands in one row of a section; a row left short goes on to its next pages.
        const at = (from, n) => cards.slice(from, from + n);
        movieRows.splice(0, movieRows.length,
          { title: 'A', load: async page => page > 1 ? [] : at(0, 20) },
          { title: 'B', load: async page => page > 3 ? [] : page === 3 ? at(30, 12) : at(page === 2 ? 2 : 0, 18) },
          { title: 'C', own: true, load: async page => page > 1 ? [] : at(0, 2) },
        );
        openSection('movies');
        await new Promise(resolve => setTimeout(resolve, 2500)); // the third row waits until two have risen
        const names = [...current().el.querySelectorAll('.rows .row')].map(row =>
          [...row.querySelectorAll('.card:not(.card-all) .card-title')].map(el => Number(el.textContent.slice(5))));
        current().el.querySelectorAll('.row-all')[1].click();
        await tick();
        const whole = [...current().el.querySelectorAll('.grid .card-title')].slice(0, 3).map(el => el.textContent);
        back();

        // Genre tiles: a row like the others for the remote, OK opens the whole list, Back returns to the tile.
        let genrePage = 0;
        movieRows.splice(0, movieRows.length,
          { title: 'A', load: async page => page > 1 ? [] : at(0, 20) },
          { title: 'Genres', load: async () => [], tiles: ['X', 'Y', 'Z'].map(title => ({
            title, load: async () => { if (!genrePage++) throw new Error('offline'); return genrePage > 2 ? [] : at(50, 5); },
          })) },
          { title: 'B', load: async page => page > 1 ? [] : at(20, 20) },
        );
        openSection('movies');
        await new Promise(resolve => setTimeout(resolve, 2500));
        const where = () => document.activeElement.textContent.trim();
        const go = dir => { move(current().el, dir); return where(); };
        focusEl(current().el.querySelector('.rows .card:not(.card-all)'));
        const tiles = [go('down'), go('right'), go('down').startsWith('Film'), go('up'), go('up').startsWith('Film')];
        focusEl(current().el.querySelector('.card-genre'));
        move(current().el, 'left');
        tiles.push(!!document.activeElement.closest('.menu'));
        const tile = current().el.querySelectorAll('.card-genre')[1];
        focusEl(tile);
        tile.click();
        await tick();
        tiles.push(!!current().el.querySelector('.error button'));
        current().el.querySelector('.error button').click();
        await tick();
        tiles.push(current().el.querySelectorAll('.grid .card').length);
        back();
        tiles.push(document.activeElement === tile);

        // Replace lazy posters on the same screen, including after the queue empties.
        saveProxy({ ...proxyConfig(), enabled: true, catalog: true });
        const observed = new Set();
        window.IntersectionObserver = class {
          observe(image) { observed.add(image); }
          unobserve(image) { observed.delete(image); }
        };
        const posters = document.createElement('div');
        document.body.append(posters);
        const pending = [];
        for (const id of [1, 2, null, 3, null]) {
          const image = new Image();
          image.loading = 'lazy';
          posters.replaceChildren(...(id ? [setPoster(image, String(id))] : []));
          await tick();
          pending.push(observed.size);
        }
        return { results, subscribed, listeners, pages, later, recovered, errors, pending, names, whole, tiles };
      };
    ` },
  }).outputFiles[0].text;
  const report = await page.executeJavaScript(`
    document.body.innerHTML = '<div id="app"></div><div id="toast"></div>';
    Object.defineProperty(window, 'localStorage', { value: {
      getItem(k) { return this[k] ?? null }, setItem(k,v) { this[k] = String(v) }, removeItem(k) { delete this[k] }
    } });
    window.lumo = { fetch: async () => ({ status: 200, text: JSON.stringify({ seasons: [{ season_number: 1, episode_count: 2 }] }) }) };
    ${screens}
    window.testScreens()
  `);
  console.log(report);
  for (const { kept, moved, neighbour } of report.results) {
    assert.ok(kept);
    assert.equal(moved, 'Film 40');
    assert.equal(neighbour, 'Film 30');
  }
  assert.equal(report.subscribed, 1);
  assert.equal(report.listeners, 0);
  assert.equal(report.pages, 1);
  assert.equal(report.later, 'Film 5');
  assert.deepEqual(report.recovered, ['Film 1', 'Film 5']);
  assert.equal(report.errors, 1);
  assert.deepEqual(report.pending, [1, 1, 0, 1, 0]);
  const run1 = (from, n) => Array.from({ length: n }, (_, i) => from + i);
  assert.deepEqual(report.names, [run1(1, 20), run1(31, 12), [1, 2]], 'no repeats between rows');
  assert.deepEqual(report.whole, ['Film 1', 'Film 2', 'Film 3'], '«Всі» keeps the whole list');

  assert.deepEqual(report.tiles, ['X', 'Y', true, 'Y', true, true, true, 5, true], 'genre tiles');

  // Reload the modules after setting the preload OS, as in a fresh desktop window.
  const run = script => page.executeJavaScript(script);
  const waitFor = async condition => {
    for (let i = 0; i < 100; i++) {
      if (await run(condition)) return;
      await new Promise(resolve => setTimeout(resolve, 16));
    }
    assert.fail(condition);
  };
  for (const os of ['darwin', 'win32']) {
    await page.loadURL('about:blank');
    await page.insertCSS(fs.readFileSync('src/styles.css', 'utf8'));
    const point = await run(`
      window.lumo = { os: '${os}' };
      Object.defineProperty(window, 'localStorage', { value: {
        getItem(k) { return this[k] ?? null }, setItem(k,v) { this[k] = String(v) }, removeItem(k) { delete this[k] }
      } });
      ${screens}
      ${platform}
      document.body.innerHTML = '<div id="app"><div class="screen with-menu"><div class="rows content"></div></div></div>';
      const cards = Array.from({ length: 20 }, (_, i) => ({ type: 'movie', id: i + 1, title: 'Film ' + i }));
      const row = rowEl('Home', cards, undefined, () => {});
      document.querySelector('.rows').append(row);
      const scroller = row.querySelector('.row-scroll');
      const prev = row.querySelector('.win-row-prev'), next = row.querySelector('.win-row-next');
      const visible = el => el && el.offsetWidth && getComputedStyle(el).visibility === 'visible'
        && Number(getComputedStyle(el).opacity) > 0;
      const wheel = shiftKey => !scroller.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true, cancelable: true, shiftKey, deltaY: 120
      }));
      let clicks = 0;
      const card = row.querySelector('.card');
      const measure = () => [
        card.querySelector('.poster').getBoundingClientRect().width,
        card.querySelector('.card-title').getBoundingClientRect().top,
        card.nextElementSibling.getBoundingClientRect().left,
        row.offsetHeight,
      ];
      row.querySelector('.row-track').addEventListener('click', event => {
        event.stopPropagation();
        clicks++;
      }, true);
      const rect = card.getBoundingClientRect();
      ({ x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) })
    `);
    const mouse = (type, dx = 0) => page.sendInputEvent({
      type, x: point.x + dx, y: point.y, button: 'left', clickCount: 1,
    });
    assert.equal(await run('wheel(false)'), false, 'plain wheel');
    assert.equal(await run('scroller.scrollLeft'), 0);
    assert.equal(await run('!!visible(next)'), false);
    mouse('mouseMove');
    await waitFor('visible(next)');
    if (os === 'win32') {
      const before = await run('measure()');
      await run("card.classList.add('focused')");
      await waitFor('measure()[0] > card.clientWidth * 1.04');
      const after = await run('measure()');
      assert.deepEqual(after.slice(1), before.slice(1), 'zoom keeps caption, neighbour and row stable');
      await run("card.classList.remove('focused')");
    }
    assert.ok(await run("getComputedStyle(next).backgroundImage.startsWith('radial-gradient')"));
    assert.equal(await run('!!visible(prev)'), false);
    await run('next.click()');
    await waitFor('scroller.scrollLeft > scroller.clientWidth / 2 && visible(prev)');
    await run('prev.click()');
    await waitFor('scroller.scrollLeft === 0');
    // Chromium waits for a blocking listener before it starts a swipe: on a Mac there must be none at rest.
    const blocking = async () => {
      const { result } = await page.debugger.sendCommand('Runtime.evaluate', { expression: '[window, document, scroller, row]' });
      let count = 0;
      for (let i = 0; i < 4; i++) {
        const target = await page.debugger.sendCommand('Runtime.callFunctionOn', {
          objectId: result.objectId, functionDeclaration: `function () { return this[${i}] }` });
        const { listeners } = await page.debugger.sendCommand('DOMDebugger.getEventListeners', { objectId: target.result.objectId });
        count += listeners.filter(l => l.type === 'wheel' && !l.passive).length;
      }
      return count;
    };
    const shift = type => run(`document.body.dispatchEvent(new KeyboardEvent('${type}', {
      bubbles: true, key: 'Shift', shiftKey: ${type === 'keydown'} })), 0`);
    page.debugger.attach();
    assert.equal(await blocking(), os === 'win32' ? 1 : 0, os + ' wheel at rest');
    await shift('keydown');
    assert.equal(await blocking(), 1, os + ' wheel with Shift');
    assert.equal(await run('wheel(true)'), true);
    await waitFor('scroller.scrollLeft > 0');
    await run('scroller.scrollLeft = scroller.scrollWidth');
    await waitFor('next.hidden && !prev.hidden');
    await run('scroller.scrollLeft = 0');
    await waitFor('prev.hidden');
    if (os === 'darwin') {
      // [default prevented, scrollLeft after our handler] for a synthetic event, which scrolls nothing natively
      const wheelAt = (target, init) => run(`(() => {
        scroller.scrollLeft = 100;
        const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...${JSON.stringify(init)} });
        ${target}.dispatchEvent(event);
        return [event.defaultPrevented, scroller.scrollLeft];
      })()`);
      assert.deepEqual(await wheelAt('card', { deltaX: 30, deltaY: 4 }), [false, 100], 'trackpad stays native');
      assert.deepEqual(await wheelAt('card', { deltaX: 30, shiftKey: true }), [false, 100], 'system Shift+wheel stays native');
      assert.deepEqual(await wheelAt('card', { deltaY: 30, shiftKey: true }), [true, 130], 'Shift+wheel left vertical');
      assert.deepEqual(await wheelAt('card', { deltaY: 30, shiftKey: true, cancelable: false }), [false, 100], 'native gesture under way');
      assert.deepEqual(await wheelAt('card', { deltaY: 30, ctrlKey: true, shiftKey: true }), [false, 100], 'pinch');
      assert.deepEqual(await wheelAt('next', { deltaX: 30 }), [true, 130], 'swipe over an arrow');
      assert.deepEqual(await wheelAt('next', { deltaY: 30 }), [false, 100], 'vertical over an arrow');
      await shift('keyup');
      assert.equal(await blocking(), 0, 'Shift released');
      await run('scroller.scrollLeft = 0');
      // Real input: Chromium scrolls the row by itself, exactly once.
      page.sendInputEvent({ type: 'mouseWheel', x: point.x, y: point.y, deltaX: -60, deltaY: 0, hasPreciseScrollingDeltas: true, canScroll: true });
      await waitFor('scroller.scrollLeft > 0');
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.equal(await run('scroller.scrollLeft'), 60, 'native horizontal scrolling is not doubled');
      // ...and a small step takes over from a running glide.
      await run('scroller.scrollLeft = 0; next.click()');
      await waitFor('scroller.scrollLeft > 20');
      const stopped = await run(`(() => {
        card.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 1 }));
        return scroller.scrollLeft;
      })()`);
      await new Promise(resolve => setTimeout(resolve, 100));
      assert.equal(await run('scroller.scrollLeft'), stopped);
      await run('scroller.scrollLeft = 0');
      // Control+click opens the menu and must not start a drag.
      assert.equal(await run(`(() => {
        const event = (type, x) => card.dispatchEvent(new PointerEvent(type, {
          bubbles: true, pointerType: 'mouse', pointerId: 1, button: 0, ctrlKey: true, clientX: x }));
        event('pointerdown', 300); event('pointermove', 200); event('pointerup', 200);
        return scroller.scrollLeft;
      })()`), 0);
    }
    mouse('mouseDown');
    mouse('mouseMove', -40);
    await waitFor('scroller.scrollLeft > 0');
    if (os === 'darwin') {
      assert.equal(await run(`!card.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true, cancelable: true, deltaX: 5 }))`), true, 'Magic Mouse while dragging');
    }
    mouse('mouseUp', -40);
    await waitFor('!scroller.classList.contains("dragging")');
    assert.equal(await blocking(), os === 'win32' ? 1 : 0, os + ' wheel after a drag');
    page.debugger.detach();
    assert.equal(await run('clicks'), 0, os);
    await run('scroller.scrollLeft = 0');
    mouse('mouseDown');
    mouse('mouseUp');
    await waitFor('clicks === 1');

    // A series on a computer: «i» first, the focus on «Продовжити», icons with tooltips, seasons | episodes in one row.
    await run(`(async () => {
      saveSettings({ tmdbKey: 'demo', autoPick: '0', posterTint: '0' });
      lumo.fetch = async (url) => ({ status: 200, text: JSON.stringify(/\\/movie\\//.test(url) ? { title: 'Film', release_date: '2000-05-01' } : { name: 'Show', overview: 'word '.repeat(150),
        seasons: [3, 24, 5].map((n, i) => ({ season_number: i + 1, episode_count: n })), last_episode_to_air: { season_number: 3, episode_number: 5, air_date: '2003-01-01' }, status: 'Returning Series' }) });
      const eps = [3, 24, 5].flatMap((n, s) => Array.from({ length: n }, (_, i) => 'S0' + (s + 1) + 'E' + String(i + 1).padStart(2, '0')));
      const tv = { type: 'tv', id: 7, title: 'Show', year: '2000', vote: 0, poster: null };
      setProgress({ card: tv, hash: 'x', torrent: 'Show.S01-S03.1080p', label: 'S02E05', watched: 4, total: 32, at: 1, eps });
      setPosition('tv:7:S02E05', { p: 754, d: 3000, t: 1 });
      document.body.innerHTML = '<div id="app"></div><div id="toast"></div>';
      openDetails(tv);
      window.$ = x => document.querySelector(x);
      window.names = () => [...document.querySelectorAll('.buttons .btn')].map(x => x.dataset.b).join();
      window.chipsNow = () => [...document.querySelectorAll('.eps .chip')].map(x => x.textContent.replace(/\\D*(\\d+)/, '$1') + (x.matches('.active') ? '*' : '')).join();
      window.strip = () => $('.eps-grid').parentElement;
      window.middle = x => { const r = $(x).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; };
      window.at = () => document.activeElement.dataset.ep || document.activeElement.dataset.b || document.activeElement.textContent;
    })()`);
    await waitFor("!!$('.ep-btn') && !$('.landed')");
    await waitFor("$('.details-head').getAnimations({ subtree: true }).every(a => a.playState !== 'running')");
    assert.deepEqual(await run('[names(), at(), chipsNow()]'), ['info,prog,fresh,find,follow,fav', 'prog', '2*,3,>'], os);
    const tips = () => run("['info', 'follow', 'fav'].map(b => $('[data-b=' + b + ']').title)");
    assert.deepEqual(await tips(), ['Інформація', 'Стежити', 'В закладки']);
    await run("$('[data-b=fav]').click()");
    assert.equal((await tips())[2], 'У закладках');
    assert.equal(await run("[...document.querySelectorAll('.details .words, .details .eps-info')].some(x => x.offsetWidth)"), false, 'words are in the tooltips and in «i»');
    // any window: the row stays whole and in line, also after the window was larger (sizes are in rem there)
    for (const size of [[1920, 1080], [960, 600], [1280, 800]]) {
      await resize(...size);
      const page = await run(`(() => {
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), box = x => $(x).getBoundingClientRect();
        const all = [...document.querySelectorAll('.ep-btn')].map(x => x.getBoundingClientRect()), chip = box('.eps .chip'), p = box('.details-poster');
        return [all.length, all.every(r => r.top === all[0].top), Math.abs(all[0].top + all[0].height / 2 - chip.top - chip.height / 2) < 2, Math.abs(strip().offsetHeight - 4.6 * rem) < 2,
          chip.right < strip().getBoundingClientRect().left, Math.abs(chip.left - p.left) < 2, [p.left, p.width, p.height].map(x => Math.round(x / rem)), box('.buttons').right <= innerWidth && box('[data-b=fav]').right <= box('.buttons').right + 1,
          getComputedStyle($('.overview')).display];
      })()`);
      assert.deepEqual(page, [24, true, true, true, true, true, [7, 22, 33], true, 'block'], os + ' ' + size.join('×'));
    }
    // the keys: down to the episode to watch, left past the line to the seasons, right along the episodes, always in sight
    assert.deepEqual(await run(`(async () => {
      const root = $('.details'), seen = [];
      const go = (dir, n = 1) => { for (let i = 0; i < n; i++) move(root, dir); seen.push(at()); };
      focusEl($('[data-b=prog]'));
      go('left'); go('right'); go('down'); go('left', 5); go('left'); go('right'); go('right', 23);
      await new Promise(r => setTimeout(r, 700));
      const a = document.activeElement.getBoundingClientRect(), p = strip().getBoundingClientRect();
      return [seen, a.left >= p.left && a.right < p.right - 20];
    })()`), [['info', 'prog', 'S02E05', '>', 'Сезон 2', 'Сезон 3', 'S02E24'], true], os + ' keys');
    // the mouse: a click on an episode of a row that can be dragged, dragging, the arrows, both ways of the wheel
    await run(`strip().scrollLeft = 0; window.played = [];
      $('.eps-grid').addEventListener('click', e => { e.stopPropagation(); played.push(e.target.closest('.ep-btn')?.dataset.ep); }, true)`);
    const ep = await run("middle('.ep-btn:nth-child(4)')");
    const input = (type, dx = 0, more = {}) => page.sendInputEvent({ type, x: ep.x + dx, y: ep.y, button: 'left', clickCount: 1, ...more });
    input('mouseMove'); input('mouseDown'); input('mouseUp');
    await waitFor("played.join() === 'S02E04'");
    await waitFor("getComputedStyle($('.eps > .win-row-next')).opacity === '1' && $('.eps > .win-row-prev').hidden");
    input('mouseDown'); input('mouseMove', -60); input('mouseMove', -120);
    await waitFor('strip().scrollLeft > 60');
    input('mouseUp', -120);
    await waitFor("!$('.eps .dragging')");
    assert.equal(await run('played.length'), 1, 'dragging is not a click');
    assert.ok(await run("Math.abs($('.eps > .win-row-prev').getBoundingClientRect().left - strip().getBoundingClientRect().left) < 2"), 'the arrow is beside the episodes, not over the seasons');
    await run('strip().scrollLeft = 0');
    input('mouseWheel', 0, { deltaX: -90, deltaY: 0, hasPreciseScrollingDeltas: true, canScroll: true });
    await waitFor("strip().scrollLeft > 0 && $('.details-scroll').scrollTop === 0");
    await new Promise(resolve => setTimeout(resolve, 1000)); // Chromium keeps a gesture with the scroller it began in
    // the wheel is handled by the compositor: it has to be told of the new height first
    await run("$('.details-rows').style.minHeight = '3000px'; new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50))))");
    const left = await run('strip().scrollLeft');
    input('mouseWheel', 0, { deltaX: 0, deltaY: -90, hasPreciseScrollingDeltas: true, canScroll: true });
    await waitFor("$('.details-scroll').scrollTop > 0");
    assert.equal(await run('strip().scrollLeft'), left, 'the page scrolls over the episodes');
    await run("$('.details-scroll').scrollTop = 0");
    // «>»: all the seasons
    await run("$('.eps-all .chip').click()");
    assert.equal(await run("document.querySelectorAll('.modal-choice .btn').length"), 3);
    await run("document.querySelectorAll('.modal-choice .btn')[0].click()");
    await waitFor("chipsNow() === '1*,2,>' && document.querySelectorAll('.ep-btn').length === 3");
    // «i»: closed by its button, Esc and a click beside it; the focus comes back
    const closed = async (how, close) => {
      await run("focusEl($('[data-b=info]')); $('[data-b=info]').click()");
      assert.ok(await run("$('.modal-info .info-raw').textContent === 'Show.S01-S03.1080p'"), how);
      await close();
      await waitFor("!$('.modal-overlay') && at() === 'info'");
    };
    await closed('button', () => run("$('.modal-info .btn').click()"));
    await closed('Esc', () => run("grabbed('back')"));
    await closed('beside', async () => {
      for (const type of ['mouseDown', 'mouseUp']) page.sendInputEvent({ type, x: 5, y: 700, button: 'left', clickCount: 1 });
    });
    // a low window: «i» is read from the beginning, «down» gets to its button
    await resize(1280, 300);
    await run("$('[data-b=info]').click()");
    assert.deepEqual(await run("(b => [b.scrollTop, b.scrollHeight > b.clientHeight + 24])($('.modal-info'))"), [0, true]);
    await run("grabbed('down')");
    await waitFor("$('.modal-info .btn').getBoundingClientRect().bottom <= $('.modal-info').getBoundingClientRect().bottom");
    await run("grabbed('back')");
    await resize(1280, 800);
    await run("openDetails({ type: 'movie', id: 8, title: 'Film', year: '2000', vote: 0, poster: null })");
    await waitFor("!!current().el.querySelector('.buttons')");
    assert.deepEqual(await run("[...current().el.querySelectorAll('.buttons .btn')].map(x => x.dataset.b).concat(at())"), ['info', 'find', 'fav', 'find'], os + ' film');
    await resize(1280, 800);
    // the mouse on the posters below: they rise to the middle, the poster stays at the pointer sideways; above them they go back
    await run(`(() => {
      lumo.fetch = async () => ({ status: 200, text: JSON.stringify({ title: 'Film', release_date: '2000-05-01', overview: 'word '.repeat(60),
        recommendations: { results: Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, media_type: 'movie', title: 'Other ' + i, release_date: '2001-01-01' })) } }) });
      openDetails({ type: 'movie', id: 9, title: 'Film', year: '2000', vote: 0, poster: null });
      window.$$ = x => current().el.querySelector(x);
      window.raised = () => !!$$('.in-rows');
      window.under = (x, y) => document.elementFromPoint(x, y)?.closest('.card')?.querySelector('.card-title').textContent;
      window.centred = () => (r => Math.abs(r.top + r.bottom - innerHeight) < 4)($$('.details-rows').getBoundingClientRect());
      window.rest = () => new Promise(done => { let last, same = 0; const look = () => { const r = $$('.details-rows .card').getBoundingClientRect(), now = r.left + ' ' + r.top;
        same = now === last ? same + 1 : 0; last = now; same > 5 ? done() : requestAnimationFrame(look); }; look(); });
    })()`);
    await waitFor("!!$$('.details-rows .card') && !$$('.landed')");
    await run('rest()');
    const point2 = (n, dy) => run(`(r => ({ x: Math.round(r.left + r.width / 2), y: Math.round(Math.min(innerHeight - 4, r.top + r.height * ${dy})) }))(document.querySelectorAll('.details-rows')[document.querySelectorAll('.details-rows').length - 1].querySelectorAll('.card')[${n}].getBoundingClientRect())`);
    const go = async (p) => { page.sendInputEvent({ type: 'mouseMove', globalX: p.x, globalY: p.y, ...p }); await new Promise(r => setTimeout(r, 60)); };
    const home = await run("[$$('.row-scroll').scrollLeft, Math.round($$('.details-rows').getBoundingClientRect().top)]");
    await go({ x: 640, y: 40 }); // the first one has nothing to be counted from: no movement
    await go({ x: 640, y: 50 });
    // Back after the mouse goes to the main button, not to the last one (the focus follows the mouse: main.ts)
    await run("$$('.details-rows .card').focus({ preventScroll: true })");
    await go(await point2(0, 0.5));
    await waitFor('raised()');
    await run('rest().then(() => current().onBack())');
    assert.deepEqual(await run('[raised(), at()]'), [false, 'find'], os + ' back after the mouse');
    await go({ x: 640, y: 40 });
    await run('rest()');
    for (const [n, dy] of [[0, 0.1], [2, 0.5], [5, 0.3], [4, 0.95]]) {
      const p = await point2(n, dy), what = `${os} poster ${n} at ${dy}`;
      await go(p);
      await waitFor('raised()');
      await run('rest()');
      assert.ok(await run('centred()'), what + ': in the middle');
      assert.equal(await run(`under(${p.x}, innerHeight / 2)`), 'Other ' + n, what);
      assert.deepEqual(await run("[getComputedStyle($$('.details-head')).opacity, Math.abs($$('.details-rows').getBoundingClientRect().width - innerWidth * 1.25) < 12]"), ['0', true], what);
      assert.ok(await run("(r => r.right <= innerWidth + 1 && r.right > innerWidth - 20)($$('.details-rows .win-row-next').getBoundingClientRect())"), what + ': the arrow is in the window');
      await go({ x: p.x + 3, y: p.y });
      assert.ok(await run('raised()'), what + ' stays');
      await go({ x: p.x, y: 40 }); // below the title bar of a Mac
      assert.ok(!(await run('raised()')), what + ': above');
      await run('rest()');
      assert.deepEqual(await run("[$$('.row-scroll').scrollLeft, Math.round($$('.details-rows').getBoundingClientRect().top)]"), home, what + ': as it was');
    }
    // a low window cuts the posters off: raised they fit
    await resize(1280, 600);
    await run('rest()');
    await go(await point2(2, 0.95));
    await waitFor('raised()');
    await run('rest()');
    assert.ok(await run("$$('.details-rows .card:nth-child(3)').lastElementChild.getBoundingClientRect().bottom <= innerHeight + 1"), os + ' caption in the window');
    await go({ x: 640, y: 40 });
    await resize(1280, 800);
    await run('rest()');
    // in the middle the row has left the pointer: a click and a sideways swipe below it are still for the poster above the pointer
    await run(`(() => { window.opened = []; $$('.details-rows').addEventListener('click', e => { opened.push(e.target.closest('.card').querySelector('.card-title').textContent); e.stopPropagation(); }, true);
      document.querySelectorAll('.card').forEach(x => x.classList.remove('focused')); $$('.details-rows .card:nth-child(3)').classList.add('focused'); $$('.details-rows .card:nth-child(3)').focus({ preventScroll: true }); })()`); // as main.ts does for a mouse
    const low = { ...await point2(2, 0.5), y: 796 };
    const tap = async (p) => { await go(p); for (const type of ['mouseDown', 'mouseUp']) page.sendInputEvent({ type, button: 'left', clickCount: 1, ...p }); await new Promise(r => setTimeout(r, 60)); };
    await go(await point2(2, 0.5));
    await waitFor('raised()');
    await run('rest()');
    assert.ok(await run("$$('.details-rows').getBoundingClientRect().bottom < 796"), os + ' the pointer is below the row');
    await tap({ x: low.x + 400, y: 796 });
    assert.deepEqual(await run('opened'), [], os + ' a click beside the poster');
    await tap(low);
    assert.deepEqual(await run('opened'), ['Other 2'], os + ' a click below the poster');
    assert.ok(await run("document.activeElement === $$('.details-rows .card:nth-child(3)')"), os + ' the poster keeps the focus');
    const was = await run("$$('.row-scroll').scrollLeft");
    await run("$$('.details-scroll').dispatchEvent(new WheelEvent('wheel', { deltaX: 120, deltaY: 1, clientX: 640, clientY: 796 }))");
    assert.deepEqual(await run("[raised(), Math.round($$('.row-scroll').scrollLeft)]"), [true, Math.round(was + 120)], os + ' a swipe below the row');
    await run("$$('.row-scroll').scrollLeft = 0");
    await go({ x: 640, y: 40 });
    await run('rest()');
    // the wheel brings the page back too, and the poster that is under a resting mouse then does not raise the row again
    const spot = await point2(2, 0.5);
    await go(spot);
    await waitFor('raised()');
    await run("$$('.details-scroll').dispatchEvent(new WheelEvent('wheel', { deltaY: 1 })); rest()");
    await go({ x: spot.x + 2, y: spot.y });
    await new Promise(r => setTimeout(r, 200));
    assert.ok(!(await run('raised()')), os + ' resting');
    await go(await point2(3, 0.5));
    await waitFor('raised()');
    await go({ x: 640, y: 40 });
    await run('rest()');
    // a hand that goes on down after the first touch still ends on a poster; one that only passes by raises nothing
    const [edge, deep] = [await point2(3, 0.03), await point2(3, 0.9)];
    await go(edge);
    await go(deep);
    await waitFor('raised()');
    await run('rest()');
    assert.equal(await run(`under(${deep.x}, innerHeight / 2)`), 'Other 3', os + ' going on down');
    await go({ x: 640, y: 40 });
    await run('rest()');
    await go(edge);
    await go({ x: 640, y: 40 });
    await new Promise(r => setTimeout(r, 200));
    assert.ok(!(await run('raised()')), os + ' passing by');
    await go({ x: 640, y: 40 });
  }
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
