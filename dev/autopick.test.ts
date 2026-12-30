// Run: npm run test:autopick
import { codecOf, mainOffer, offerLabel, pickMovie, pickSeason, sameMovie, type Prefs } from '../src/autopick';
import type { Release, ShowState } from '../src/releases';

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

const P: Prefs = { quality: '1080p', tracker: 'nCore', codec: 'hevc' };
const rel = (title: string, tracker = 'nCore', seeders = 10, more: Partial<Release> = {}): Release => ({
  title, trackers: [tracker], seeders, link: 'magnet:' + title + tracker, size: 1,
  quality: /2160p/.test(title) ? '4K' : /720p/.test(title) ? '720p' : /1080p/.test(title) ? '1080p' : '',
  date: Date.parse('2026-11-28'), source: 'Prowlarr', page: '', ...more,
});

/* codec */
eq('codec', ['A.H.265-X', 'A H 265', 'A.x265', 'A HEVC', 'A.H.264-X', 'A.x264', 'A AVC', 'A.WEB-DL'].map(codecOf),
  ['hevc', 'hevc', 'hevc', 'hevc', 'avc', 'avc', 'avc', '']);

/* seasons: 1 is over (4 episodes), 2 is airing (3 of 6 are out) */
const show: ShowState = {
  names: ['Tulsa King', 'Король Талси'],
  counts: { 1: 4, 2: 6 },
  aired: { s: 2, e: 3, date: '2026-11-25' },
  next: { s: 2, e: 4, date: '2026-12-02' },
  ended: false,
};
const ended: ShowState = { ...show, aired: { s: 2, e: 6, date: '2026-01-01' }, next: null, ended: true };
const titles = (list: Release[], s: number, st = show, p = P, skip?: (l: string, e: string) => boolean) =>
  Array.from(pickSeason(list, s, st, p, skip)).map(([ep, x]) => `${ep} ${x.offer.title}${x.other ? ' (other)' : ''}`);
const every = (t: string, n: number, s = 1) => Array.from({ length: n }, (_, i) => `S0${s}E0${i + 1} ${t}`);

const hevc = 'Tulsa.King.S01.1080p.WEB-DL.H.265.HUN.ENG-PTHD';
const avc = 'Tulsa.King.S01.1080p.WEB-DL.H.264.HUN.ENG-CAKES';
const prior = rel(avc.replace('S01', 'S00'));
eq('player prefers current release group over extra seeds',
  pickSeason([rel(hevc, 'nCore', 500), rel(avc)], 1, show, P, undefined, prior).get('S01E01')?.offer.title, avc);
eq('do not offer missing episodes from the playing torrent',
  pickSeason([rel(avc)], 1, show, P, undefined, rel(avc)).size, 0);
eq('nCore + H.265 beats seeders', titles([rel(avc, 'nCore', 500), rel(hevc), rel(hevc, 'RuTor', 900)], 1), every(hevc, 4));
eq('nCore H.264 before H.265 elsewhere', titles([rel(avc), rel(hevc, 'RuTor', 900)], 1), every(avc, 4));
eq('other tracker when nCore has nothing', titles([rel(avc, 'RuTor', 900), rel(hevc, 'RuTor')], 1), every(hevc, 4));
eq('quality is required', titles([rel(hevc.replace('1080p', '2160p')), rel(hevc.replace('1080p', '720p')), rel(hevc.replace('1080p.', ''))], 1), []);
eq('any quality', titles([rel(hevc.replace('1080p', '720p'))], 1, show, { ...P, quality: 'any' }).length, 4);
eq('H.264 preferred', titles([rel(hevc, 'nCore', 99), rel(avc)], 1, show, { ...P, codec: 'avc' }), every(avc, 4));
eq('other tracker preferred, spelled differently', titles([rel(hevc), rel(avc, 'RuTor')], 1, show, { ...P, tracker: 'rutor' }), every(avc, 4));
eq('no tracker preference', titles([rel(avc), rel(hevc, 'RuTor')], 1, show, { ...P, tracker: 'any' }), every(hevc, 4));
eq('dead torrent', titles([rel(hevc, 'nCore', 0), rel(avc, 'nCore', 1)], 1), every(avc, 4));
eq('another show', titles([rel(hevc.replace('Tulsa.King', 'Tulsa.King.Stories'))], 1), []);

