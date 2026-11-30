// Run: npm run test:seasons — real titles from nCore, RuTracker, RuTor, Kinozal, Toloka…
import { parseContents, seasonLabel, showInfo, hasSeason } from '../src/seasons';

const show = (counts: number[], lastEp?: number, next = false, extra: any = {}) =>
  showInfo({
    seasons: [{ season_number: 0, episode_count: 5 }, ...counts.map((n, i) => ({ season_number: i + 1, episode_count: n }))],
    last_episode_to_air: { season_number: counts.length, episode_number: lastEp ?? counts[counts.length - 1] },
    next_episode_to_air: next ? { season_number: counts.length, episode_number: lastEp! + 1 } : null,
    status: next ? 'Returning Series' : 'Ended',
    genres: [],
    original_language: 'en',
    ...extra,
  });
const BB = show([7, 13, 13, 13, 16])!;
const BM = show([3, 4, 6, 6, 3, 5, 6])!;
const SILO = show([10, 10, 10])!;
const ROP = show([8, 8, 8], 6, true)!; // season 3 is airing: 6 of 8
const FG = show(Array(24).fill(20))!;

const cases: [string, any, string | null][] = [
  // the user's screenshot
  ['Breaking.Bad.COMPLETE.BDRIP.x264.Hun.Eng-Krissz', BB, 'FULL'],
  ['Breaking.Bad.S01-S05.COMPLETE.720p.BluRay.DTS.x264.HUN.ENG-prldm', BB, 'FULL'],
  ['Во все тяжкие / Breaking Bad / Сезон: 1 / Серии 1-7 (7) (Винс Гиллиган) [2008, США, BDRip 1080p] Dub', BB, 'S01'],
  ['Во все тяжкие / Breaking Bad / Сезон: 2 / Серии 1-13 (13) (Винс Гиллиган) [2009, США, BDRip 1080p]', BB, 'S02'],
  // whole series / packs
  ['Во все тяжкие / Breaking Bad [S01-05] (2008-2013) WEB-DLRip 720p | iPad', BB, 'FULL'],
  ['Пуститися берега (Сезони 1-5) / Breaking Bad (Seasons 1-5) (2008-2012) BDRip 1080p Ukr/Eng | sub Eng', BB, 'FULL'],
  ['Пуститися берега (Сезони 1-2) / Breaking Bad (Seasons 1-2) (2008-2009) BDRip-AVC Ukr/Eng| Sub Eng', BB, 'S01–S02'],
  ['Чорне Дзеркало (Сезон 1-5) / Black Mirror (Seasons 1-5) (2011-2019) BDRip 1080p H.265 Ukr/Eng', BM, 'S01–S05'],
  ['Черное зеркало (1-5 сезоны: 1-22 серии из 22 + Доп. материалы) / Black Mirror / 2011-2019 / ДБ', BM, 'S01–S05'],
  ['Укрытие / Бункер / Silo [01-02x01-19 из 20] (2023-2024) WEB-DLRip | LostFilm', SILO, 'S01–S02…'],
  ['Show.S01E01-S05E16.1080p', BB, 'FULL'],
  ['Show.S01-S03.1080p.WEB-DL', ROP, 'S01–S03…'], // the third season is still airing
  ['Show.S01.S02.S03.720p', BB, 'S01–S03'],
  // whole seasons
  ['Totál szívás S01 2160p', BB, 'S01'],
  ['Black.Mirror.S01.COMPLETE.HDTV.XviD.Hungarian-HuSync', BM, 'S01'],
  ['Black.Mirror.S05.NF.WEBRip.x264.HUN.ENG-SFY', BM, 'S05'],
  ['Во все тяжкие (1 сезон: 1-7 серии из 7) / Breaking Bad / 2008 / ДБ (Selena) / BDRip (720p)', BB, 'S01'],
  ['Во все тяжкие / Breaking Bad / Сезон: 5 / Серии: 1-16 (16) (Винс Гиллиган) [2012-2013, США, BDRip 720p]', BB, 'S05'],
  ['Пуститися берега (Сезон 5) / Breaking Bad (Season 5) (2012-2013) BDRip 1080p', BB, 'S05'],
  ['Черное зеркало / Black Mirror (2013) HDTVRip [H.264/720p] (cезон 2, серии 1-3 из 3) BaibaKo', BM, 'S02'], // Latin c
  ['Черное зеркало /Black Mirror /s05e01-03 /HD1080p WEBRip HEVC /Полный 5 сезон', BM, 'S05'],
  ['Игра престолов (5 сезон: 1-10 серия из 10) / Game of Thrones / 2015', SILO, 'S05'],
  ['Гриффины / Family Guy / 10 сезон / 1-23 серия (23) (Seth MacFarlane) [2011, США, WEB-DL l 720p]', FG, 'S10'],
  ['Укрытие / Silo [2 сезон: 1-10 серии из 10] (2024) WEB-DLRip | P, L', SILO, 'S02'],
  ['Totál szívás 3. évad 1080p', BB, 'S03'],
  ['Totál szívás 1-3. évad 1080p', BB, 'S01–S03'],
  ['Breaking Bad - The Complete 5th and Final Season [ 4 BD ] 2012-2013 Blu-ray AVC', BB, 'S05'],
  ['Breaking Bad - The Complete 4th Season [ 3 BD ] 2011 Blu-ray AVC', BB, 'S04'],
  ['Breaking Bad - The Complete First Season Blu-ray', BB, null],
  ['Черное зеркало /Black Mirror /s02e01-03 /HDTV720p /Полный 2 сезон', BM, 'S02'], // TMDB: 4
  // parts
  ['Гриффины / Family Guy [021х01 из 020] (2022) WEBRip 1080p | OMSKBIRD', FG, 'S21E01'],
  ['Игра престолов (2016) HDTV [H.264/1080p] (сезон 6, серии 1-4, 6-10 из 10) BaibaKo', BB, 'S06…'],
  ['Во все тяжкие / Breaking Bad [Сезон 5, серии 9-16(16)] (2013) WEB-DL (720p)', BB, 'S05 · 9–16/16'],
  ['Пуститися берега (Сезон 4 серія 1-4) / Breaking Bad (Season 4 episode 1-4) (2011)', BB, 'S04 · 1–4/13'],
  ['Черное зеркало (4 сезон: 1-2 серии из 6) / Black Mirror / 2017 / Blu-Ray Remux (1080i)', BM, 'S04 · 1–2/6'],
  ['Укрытие / Бункер / Silo [02x01-09 из 10] (2024) WEB-DL 1080p | HDrezka Studio', SILO, 'S02 · 1–9/10'],
  ['Укрытие / Бункер / Silo [03х01-03 из 08] (2026) WEB-DLRip-AVC', SILO, 'S03 · 1–3/8'], // Cyrillic х
  ['Володар перснів / The Rings of Power (Сезон 3, серії 1-6) (2026) WEB-DL 1080p Ukr/Eng', ROP, 'S03 · 1–6/8'],
  ['Кольца власти / The Rings of Power (2026) WEB-DL [H.265/2160p] (сезон 3, серии 1-6 из 8) HDRezka', ROP, 'S03 · 1–6/8'],
  ['Гриффины / Family Guy [21х01-18 из 20] (2022) WEBRip 1080p | Omskbird', FG, 'S21 · 1–18/20'],
  // still airing / being added
  ['The.Lord.of.the.Rings.The.Rings.of.Power.S03.2160p.AMZN.WEB-DL.DDP5.1.Atmos.H.265.HUN.ENG-PTHD', ROP, 'S03…'],
  ['The.Rings.of.Power.S02.1080p', ROP, 'S02'],
  ['Show (3 сезон: 1-6 серии из 6) / WEB-DL', ROP, 'S03 · 1–6/8'], // "6 of 6", TMDB: 8
  ['Гриффины (22 сезон) [+15 серия] [Ultradox] [720p]', FG, 'S22…'],
  // single episodes
  ['Black.Mirror.S03E05.1080p.WEB.H264-GRP', BM, 'S03E05'],
  ['Show.S01E01-1080p.WEB', BB, 'S01E01'],
  ['Family.Guy.S00E62.1080p.DSNP.WEB-DL.DDP5.1.H.264.HUN-AWS', FG, 'S00E62'],
  ['Укрытие (Бункер) (2 сезон: 1 серия из 10) / Silo / 2024 / WEB-DL (720p)', SILO, 'S02E01'],
  ['Укрытие / Бункер / Silo [02x01 из 10] (2024) WEBRip 1080p | NewComers', SILO, 'S02E01'],
  ['Бункер / Silo / 3 сезон 1 серия [2026, 1080p]', SILO, 'S03E01'],
  // no label
  ['Hugh Howey - A siló [PDF]', SILO, null],
  ['Game.of.Thrones-Black Box', SILO, null],
  ['Movie 2024 1920x1080 x264 DTS5.1 H.265', BB, null],
  ['Show.2019.1080p.10bit.x265', BB, null],
];
let bad = 0;
const check = (ok: boolean, text: string) => {
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', text);
};
for (const [title, info, exp] of cases) {
  const c = parseContents(title);
  const got = c ? seasonLabel(c, info).text : null;
  check(got === exp, `${String(got).padEnd(14)}${got === exp ? '' : `(expected ${exp}) `}← ${title.slice(0, 90)}`);
}
const has = (t: string, n: number) => hasSeason(parseContents(t)!, n);
check(has('X.COMPLETE.1080p', 3) && has('X.S01-S05', 3) && has('X.S03E02', 3) && !has('X.S02', 3), 'season filter');
const anime = { genres: [{ id: 16 }], original_language: 'ja' };
check(show([12], 12, false, anime) === null, 'anime: no labels');
check(show([12], 12, false, { ...anime, original_language: 'en' }) !== null, 'western cartoon: labels');
check(showInfo({ title: 'film' }) === null, 'film: no labels');
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
if (bad) process.exit(1);
