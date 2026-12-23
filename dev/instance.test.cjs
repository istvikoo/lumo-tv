// Run with Node. Both Electron processes share a disposable profile and a blank page.
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const link = 'lumo://test';

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-instance-'));
  try {
    const result = spawnSync(require('electron'), [__filename], {
      env: { ...process.env, LUMO_TEST_PROFILE: profile }, stdio: 'inherit', timeout: 20000,
    });
    assert.equal(result.status, 0, String(result.error || result.signal || 'Electron test failed'));
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
  return;
}

const { app, BrowserWindow } = require('electron');
app.setPath('userData', process.env.LUMO_TEST_PROFILE);
app.setAsDefaultProtocolClient = () => true;
process.env.LUMO_DEV_URL = 'about:blank';
require('../desktop/main.cjs');
if (process.argv.includes(link)) {
  if (app.hasSingleInstanceLock()) app.exit(1);
  return;
}

app.whenReady().then(async () => {
  const [win] = BrowserWindow.getAllWindows();
  if (win.webContents.isLoading()) await once(win.webContents, 'did-finish-load');
  if (!win.isVisible()) await once(win, 'show');
  const received = win.webContents.executeJavaScript('new Promise(resolve => window.lumo.onUrl(resolve))');
  win.hide();
  const child = spawn(process.execPath, [__filename, link], { stdio: 'inherit' });
  const [[code], url] = await Promise.all([once(child, 'exit'), received]);
  assert.equal(code, 0);
  assert.equal(url, link);
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  assert.ok(win.isVisible());
  // a file dropped on the window must not replace Lumo and get its bridge
  const blocked = (url) => {
    let stopped = false;
    win.webContents.emit('will-navigate', { preventDefault: () => (stopped = true) }, url);
    return stopped;
  };
  assert.equal(blocked('file:///tmp/other.html'), true);
  assert.equal(blocked('https://example.com/'), true);
  assert.equal(blocked(win.webContents.getURL()), false);
  console.log('Single instance and link forwarding passed');
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