const one = (n: number, g = 'PTHD', codec = 'H.264') => `Tulsa.King.S01E0${n}.1080p.WEB-DL.${codec}-${g}`;
eq('one pack beats a single H.265 episode', titles([rel(avc), rel(one(1, 'X', 'H.265'))], 1), every(avc, 4));
eq('a lone nCore episode does not outrank a full pack', titles([rel(one(1)), rel(avc, 'RuTor')], 1), every(avc, 4));
eq('nCore episodes of one author before a pack elsewhere',
  titles([rel(hevc, 'RuTor', 900), ...[1, 2, 3, 4].map((n) => rel(one(n)))], 1), [1, 2, 3, 4].map((n) => `S01E0${n} ${one(n)}`));
eq('gaps are filled by another author',
  titles([rel(one(1)), rel(one(2)), rel(one(3)), rel(one(4, 'CAKES')), rel(one(3, 'CAKES'), 'nCore', 999)], 1),
  [`S01E01 ${one(1)}`, `S01E02 ${one(2)}`, `S01E03 ${one(3)}`, `S01E04 ${one(4, 'CAKES')} (other)`]);
eq('broken link is skipped', titles([rel(hevc), rel(avc)], 1, show, P, (l) => l.includes('H.265')), every(avc, 4));
eq('a pack without one episode loses to a whole one',
  titles([rel(hevc), rel(avc)], 1, show, P, (l, e) => l.includes('H.265') && e === 'S01E04'),
  every(avc, 4));

/* packs */
const pack = 'Tulsa.King.S01-S02.1080p.WEB-DL.H.265-PTHD';
eq('pack of seasons: the finished one', titles([rel(pack)], 1), every(pack, 4));
eq('pack of seasons: not the airing one', titles([rel(pack)], 2), []);
eq('pack of seasons: ended show', titles([rel(pack)], 2, ended), every(pack, 6, 2));
eq('COMPLETE only for an ended show', [show, ended].map((st) => titles([rel('Tulsa King COMPLETE 1080p')], 1, st).length), [0, 4]);
eq('airing: only aired episodes', titles([rel('Tulsa King [02x01-03 из 6] (2026) WEB-DL 1080p | LostFilm', 'RuTor')], 2).length, 3);
eq('airing: old partial pack', titles([rel('Tulsa King [02x01-02 из 6] (2026) WEB-DL 1080p | LostFilm', 'RuTor')], 2).length, 2);
eq('season that has not started', titles([rel(hevc.replace('S01', 'S03'))], 3), []);
const found = pickSeason([rel(hevc)], 1, show, P);
eq('label', offerLabel(mainOffer(found)!, P), 'PTHD · nCore · 1080p · H.265');
eq('nothing found: no label', mainOffer(new Map()), null);

/* films */
const M: [string, string[], string, boolean][] = [
  ['The.Matrix.1999.1080p.BluRay.x265-GRP', ['The Matrix'], '1999', true],
  ['Матрица / The Matrix (1999) BDRip 1080p', ['The Matrix'], '1999', true],
  ['The.Matrix.Reloaded.2003.1080p-GRP', ['The Matrix'], '1999', false],
  ['The.Matrix.Reloaded.1999.1080p-GRP', ['The Matrix'], '1999', false],
  ['The.Matrix.2021.1080p-GRP', ['The Matrix'], '1999', false],
  ['The Matrix Trilogy (1999-2003) 1080p', ['The Matrix'], '1999', false],
  ['Blade.Runner.2049.2017.1080p.BluRay-GRP', ['Blade Runner 2049'], '2017', true],
  ['Blade.Runner.1982.1080p.BluRay-GRP', ['Blade Runner 2049'], '2017', false],
  ['1917.2019.1080p.BluRay-GRP', ['1917'], '2019', true],
  ['Fargo.S01E01.1996.1080p-GRP', ['Fargo'], '1996', false],
  ['Open.Season.2006.1080p-GRP', ['Open Season'], '2006', true],
  ['The.Matrix.1080p', ['The Matrix'], '', false],
];
for (const [t, names, year, exp] of M) eq('film: ' + t, sameMovie(t, names, year), exp);

