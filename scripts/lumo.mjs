#!/usr/bin/env node
// lumo — control Lumo on your devices from this Mac (debug builds).
//
//   lumo devices                         who is online, which Lumo version
//   lumo tv info [--reveal]              settings + where each value comes from
//   lumo tv get tsUrl
//   lumo tv set tsUrl=https://ts.x tsPass=secret
//   lumo all set parserKey=abc           …on every configured device
//   lumo tv unset tsUrl                  drop a manual edit (back to gist/default)
//   lumo tv reset | sync | reload | logs [-f] | open settings | eval "<js>"
//   lumo tv link "lumo://set?tsUrl=…"    send a lumo:// link (confirmed on screen)
//   lumo tv install [apk] | start | stop | screenshot [file.png]
//   lumo mac start                       (re)start the Mac app with the debug port
//
// Devices: scripts/devices.local.json (gitignored), see devices.example.json.
// Android: adb + the WebView DevTools socket. Mac: Electron DevTools on 127.0.0.1:9333.

import { execFile, spawn } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const ADB =
  process.env.ADB ||
  path.join(os.homedir(), process.platform === 'win32' ? 'AppData/Local/Android/Sdk/platform-tools/adb.exe' : 'Library/Android/sdk/platform-tools/adb');
const PKG = 'app.lumo.tv';
const MAC_PORT = 9333;

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};
const dbg = (...a) => process.env.LUMO_DEBUG && console.error(c.dim('[debug] ' + a.join(' ')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const die = (msg) => {
  console.error(c.red('✗ ' + msg));
  process.exit(1);
};

/* ---------------- devices ---------------- */

function loadDevices() {
  const file = path.join(HERE, 'devices.local.json');
  if (!existsSync(file)) die(`Немає ${path.relative(ROOT, file)}. Скопіюй scripts/devices.example.json і впиши свої пристрої.`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

async function adb(serial, ...args) {
  const { stdout } = await run(ADB, serial ? ['-s', serial, ...args] : args, { timeout: 20000, maxBuffer: 50 << 20 });
  return stdout;
}

/** adb connect can hang forever: give it a few seconds in the background. */
function adbConnect(addr) {
  return new Promise((resolve) => {
    const p = spawn(ADB, ['connect', addr], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    const t = setTimeout(() => {
      p.kill();
      resolve(out);
    }, 10000);
    p.on('exit', () => {
      clearTimeout(t);
      resolve(out);
    });
  });
}

async function online() {
  const out = await adb(null, 'devices').catch(() => '');
  return new Set(
    out
      .split(/\r?\n/) // adb on Windows prints \r\n
      .slice(1)
      .filter((l) => /\tdevice$/.test(l))
      .map((l) => l.split('\t')[0]),
  );
}

function portOpen(host, port, ms = 400) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.setTimeout(ms, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

/** Wireless debugging (Android 11+) changes its port every time: find it. */
async function findPort(host) {
  // batches of 200: thousands of sockets at once hit the open-files limit (EMFILE)
  // and every probe then fails silently
  // Wi-Fi drops some probes under load: small batches, generous timeout
  const hits = [];
  for (let base = 30000; base < 50000; base += 100) {
    const ports = Array.from({ length: 100 }, (_, i) => base + i);
    for (const p of await Promise.all(ports.map(async (p) => ((await portOpen(host, p, 1200)) ? p : 0)))) if (p) hits.push(p);
  }
  dbg('open ports on', host, hits.join(', ') || 'none');
  return hits;
}

/** adb says "No route to host" while the port answers: its server lacks macOS LAN access. */
async function connectWithRetry(host, port) {
  const serial = `${host}:${port}`;
  const out = await adbConnect(serial);
  dbg('adb connect', serial, '→', out.trim() || '(nothing)');
  if (/No route to host/i.test(out) && (await portOpen(host, port))) {
    await adb(null, 'kill-server').catch(() => {});
    await adb(null, 'start-server').catch(() => {});
    await adbConnect(serial);
  }
  return out;
}

/** Save the working wireless-debugging port to devices.local.json for next time. */
function rememberPort(name, port) {
  const file = path.join(HERE, 'devices.local.json');
  try {
    const all = JSON.parse(readFileSync(file, 'utf8'));
    if (all[name] && all[name].lastPort !== port) {
      all[name].lastPort = port;
      writeFileSync(file, JSON.stringify(all, null, 2) + '\n');
    }
  } catch {
    /* not critical */
  }
}

/** Right after `adb connect` a device is "offline" for a moment: wait for "device". */
async function waitOnline(serial, ms = 4000) {
  for (let t = 0; t < ms; t += 400) {
    if ((await online()).has(serial)) return true;
    await sleep(400);
  }
  return false;
}

/** Make sure adb sees the device; returns its serial ("host:port"). */
async function ensureAndroid(name, dev) {
  const seen = await online();
  if (dev.port !== 'auto') {
    const serial = `${dev.host}:${dev.port || 5555}`;
    if (seen.has(serial)) return serial;
    const out = await connectWithRetry(dev.host, dev.port || 5555);
    if (await waitOnline(serial)) return serial;
    throw new Error(`${name}: не вдалося підключитися до ${serial} (${out.trim() || 'немає відповіді'})`);
  }
  // port "auto": reuse a known one, else scan
  const known = [...seen].find((s) => s.startsWith(dev.host + ':')); // `seen` holds only "device" entries
  if (known) {
    rememberPort(name, +known.split(':')[1]);
    return known;
  }
  // 1) the port that worked last time (it survives while debugging stays on)
  if (dev.lastPort && (await portOpen(dev.host, dev.lastPort, 1500))) {
    const serial = `${dev.host}:${dev.lastPort}`;
    await connectWithRetry(dev.host, dev.lastPort);
    if (await waitOnline(serial)) return serial;
  }
  // 2) scan; several ports can be open (pairing service, old sessions): try each, wait for "device"
  for (const p of await findPort(dev.host)) {
    const serial = `${dev.host}:${p}`;
    await connectWithRetry(dev.host, p);
    const ok = await waitOnline(serial);
    dbg('port', p, ok ? 'adb device' : 'not adb / offline');
    if (ok) {
      rememberPort(name, p);
      return serial;
    }
    await adb(null, 'disconnect', serial).catch(() => {}); // not adb: don't leave an "offline" entry
  }
  throw new Error(`${name}: не знайдено порт бездротового налагодження на ${dev.host} (увімкни його в «Для розробників»)`);
}

/* ---------------- DevTools protocol ---------------- */

async function cdpEval(wsUrl, expression) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('DevTools: не вдалося підключитися'));
  });
  const msg = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('DevTools: немає відповіді за 30 с')), 30000);
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id === 1) {
        clearTimeout(t);
        resolve(d);
      }
    };
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  ws.close();
  const r = msg.result;
  if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text);
  return r?.result?.value;
}

