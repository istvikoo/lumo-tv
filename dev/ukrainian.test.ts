// Run: npm run test:ukrainian
import { extraTags } from '../src/api/parser';
import { isUkrainian } from '../src/autopick';
const cases: [string, boolean][] = [
  ['The Odyssey (2026) BDRip 1080p H.265 2xUkr/Eng | Sub Ukr/Eng', true],
  ['Movie 2024 1080p WEB-DL 3хUkr/Eng', true], // Cyrillic "х"
  ['Movie.2024.1080p.UKR.DUB.mkv', true],
  ['Movie_2024_ukr_eng', true],
  ['Movie 2024 UkrDub 1080p', true],
  ['Movie 2024 [Ukrainian] 1080p', true],
  ['Movie 2024 1080p | UA', true],
  ['Фільм (2024) укр. дубляж', true],
  ['Фільм (2024) Укр/Англ', true],
  ['Фільм (2024) український дубляж', true],
  ['Фильм (2024) украинский дубляж', true],
  // must NOT match
  ['Укрытие / Silo (2 сезон) WEB-DL 1080p', false],
  ['Укрощение строптивой (1980) BDRip', false],
  ['Украденный (2012) HDRip', false],
  ['Фильм [2022, Украина, драма] MVO', false], // country, not language
  ['Ukraine.on.Fire.2016.1080p.WEB-DL', false],
  ['Black.Mirror.S05.NF.WEBRip.x264.HUN.ENG-SFY', false],
  ['Quantum.Dual.Audio.1080p', false],
];
let bad = 0;
for (const [title, exp] of cases) {
  const ok = isUkrainian(title) === exp && extraTags(title).includes('UKR') === exp;
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', exp ? 'UA ' : '-  ', title);
}
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
if (bad) process.exit(1);
