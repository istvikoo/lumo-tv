// npm run test:lang — catalog language from the device's (0.22.0)
import { deviceLang } from '../src/defaults';
const cases: [string[], string][] = [
  [['uk-UA'], 'uk-UA'], [['uk'], 'uk-UA'], [['ru-RU', 'en'], 'ru-RU'], [['de-DE'], 'en-US'],
  [['hu-HU', 'uk-UA'], 'uk-UA'], [[], 'en-US'], [['en-GB'], 'en-US'], [['pl-PL', 'de'], 'en-US'],
];
let bad = 0;
for (const [list, want] of cases) {
  const got = deviceLang(list);
  if (got !== want) { bad++; console.log('✗', list, '→', got, 'expected', want); }
}
console.log(bad ? `✗ ${bad} failed` : `✓ lang: ${cases.length} ok`);
if (bad) process.exit(1);
