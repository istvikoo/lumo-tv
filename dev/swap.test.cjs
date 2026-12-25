// node dev/swap.test.cjs: the Mac update swap on dummy apps in a temporary folder.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const swap = require('../desktop/swap.cjs');

if (process.platform !== 'darwin') process.exit(0);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumo swap ' "));
  const app = path.join(dir, 'Lumo.app'), fresh = path.join(dir, '.Lumo-update.app');
  const put = (where, text) => { fs.mkdirSync(where, { recursive: true }); fs.writeFileSync(path.join(where, 'v'), text); };
  const version = () => fs.readFileSync(path.join(app, 'v'), 'utf8');
  try {
    put(app, 'old');
    put(app + '.old', 'left over');
    put(fresh, 'new');
    const lumo = spawn('sleep', ['1']);
    const done = once(swap(lumo.pid, app, fresh), 'exit');
    await new Promise(r => setTimeout(r, 400));
    assert.equal(version(), 'old', 'waits for Lumo to quit');
    await done;
    assert.equal(version(), 'new');
    assert.deepEqual(fs.readdirSync(dir), ['Lumo.app']);

    await once(swap(lumo.pid, app, fresh), 'exit'); // nothing to install: the app stays
    assert.equal(version(), 'new');
    assert.deepEqual(fs.readdirSync(dir), ['Lumo.app']);
    console.log('Update swap passed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
