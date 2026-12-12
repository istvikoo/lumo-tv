// Every t('…') key in src (used by test:i18n and to write the dictionaries).
import fs from 'node:fs';
import path from 'node:path';
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []));
export function keys() {
  const out = new Set();
  for (const f of walk('src')) {
    if (f.includes(`${path.sep}i18n${path.sep}`)) continue;
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/\b(?:t|native)\(\s*'((?:[^'\\]|\\.)*)'/g)) out.add(m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\'));
  }
  return [...out].sort();
}
if (process.argv[1] && process.argv[1].endsWith('i18n-keys.mjs')) console.log(JSON.stringify(keys(), null, 0));