async function pageWs(port) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = list.find((t) => t.type === 'page' && /^(http|file|capacitor)/.test(t.url)) || list.find((t) => t.type === 'page');
  if (!page) throw new Error('DevTools: сторінку Lumo не знайдено');
  return page.webSocketDebuggerUrl;
}

/** A session = something that can evaluate JS inside Lumo on one device. */
async function session(name, dev) {
  if (dev.type === 'mac') {
    try {
      const ws = await pageWs(MAC_PORT);
      return { name, eval: (js) => cdpEval(ws, js), close: async () => {} };
    } catch {
      throw new Error(`${name}: Lumo на Mac запущено без порту налагодження. Виконай: lumo ${name} start`);
    }
  }
  const serial = await ensureAndroid(name, dev);
  let pid = (await adb(serial, 'shell', 'pidof', PKG).catch(() => '')).trim();
  if (!pid) {
    await startAndroid(serial, dev);
    for (let i = 0; i < 20 && !pid; i++) {
      await sleep(500);
      pid = (await adb(serial, 'shell', 'pidof', PKG).catch(() => '')).trim();
    }
    if (!pid) throw new Error(`${name}: Lumo не запустився`);
  }
  const sock = `webview_devtools_remote_${pid.split(/\s+/)[0]}`;
  let port = 0;
  for (let i = 0; i < 20; i++) {
    const unix = await adb(serial, 'shell', 'cat', '/proc/net/unix').catch(() => '');
    if (unix.includes(sock)) {
      port = +(await adb(serial, 'forward', 'tcp:0', `localabstract:${sock}`)).trim();
      break;
    }
    await sleep(500);
  }
  if (!port) throw new Error(`${name}: налагодження WebView недоступне (це release-збірка?)`);
  let ws;
  for (let i = 0; i < 20 && !ws; i++) {
    ws = await pageWs(port).catch(() => null);
    if (!ws) await sleep(500);
  }
  if (!ws) throw new Error(`${name}: сторінка Lumo ще не готова`);
  // wait for the app to install window.lumoDebug
  const s = {
    name,
    serial,
    eval: (js) => cdpEval(ws, js),
    close: () => adb(serial, 'forward', '--remove', `tcp:${port}`).catch(() => {}),
  };
  for (let i = 0; i < 20; i++) {
    if (await s.eval('!!window.lumoDebug').catch(() => false)) return s;
    await sleep(500);
  }
  await s.close();
  throw new Error(`${name}: у цій версії Lumo немає lumoDebug (потрібна 0.11+). Онови: lumo ${name} install`);
}

