// Exercise the handoff with a fake child and inert files on every platform.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { install, cleanup } = require('../desktop/win-update.cjs');

async function test() {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'lumo-win-test-'));
  const dir = path.join(userData, 'win-update');
  const download = file => fs.writeFile(file, 'dummy');
  try {
    await cleanup(userData);
    const failure = new Error('spawn failed');
    await assert.rejects(install(userData, download, () => {
      const child = new EventEmitter();
      setImmediate(() => child.emit('error', failure));
      return child;
    }), failure);
    assert.deepEqual(await fs.readdir(dir), []);

    await assert.rejects(install(userData, async file => {
      await download(file);
      throw new Error('partial download');
    }, assert.fail), /partial download/);
    assert.deepEqual(await fs.readdir(dir), []);

    const child = new EventEmitter();
    let launched = false;
    let detached = false;
    child.unref = () => { detached = true; };
    await install(userData, download, (file, args, options) => {
      assert.equal(path.dirname(file), dir);
      assert.deepEqual(args, ['/S', '--force-run']);
      assert.deepEqual(options, { detached: true, stdio: 'ignore' });
      setImmediate(() => {
        launched = true;
        child.emit('spawn');
      });
      return child;
    });
    assert.ok(launched && detached);
    const [installer] = await fs.readdir(dir);
    assert.equal(await fs.readFile(path.join(dir, installer), 'utf8'), 'dummy');

    const other = 'Lumo-Setup-other.exe';
    await download(path.join(dir, other));
    await cleanup(userData);
    assert.deepEqual(await fs.readdir(dir), [other]);
    console.log('Windows update passed');
  } finally {
    await fs.rm(userData, { recursive: true, force: true });
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
