#!/usr/bin/env node
// npm test: every test:* script of package.json. The release does not start without it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const win = process.platform === 'win32';
const scripts = JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts;
let names = Object.keys(scripts).filter((k) => k.startsWith('test:'));
if (win) {
  names = names.filter((k) => k !== 'test:fb');
  console.warn('! test:fb пропущено: цей набір працює лише на Mac');
} else names = names.filter(k => !k.startsWith('test:win-'));

const failed = [];
const run = (name) =>
  new Promise((done) => {
    let out = '';
    const p = spawn(win ? 'npm.cmd' : 'npm', ['run', '-s', name], { shell: win, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (out += d));
    p.on('error', (e) => (out += e.message));
    p.on('close', (code) => {
      console.log(code === 0 ? '✓' : '✗', name);
      if (code !== 0) {
        failed.push(name);
        console.log(out.trimEnd().split('\n').slice(-30).join('\n'));
      }
      done();
    });
  });
const lane = async (list) => {
  while (list.length) await run(list.shift());
};

// windows and the emulator take turns: they depend on timing; the rest runs beside them
const heavy = (k) => k === 'test:fb' || k === 'test:instance' || /\belectron /.test(scripts[k]);
const light = names.filter((k) => !heavy(k));
await Promise.all([lane(names.filter(heavy)), lane(light), lane(light), lane(light)]);

if (failed.length) {
  console.error(`\n✗ Не пройшли: ${failed.join(', ')}`);
  process.exit(1);
}
console.log(`\n✓ Усі ${names.length} наборів пройшли`);
