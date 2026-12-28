#!/usr/bin/env node
// Publish a GitHub release that Lumo installs by itself (src/update.ts):
//   npm run release -- "Нотатки українською, кожен пункт з нового рядка"
//   npm run release -- --android-only "…"     (Windows PC: no Mac build)
//   npm run release -- --no-windows "…"       (Android and Mac)
//   npm run release -- --mac-only "…"         (no APK, no Windows; "Latest" stays on the release with the APK)
//   npm run release -- --dry-run "…"          (tests + build + check, publish nothing)
//
// The repository is PUBLIC, so are its releases: these builds carry NO private values.
// Every VITE_* from .env.local is emptied for the build; devices get keys and servers from the
// gist (its address is stored on the device: the gist sets "configUrl" itself). Before uploading,
// the built files are searched for every value of .env.local; one hit = nothing is published.
// Afterwards the usual `npm run apk` / `npm run mac` builds (with keys) are not touched.
import { loadKey, signFiles } from './sign-release.mjs';
import { generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const args = process.argv.slice(2);
const androidOnly = args.includes('--android-only');
const macOnly = args.includes('--mac-only');
const noWindows = macOnly || args.includes('--no-windows');
const dry = args.includes('--dry-run');
const notes = args.filter((a) => !a.startsWith('--')).join('\n').trim();
const win = process.platform === 'win32';

const die = (msg) => {
  console.error('✗ ' + msg);
  process.exit(1);
};
const sh = (cmd, cmdArgs, opts = {}) =>
  execFileSync(cmd, cmdArgs, { stdio: 'inherit', shell: win, ...opts });
const out = (cmd, cmdArgs) => execFileSync(cmd, cmdArgs, { shell: win }).toString().trim();

if (macOnly && androidOnly) die('--mac-only і --android-only разом не працюють');
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const gradle = fs.readFileSync('android/app/build.gradle', 'utf8');
if (!gradle.includes(`versionName "${version}"`)) die(`build.gradle versionName ≠ ${version}`);
const tag = 'v' + version;
const head = out('git', ['rev-parse', 'HEAD']);
if (!notes && !dry) die('Додай нотатки: npm run release -- "що нового"');

// the tag must point at a commit that is on GitHub
if (!dry) {
  if (out('git', ['status', '--porcelain', '--untracked-files=no'])) die('Є незакомічені зміни');
  out('git', ['fetch', '-q', 'origin']);
  if (out('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).toLowerCase() !== 'istvikoo/lumo-tv')
    die('Перевір репозиторій GitHub');
  if (out('gh', ['api', 'repos/istvikoo/lumo-tv/immutable-releases', '--jq', '.enabled']) !== 'true')
    die('GitHub Immutable Releases вимкнено');
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', head, 'origin/main'], { shell: win });
  } catch {
    die('Спершу запуш коміт на GitHub (HEAD немає в origin/main)');
  }
  try {
    out('gh', ['release', 'view', tag]);
    die(`Реліз ${tag} уже є`);
  } catch {
    /* not there: good */
  }
}

// private values to keep out of the build
const secrets = [];
// Only the public report URL may share a hostname with private sync settings.
const reportUrl = 'https://sync.istvi1.pp.ua/stats/report';
const env = { ...process.env };
if (fs.existsSync('.env.local')) {
  for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(VITE_[A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    env[m[1]] = ''; // process env wins over .env files in Vite
    const v = m[2].trim().replace(/^["']|["']$/g, '');
    if (v.length >= 4) secrets.push(v);
    try {
      const u = new URL(v); // hosts alone too
      if (u.hostname.length >= 6) secrets.push(u.hostname);
    } catch {
      /* not a URL */
    }
  }
}
if (!secrets.length) console.warn('! .env.local не знайдено: нема з чим звірити збірку');
// the public build's catalog: the TMDB proxy (proxy/tmdb-worker.js, Cloudflare) adds the key itself, so the
// catalog works at once without a key on the device. Not a secret: it only reads the catalog, rate-limited.
env.VITE_STATS_URL = reportUrl;
env.VITE_TMDB_API = 'https://lumo-tmdb.lumo-appapi.workers.dev/3';

// Firebase (sync with own accounts) goes into the public build too, at the user's request (2026-12-10): its web key is
// not a secret — it only names the project; firebase/firestore.rules keep every account to its own data. These two
// values are therefore not searched for below; every other .env.local value still is.
const PUBLIC = ['VITE_FB_API_KEY', 'VITE_FB_PROJECT'];
for (const k of PUBLIC) {
  const line = fs.existsSync('.env.local') && fs.readFileSync('.env.local', 'utf8').split(/\r?\n/).find((l) => l.startsWith(k + '='));
  const v = line ? line.slice(k.length + 1).trim().replace(/^["']|["']$/g, '') : '';
  if (!v) continue;
  env[k] = v;
  for (let i = secrets.length - 1; i >= 0; i--) if (secrets[i] === v) secrets.splice(i, 1);
}

if (!dry) loadKey(); // fail before building if this machine cannot sign
sh(win ? 'npm.cmd' : 'npm', ['run', 'security']);
sh(win ? 'npm.cmd' : 'npm', ['test']);

console.log(`\n▶ Збираю ${tag} без приватних значень…`);
const run = (script) => sh(win ? 'npm.cmd' : 'npm', ['run', script], { env });
run('build');

/** The file itself and, for an APK / zip, everything inside it unpacked (asar files are stored plainly). */
function* contents(file) {
  yield fs.readFileSync(file);
  if (!/\.(apk|zip)$/.test(file)) return;
  yield win
    ? execFileSync('tar', ['-xOf', file], { maxBuffer: 2 ** 31 - 1 })
    : execFileSync('unzip', ['-p', file], { maxBuffer: 2 ** 31 - 1 });
}
/** Short values (a login, a 4-digit password) only as a whole string: "abc", :abc@ — not inside other words. */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const found = (text, s) =>
  s.length >= 8 ? text.includes(s) : new RegExp(`["'\`:/@=]${esc(s)}["'\`:@&]`).test(text);
function check(file) {
  // The unpacked universal Mac app exceeds V8's maximum string length.
  const step = 32 * 1024 * 1024;
  const overlap = Math.max(0, ...secrets.map(s => s.length)) + 2;
  for (const chunk of contents(file)) {
    // Mask the allowed URL before splitting, even if it straddles a boundary.
    for (let i = chunk.indexOf(reportUrl); i >= 0; i = chunk.indexOf(reportUrl, i + reportUrl.length))
      chunk.fill(0, i, i + reportUrl.length);
    for (let start = 0; start < chunk.length; start += step) {
      const text = chunk.toString('latin1', start, start + step + overlap);
      for (const s of secrets) if (found(text, s)) die(`У ${file} знайдено приватне значення (${s.length} символів). Нічого не опубліковано.`);
    }
  }
}
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const built = walk('dist');
built.forEach(check);
if (!built.some(file => file.endsWith('.js') && fs.readFileSync(file).includes(reportUrl)))
  die('У збірці відсутня адреса статистики');
console.log('✓ dist без приватних значень');

const assets = path.join('release', 'github');
fs.rmSync(assets, { recursive: true, force: true });
fs.mkdirSync(assets, { recursive: true });

// The certificate of every published APK: Android installs an update only if it is the same.
const APK_CERT = 'ec08a86aff678ed4cf601bcf51ac1a23b2e7f540bd87fbe9c228601edd86d0bf';
const files = [];
if (!macOnly) {
  sh('npx', ['cap', 'sync', 'android'], { env });
  // ".\": Windows may not look for programs in the current folder (NoDefaultCurrentDirectoryInExePath)
  sh(win ? '.\\gradlew.bat' : './gradlew', ['testDebugUnitTest', 'assembleRelease'], { cwd: 'android', env });
  const apk = path.join(assets, 'Lumo.apk');
  fs.copyFileSync('android/app/build/outputs/apk/release/app-release.apk', apk);
  const cert = /SHA256:\s*([\dA-F:]+)/.exec(out('keytool', ['-printcert', '-jarfile', apk]))?.[1].replaceAll(':', '').toLowerCase();
  if (cert !== APK_CERT) die('APK підписано іншим ключем: наявні користувачі не зможуть оновитися. Див. docs/release-signing.md');
  check(apk);
  console.log('✓ Lumo.apk без приватних значень');
  files.push(apk);
}
if (!androidOnly) {
  if (process.platform !== 'darwin') die('Mac збирається лише на Mac: --android-only');
  // The player's libraries come from IINA. Their sources have to be of the same version (GPL).
  const iina = out('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '/Applications/IINA.app/Contents/Info.plist']);
  const known = out('bash', ['scripts/player-sources.sh', '--iina']);
  if (iina !== known) die(`IINA ${iina}, а scripts/player-sources.sh описує ${known}`);
  sh('bash', ['scripts/player-sources.sh']);
  if (out('git', ['status', '--porcelain', 'licenses'])) die('Ліцензії бібліотек плеєра змінилися: закоміть licenses/');
  sh('bash', ['scripts/mac-player.sh']);
  sh('npx', ['electron-builder', '--mac'], { env });
  const resources = path.join('release', 'mac-universal', 'Lumo.app', 'Contents', 'Resources');
  for (const file of ['lumo-player/LumoPlayer.node', 'lumo-player/libmpv.2.dylib', 'licenses/LICENSE-Lumo.txt', 'licenses/player'])
    if (!fs.existsSync(path.join(resources, file))) die(`У збірці Mac немає ${file}`);
  sh('codesign', ['--verify', '--deep', '--strict', path.join(resources, '..', '..')]);
  const zip = path.join(assets, 'Lumo-mac.zip');
  fs.copyFileSync(path.join('release', `Lumo-${version}-universal-mac.zip`), zip);
  check(zip);
  console.log('✓ Lumo-mac.zip без приватних значень');
  files.push(zip);
  const sources = path.join(assets, 'Lumo-mac-player-sources.tar');
  fs.copyFileSync(path.join('release', 'Lumo-mac-player-sources.tar'), sources);
  files.push(sources);

}
if (!androidOnly && !noWindows) {
  // Windows installer (0.30.0), built here too. The .exe is compressed, so its contents are checked through the
  // unpacked app it was made from (resources/app.asar holds the page and the main process, stored plainly).
  run('win:player');
  sh('npx', ['electron-builder', '--win', '--x64'], { env });
  const resources = path.join('release', 'win-unpacked', 'resources');
  for (const file of ['win-player/mpv.exe', 'licenses/README.md', 'licenses/mpv.txt', 'licenses/ffmpeg.txt']) {
    if (!fs.existsSync(path.join(resources, file))) die(`У збірці Windows немає ${file}`);
  }
  check(path.join('release', 'win-unpacked', 'resources', 'app.asar'));
  const exe = path.join(assets, 'Lumo-Setup.exe');
  fs.copyFileSync(path.join('release', `Lumo-Setup-${version}.exe`), exe);
  console.log('✓ Lumo-Setup.exe без приватних значень');
  files.push(exe);
}

// Dry runs must never produce trusted signatures.
files.push(...await signFiles(files, tag, dry ? generateKeyPairSync('ed25519').privateKey : loadKey()));
if (dry) {
  console.log(`\n✓ Перевірка пройдена, нічого не опубліковано (${files.join(', ')})`);
  process.exit(0);
}
// no shell: on Windows it would split the title and the notes at every space
sh('gh', ['release', 'create', tag, ...files, '--title', `Lumo ${version}`, '--notes', notes, '--target', head, ...(macOnly ? ['--latest=false'] : [])], { shell: false });
if (out('gh', ['release', 'view', tag, '--json', 'isImmutable', '--jq', '.isImmutable']) !== 'true')
  die('Реліз уже створено. GitHub не підтвердив незмінність. Перевір його вручну.');
console.log(`\n✓ Опубліковано ${tag}. Пристрої побачать його протягом пів години (або «Перевірити» в Налаштуваннях).`);
console.log('  Не забудь: звичайні збірки з ключами — npm run apk / npm run mac.');