const film = (t: string, tracker = 'nCore', seeds = 10) => rel('Cam.2018.' + t, tracker, seeds);
const movie = (list: Release[], p = P) => pickMovie(list, ['Cam'], '2018', p)?.title.slice(9) || null;
eq('film: tracker, then codec, then seeders',
  movie([film('1080p.H.265-A', 'RuTor', 999), film('1080p.x264-B', 'nCore', 500), film('1080p.H.265-C', 'nCore', 5), film('1080p.H.265-D', 'nCore', 7)]),
  '1080p.H.265-D');
eq('film: 3D and discs are never picked', movie([film('1080p.3D.HSBS.x265-A'), film('1080p.COMPLETE.BLURAY-A')]), null);
eq('film: any other release before a cinema copy', movie([film('1080p.HDTS.H.265-A', 'nCore', 900), film('1080p.x264-B', 'RuTor', 1)]), '1080p.x264-B');
eq('film: a cinema copy when there is nothing else', movie([film('1080p.HDTS.H.265-A'), film('1080p.x264-B', 'nCore', 0)]), '1080p.HDTS.H.265-A');
eq('film: no cinema copy while a real release exists in another quality', movie([film('1080p.HDTS.H.265-A'), film('2160p.x265-B')]), null);
eq('film: DTS is not TS', movie([film('1080p.BluRay.DTS.x264-A')]), '1080p.BluRay.DTS.x264-A');
eq('film: wrong quality', movie([film('2160p.H.265-A')]), null);

/* language: required */
const ukr = 'Tulsa King / Король Талси (Season 1) 1080p WEB-DL H.264 Ukr/Eng';
const uk = { ...P, lang: 'uk' };
eq('language beats tracker, codec and seeders', titles([rel(hevc, 'nCore', 900), rel(ukr, 'RuTor', 1)], 1, show, uk), every(ukr, 4));
eq('Toloka is Ukrainian without a tag', titles([rel(hevc), rel(avc, 'Toloka')], 1, show, uk), every(avc, 4));
eq('nCore is Hungarian', titles([rel(ukr, 'RuTor', 900), rel(avc)], 1, show, { ...P, lang: 'hu' }), every(avc, 4));
eq('no season in another language', titles([rel(hevc), rel(avc, 'RuTor')], 1, show, uk), []);
eq('any language changes nothing', titles([rel(ukr, 'RuTor', 900), rel(hevc)], 1, show, { ...P, lang: 'any' }), every(hevc, 4));
eq('film: language', movie([film('1080p.H.265-A', 'nCore', 900), film('1080p.UKR.ENG.x264-B', 'RuTor', 1)], uk), '1080p.UKR.ENG.x264-B');
eq('film: nothing in another language', movie([film('1080p.H.265-A')], uk), null);

/* real titles that jac.red answered with on 2026-12-30 */
const real = (title: string, trackers: string[], seeders: number): Release =>
  rel(title, '', seeders, { trackers, link: title, quality: /2160p/.test(title) ? '4K' : /1080p/.test(title) ? '1080p' : /720p/.test(title) ? '720p' : '' });
