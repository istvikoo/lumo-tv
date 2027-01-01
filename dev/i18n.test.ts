// npm run test:i18n — every t('…') in src has an English and a Russian text, and the {0} … places match.
// @ts-ignore: a plain .mjs helper shared with the CLI
import { keys } from './i18n-keys.mjs';
import { EN } from '../src/i18n/en';
import { RU } from '../src/i18n/ru';
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const unesc = (s: string) => s.replace(/\\n/g, '\n');
let bad = 0;
const all = keys() as string[];
for (const raw of all) {
  const k = unesc(raw);
  for (const [name, d] of [['en', EN], ['ru', RU]] as const) {
    const v = d[k];
    if (v === undefined) { bad++; console.log(`✗ ${name}: no text for «${raw}»`); continue; }
    const want = (k.match(/\{\d+\}/g) || []).sort().join();
    const got = (v.match(/\{\d+\}/g) || []).sort().join();
    if (want !== got) { bad++; console.log(`✗ ${name}: places differ in «${raw}» → «${v}»`); }
    if (/^\s/.test(k) !== /^\s/.test(v) || /\s$/.test(k) !== /\s$/.test(v)) { bad++; console.log(`✗ ${name}: spaces at the ends differ in «${raw}»`); }
  }
}

/* ---------- interface texts nobody translated (0.31.2: the whole «Серії» block was missed) ---------- */

const CYR = /[а-яёіїєґ]/i;
const files = (d: string, ext: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(d, e.name), ext) : e.name.endsWith(ext) ? [path.join(d, e.name)] : [],
  );

/** Cyrillic pieces of strings and templates; those inside t('…') / native('…') are left out. */
function raw(file: string): { at: string; text: string }[] {
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const out: { at: string; text: string }[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^(t|native)$/.test(n.expression.text)) {
      n.arguments.slice(1).forEach(visit); // the first one is the key
      return;
    }
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n))
      if (CYR.test(n.text)) out.push({ at: `${file}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, text: n.text });
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}

// They recognise release titles, hold the alphabets, or are for the debug console
const NOT_UI = ['anime.ts', 'copies.ts', 'releases.ts', 'seasons.ts', 'ui/keyboard.ts', 'debug.ts'].map((f) => path.join('src', f));
for (const f of files('src', '.ts')) {
  if (NOT_UI.includes(f) || f.includes(path.join('src', 'i18n') + path.sep)) continue;
  for (const x of raw(f)) { bad++; console.log(`✗ ${x.at}: «${x.text}» is not in t()`); }
}

// The Android plugins and the Mac / Windows part: every piece has to be in a native('…') of i18n.ts
const natives = Array.from(fs.readFileSync('src/i18n.ts', 'utf8').matchAll(/native\('([^']+)'\)/g), (m) => m[1]);
const main = fs.readFileSync('desktop/main.cjs', 'utf8').split('\n');
const lineOf = (text: string) => main.findIndex((l) => l.includes(text)) + 1;
const skipped = (at: string) => {
  const n = +at.split(':')[1];
  return (n >= lineOf('const MENU = {') && n < lineOf('function buildMenu')) || // has its own three languages
    (n >= lineOf('const bin =') - 5 && n < lineOf("ipcMain.handle('lumo:tsLocal'")); // the built-in TorrServer is off
};
const outside = [...raw(path.join('desktop', 'download.cjs')), ...raw(path.join('desktop', 'release-check.cjs')), ...raw(path.join('desktop', 'release-signature.cjs')), ...raw(path.join('desktop', 'main.cjs')).filter((x) => !skipped(x.at)), ...raw(path.join('desktop', 'players.cjs')).filter((x) => !/\) або /.test(x.text))]; // «{0} або {1}»
for (const f of files('android/app/src/main/java', '.java'))
  if (!/(?:Chapters|TrackNames)\.java$/.test(f)) // recognise names of chapters and tracks
  for (const line of fs.readFileSync(f, 'utf8').split('\n'))
    if (!/^\s*(\/\/|\*|\/\*)/.test(line))
      for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"/g)) if (CYR.test(m[1])) outside.push({ at: f, text: m[1] });
for (const x of outside)
  if (!natives.some((k) => k.includes(x.text.trim()))) { bad++; console.log(`✗ ${x.at}: «${x.text}» is not in NATIVE (src/i18n.ts)`); }

const extra = Object.keys(EN).filter((k) => !all.map(unesc).includes(k));
if (extra.length) console.log(`  (not used any more: ${extra.length})`);
console.log(bad ? `✗ i18n: ${bad} problems` : `✓ i18n: ${all.length} texts, en + ru`);
process.exit(bad ? 1 : 0);