async function startAndroid(serial, dev) {
  const cat = dev.tv ? 'android.intent.category.LEANBACK_LAUNCHER' : 'android.intent.category.LAUNCHER';
  await adb(serial, 'shell', 'monkey', '-p', PKG, '-c', cat, '1').catch(() => {});
}

/* ---------------- output ---------------- */

function printInfo(name, info) {
  console.log(c.bold(`${name}`) + c.dim(`  Lumo ${info.version} · ${info.platform} · розділ: ${info.section} · gist: ${info.remoteConfigAt || '—'}`));
  const from = { user: c.yellow('вручну'), remote: c.green('gist'), default: c.dim('типове') };
  const w = Math.max(...Object.keys(info.settings).map((k) => k.length));
  for (const [k, { value, from: f }] of Object.entries(info.settings)) {
    console.log(`  ${k.padEnd(w)}  ${(value === '' ? c.dim('(порожньо)') : value).toString().padEnd(40)} ${from[f] || f}`);
  }
}

function printLogs(entries) {
  for (const e of entries) {
    const t = new Date(e.t).toLocaleTimeString('uk-UA');
    const lvl = e.level === 'error' ? c.red('ERR ') : e.level === 'warn' ? c.yellow('WARN') : c.dim('info');
    console.log(`${c.dim(t)} ${lvl} ${e.msg}`);
  }
}

/* ---------------- commands ---------------- */

const js = (v) => JSON.stringify(v);

