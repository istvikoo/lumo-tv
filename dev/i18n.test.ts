// npm run test:i18n — every t('…') in src has an English and a Russian text, and the {0} … places match.
// @ts-ignore: a plain .mjs helper shared with the CLI
import { keys } from './i18n-keys.mjs';
import { EN } from '../src/i18n/en';
import { RU } from '../src/i18n/ru';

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
const extra = Object.keys(EN).filter((k) => !all.map(unesc).includes(k));
if (extra.length) console.log(`  (not used any more: ${extra.length})`);
console.log(bad ? `✗ i18n: ${bad} problems` : `✓ i18n: ${all.length} texts, en + ru`);
process.exit(bad ? 1 : 0);
