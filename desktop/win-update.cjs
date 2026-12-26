const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');

const installer = /^Lumo-Setup-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.exe$/;

async function install(userData, download, launch = spawn) {
  const dir = path.join(userData, 'win-update');
  await fs.mkdir(dir, { recursive: true });
  if (!(await fs.lstat(dir)).isDirectory()) throw new Error('Invalid update directory');
  const file = path.join(dir, `Lumo-Setup-${randomUUID()}.exe`);
  try {
    await download(file);
    const child = launch(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore' });
    // once rejects on an asynchronous spawn error.
    await once(child, 'spawn');
    child.unref();
  } catch (error) {
    await fs.unlink(file).catch(() => {});
    throw error;
  }
}

async function cleanup(userData) {
  const dir = path.join(userData, 'win-update');
  const stat = await fs.lstat(dir).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat?.isDirectory()) return;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || !installer.test(entry.name)) continue;
    // NSIS can still hold the executable open. Retry on the next startup.
    await fs.unlink(path.join(dir, entry.name)).catch(() => {});
  }
}

module.exports = { install, cleanup };