async function perDevice(name, dev, cmd, args) {
  // commands that don't need the app's JS
  if (cmd === 'install') {
    if (dev.type === 'mac') {
      const app = path.join(ROOT, 'release/mac-universal/Lumo.app');
      if (!existsSync(path.join(app, 'Contents/MacOS/Lumo'))) die('Немає універсальної збірки. Запусти npm run mac.');
      await run('bash', ['-c', 'pkill -x Lumo; sleep 1; rm -rf /Applications/Lumo.app && ditto "$1" /Applications/Lumo.app', 'install', app]);
      return console.log(c.green(`✓ ${name}: встановлено з release/mac-universal`));
    }
    const apk = args[0] || path.join(ROOT, 'LumoTV-debug.apk');
    const serial = await ensureAndroid(name, dev);
    // without --user adb installs for every Android user, and the TV's install permission switch then changes the wrong copy
    const out = await adb(serial, 'install', '-r', '--user', '0', apk);
    const ver = (await adb(serial, 'shell', 'dumpsys', 'package', PKG)).match(/versionName=(\S+)/)?.[1];
    return console.log((/Success/.test(out) ? c.green('✓') : c.red('✗')) + ` ${name}: ${out.trim().split('\n').pop()} · версія ${ver}`);
  }
  if (cmd === 'start' || cmd === 'stop') {
    if (dev.type === 'mac') {
      await run('bash', ['-c', 'osascript -e \'tell application "Lumo" to quit\' 2>/dev/null; sleep 2']).catch(() => {});
      if (cmd === 'start') {
        spawn('open', ['-a', 'Lumo', '--args', `--remote-debugging-port=${MAC_PORT}`], { detached: true, stdio: 'ignore' }).unref();
        for (let i = 0; i < 30; i++) {
          if (await portOpen('127.0.0.1', MAC_PORT)) break;
          await sleep(300);
        }
      }
      return console.log(c.green(`✓ ${name}: ${cmd === 'start' ? `запущено з портом налагодження ${MAC_PORT}` : 'закрито'}`));
    }
    const serial = await ensureAndroid(name, dev);
    await adb(serial, 'shell', 'am', 'force-stop', PKG);
    if (cmd === 'start') await startAndroid(serial, dev);
    return console.log(c.green(`✓ ${name}: ${cmd === 'start' ? 'перезапущено' : 'зупинено'}`));
  }
  if (cmd === 'link') {
    const url = args[0];
    if (!/^lumo:\/\//.test(url || '')) die('Потрібне посилання виду "lumo://set?ключ=значення"');
    if (dev.type === 'mac') await run('open', [url]);
    else await adb(await ensureAndroid(name, dev), 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, PKG);
    return console.log(c.green(`✓ ${name}: посилання надіслано — підтверди на екрані`));
  }
  if (cmd === 'screenshot') {
    if (dev.type === 'mac') die('Для Mac скриншот не підтримується');
    const serial = await ensureAndroid(name, dev);
    const file = args[0] || `lumo-${name}-${Date.now()}.png`;
    const { stdout } = await run(ADB, ['-s', serial, 'exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 50 << 20 });
    // XGIMI prints its own log lines ("open mma dev failed") before the image
    const png = stdout.indexOf(Buffer.from('89504e470d0a1a0a', 'hex'));
    if (png < 0) throw new Error(`${name}: screencap не повернув PNG`);
    writeFileSync(file, stdout.subarray(png));
    return console.log(c.green(`✓ ${name}: ${file}`));
  }

  const s = await session(name, dev);
  try {
    switch (cmd) {
      case 'info':
        return printInfo(name, await s.eval(`lumoDebug.info(${args.includes('--reveal')})`));
      case 'get': {
        const info = await s.eval(`lumoDebug.info(${args.includes('--reveal')})`);
        for (const k of args.filter((a) => !a.startsWith('--'))) console.log(`${name} ${k} = ${info.settings[k]?.value ?? c.red('(немає такого ключа)')}`);
        return;
      }
      case 'set': {
        const patch = {};
        for (const a of args) {
          const i = a.indexOf('=');
          if (i < 1) die(`Формат: ключ=значення (отримано "${a}")`);
          patch[a.slice(0, i)] = a.slice(i + 1);
        }
        await s.eval(`lumoDebug.set(${js(patch)})`);
        return console.log(c.green(`✓ ${name}: ${Object.keys(patch).join(', ')}`));
      }
      case 'unset':
        await s.eval(`lumoDebug.unset(${js(args)})`);
        return console.log(c.green(`✓ ${name}: повернуто з gist/типових: ${args.join(', ')}`));
      case 'reset':
        await s.eval('lumoDebug.reset()');
        return console.log(c.green(`✓ ${name}: усі ручні налаштування скинуто`));
      case 'sync': {
        const r = await s.eval('lumoDebug.sync()');
        return console.log(c.green(`✓ ${name}: gist завантажено, змінено: ${r.changed.join(', ') || 'нічого'}`));
      }
      case 'reload':
        await s.eval('lumoDebug.reload()');
        return console.log(c.green(`✓ ${name}: інтерфейс перезавантажено`));
      case 'open':
        console.log(`${name}: ${await s.eval(`lumoDebug.open(${js(args[0] || 'home')})`)}`);
        return;
      case 'eval':
        console.log(js(await s.eval(args.join(' '))));
        return;
      case 'logs': {
        let since = 0;
        const follow = args.includes('-f');
        do {
          const entries = await s.eval(`lumoDebug.logs(${since})`);
          printLogs(entries);
          if (entries.length) since = entries[entries.length - 1].t;
          if (follow) await sleep(1000);
        } while (follow);
        return;
      }
      default:
        die(`Невідома команда "${cmd}". Довідка: lumo help`);
    }
  } finally {
    await s.close();
  }
}

async function main() {
  const [target, cmd = 'info', ...args] = process.argv.slice(2);
  if (!target || target === 'help' || target === '-h' || target === '--help') {
    const head = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 18);
    return console.log(head.map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  }
  const devices = loadDevices();
  if (target === 'devices') {
    for (const [name, dev] of Object.entries(devices)) {
      const s = await session(name, dev).catch((e) => e);
      if (s instanceof Error) {
        console.log(`${c.red('●')} ${name.padEnd(8)} ${c.dim(s.message)}`);
        continue;
      }
      const info = await s.eval('lumoDebug.info()').catch(() => null);
      await s.close();
      console.log(`${c.green('●')} ${name.padEnd(8)} Lumo ${info?.version} ${c.dim(s.serial || 'mac')}`);
    }
    return;
  }
  const names = target === 'all' ? Object.keys(devices) : target.split(',');
  for (const n of names) if (!devices[n]) die(`Невідомий пристрій "${n}". Є: ${Object.keys(devices).join(', ')}, all`);
  let failed = 0;
  for (const n of names) {
    try {
      await perDevice(n, devices[n], cmd, args);
    } catch (e) {
      failed++;
      console.error(c.red(`✗ ${e.message}`));
    }
  }
  // not process.exit(): it would cut off long output written to a pipe
  process.exitCode = failed ? 1 : 0;
// a DevTools socket left open by a timeout must not keep the tool running
setTimeout(() => process.exit(), 3000).unref();
process.stdout.write('', () => process.exit());
}

main();