const F = { quality: '1080p', lang: 'uk', tracker: 'any', codec: 'any' };
const mj = [
  real('Голодные игры: Сойка-пересмешница. Часть II / The Hunger Games: Mockingjay - Part 2 (Френсис Лоуренс / Francis Lawrence) [2015, США, BDRemux 1080p] Dub + AVO + Original (Eng) + Sub (Rus, Ukr, Eng)', ['RuTracker'], 67),
  real('Голодні ігри: Переспівниця. Частина 2 / The Hunger Games: Mockingjay - Part 2 (2015) BDRip 1080p H.265 Ukr/Eng | sub Ukr/Eng/Fre', ['Toloka'], 8),
];
const mjPick = (p: Prefs) => pickMovie(mj, ['The Hunger Games: Mockingjay - Part 2'], '2015', p)?.trackers[0];
eq('real: Ukrainian subtitles alone are not Ukrainian', mjPick(F), 'Toloka');
eq('real: any language keeps the old choice', mjPick({ ...F, lang: 'any' }), 'RuTracker');
const al = [
  real('Дивергент, глава 3: За стеной / Allegiant (Роберт Швентке / Robert Schwentke) [2016, США, HDR10, Dolby Vision, 2160p] Dub + 2x Ukr + Original (Eng) + Sub (Rus, Eng)', ['RuTracker'], 8),
  real('Дивергент. Глава 3: Віддана / Allegiant (2016) BDRemux 4K 2160p H.265 HDR 2xUkr/Eng | Sub Eng/Esp', ['Toloka', 'Mazepa'], 6),
  real('Дивергент. Глава 3: Віддана / Allegiant (2016) BDRip 1080p Ukr/Eng | Sub Eng', ['Mazepa'], 0),
];
const alPick = (list: Release[], p: Prefs) => pickMovie(list, ['Allegiant'], '2016', p)?.quality;
eq('real: only 4K is seeded', alPick(al, F), '4K');
eq('real: any language still requires the quality', alPick(al, { ...F, lang: 'any' }), undefined);
const p720 = real('Дивергент. Глава 3: Віддана / Allegiant (2016) BDRip 720p 2xUkr/Eng | Sub Eng', ['Mazepa'], 1);
eq('720p before 4K', alPick([...al, p720], F), '720p');
eq('the wanted quality first', alPick([...al, p720, { ...al[2], seeders: 1 }], F), '1080p');

const lang = (t: string, tracker = 'RuTor') => !!pickMovie([real('Allegiant (2016) 1080p ' + t, [tracker], 1)], ['Allegiant'], '2016', F);
for (const [t, exp, tracker] of [
  ['WEB-DL [UKR, EN / EN Sub]', true], ['Dub + Ukr + Original (Eng) + Sub (Rus, Ukr, Eng)', true], ['Ukr/Eng Sub Eng', true],
  ['Sub Eng | Ukr/Eng', true], ['BDRip', true, 'Mazepa'], ['BDRip', true, 'Toloka'], ['UKR.ENG.x264-GRP', true],
  ['Eng | Sub 2xUkr/Eng', false], ['Eng | Sub Ukr', false, 'Toloka'], ['ENG.UKR.SUB', false], ['Eng, укр. субтитри', false],
  ['Original + субтитры (русские, украинские)', false], ['Dub + MVO', false],
] as [string, boolean, string?][]) eq('dubbed in Ukrainian: ' + t, lang(t, tracker), exp);

const dune = [
  real('Dune.Part.Three.2026.1080p.HDCAM.MD.HUN-D3MON', ['HunTorrent'], 536),
  real('Дюна: Часть третья / Dune: Part Three (2026) TS [H.264/1080p] [DVO] [AD]', ['NNM-Club', 'BitRu'], 129),
  real('Дюна: Часть третья / Dune: Part Three (2026) TSRip [H.264] [AD]', ['NNM-Club'], 88),
];
eq('real: only cinema copies, by language', ['hu', 'ru', 'uk', 'en'].map((l) => pickMovie(dune, ['Dune: Part Three'], '2026', { ...F, lang: l })?.seeders || 0), [536, 129, 0, 0]);
eq('real: a 4K release beats a 1080p cinema copy',
  pickMovie([...dune, real('Dune.Part.Three.2026.2160p.WEB-DL.HUN.ENG-X', ['nCore'], 1)], ['Dune: Part Three'], '2026', { ...F, lang: 'hu' })?.quality, '4K');

