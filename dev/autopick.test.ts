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
eq('film: cinema copies, 3D and discs are never picked',
  movie([film('1080p.HDTS.H.265-A'), film('1080p.CAM.x265-A'), film('1080p.3D.HSBS.x265-A'), film('1080p.COMPLETE.BLURAY-A')]), null);
eq('film: DTS is not TS', movie([film('1080p.BluRay.DTS.x264-A')]), '1080p.BluRay.DTS.x264-A');
eq('film: wrong quality', movie([film('2160p.H.265-A')]), null);

console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
