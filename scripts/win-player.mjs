import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const url = 'https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/20261210/mpv-x86_64-20261210-git-afd386480c.7z';
const archiveHash = 'f91b579ecbbf620c7dcd4de100e5a79589fb5ea224e9d2e95c78c792d5eea63a';
const playerHash = '96339a3869bdbaeb4dde87bd38bada73dfdd7ac36a9b8b3139a27d947e5dc1f0';
const directory = fileURLToPath(new URL('../vendor/win-player/', import.meta.url));
const target = path.join(directory, 'mpv.exe');
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

if (fs.existsSync(target) && sha256(target) === playerHash) {
  console.log('✓ mpv.exe');
} else {
  fs.mkdirSync(directory, { recursive: true });
  const temp = fs.mkdtempSync(path.join(directory, 'download-'));
  try {
    const archive = path.join(temp, 'mpv.7z');
    execFileSync('curl', ['-fsSL', '--retry', '3', '-o', archive, url], { stdio: 'inherit' });
    if (sha256(archive) !== archiveHash) throw new Error('SHA-256 архіву mpv не збігається');
    // Windows and macOS ship bsdtar with 7z support.
    execFileSync('tar', ['-xf', archive, '-C', temp, 'mpv.exe'], { stdio: 'inherit' });
    const player = path.join(temp, 'mpv.exe');
    if (sha256(player) !== playerHash) throw new Error('SHA-256 mpv.exe не збігається');
    fs.renameSync(player, target);
    console.log('✓ mpv.exe');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