/* sound tracks; the endings are real (jac.red, nCore) unless marked */
const speaks = (t: string, tracker: string) => ['uk', 'en', 'ru', 'hu'].filter((l) =>
  pickMovie([real('Allegiant (2016) ' + t, [tracker], 1)], ['Allegiant'], '2016', { ...F, lang: l })).join();
for (const [t, tracker, exp] of [
  ['BDRemux 1080p] Dub + AVO (Сербин) + Original (Eng) + Sub (Rus, Eng)', 'RuTracker', 'en,ru'],
  ['BDRip 720p] Dub (iTunes) + Original Eng + Sub rus, eng', 'RuTracker', 'en,ru'],
  ['BDRip-AVC] Dub + Sub Eng', 'RuTracker', 'ru'],
  ['BDRip] Dub (iTunes) + Sub (Rus, Eng) + Original (Eng)', 'RuTracker', 'en,ru'],
  ['WEB-DL 2160p, SDR] Dub + MVO + AVO + Dub Ukr + Original Eng + Sub (Rus, Eng)', 'RuTracker', 'uk,en,ru'],
  ['BDRip (1080p) | Дубляж', 'Kinozal', 'ru'],
  ['BDRip (1080p)', 'Kinozal', 'ru'],
  ['WEB-DL-HEVC 2160p | 4K | Dolby Vision TV | D, P', 'RuTor', 'ru'],
  ['BDRip 1080p | D | UKR', 'RuTor', 'uk,ru'],
  ['WEB-DL [H.264/1080p] [UKR, EN / EN Sub]', 'NNM-Club', 'uk,en'],
  ['BDRemux [H.264/1080p]', 'NNM-Club', 'ru'],
  ['BDRip 1080p H.265 Ukr/Eng | sub Ukr/Eng/Fre', 'Toloka', 'uk,en'],
  ['1080p.AMZN.WEB-DL.DDP5.1.Atmos.H.264.HUN.ENG-PTHD', 'nCore', 'en,hu'],
  ['1080p.MA.WEBRip.x264.HUN-FULCRUM', 'nCore', 'hu'],
  // by hand
  ['WEB-DL 1080p] Original (Eng) + Sub (Rus, Eng)', 'RuTracker', 'en'],
  ['WEB-DL 1080p] Dub Ukr + Original (Eng)', 'RuTracker', 'uk,en'],
  ['WEB-DL 1080p] [JAP+Sub]', 'RuTracker', ''],
  ['WEB-DL 1080p] [RUS(ext), ENG, JAP+Sub]', 'RuTracker', 'en,ru'],
  ['BDRip 1080p Ukr/Eng | Sub Eng', 'RuTor', 'uk,en'],
  ['WEB-DL 1080p Ukr | Eng Sub', 'RuTor', 'uk'],
] as [string, string, string][]) eq(`speaks: ${tracker} ${t}`, speaks(t, tracker), exp);
for (const n of ['The English', 'Russian Doll', 'Rush'])
  eq('a name is not a language: ' + n, ['en', 'ru'].filter((l) => pickMovie([real(n + ' (2016) 1080p WEB-DL', ['Toloka'], 1)], [n], '2016', { ...F, lang: l })), []);

const uhd = 'Король Талси (Сезон 1) / Tulsa King (Season 1) (2022) WEB-DL 2160p H.265 Ukr/Eng';
eq('season: another quality in the chosen language', titles([rel(hevc), rel(uhd, 'Toloka')], 1, show, uk), every(uhd, 4));
eq('season: the wanted quality first', titles([rel(uhd, 'Toloka', 900), rel(ukr, 'RuTor', 1)], 1, show, uk), every(ukr, 4));

console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
