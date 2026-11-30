// Run: npm run test:next
import { episodeToPlay, mergeOrder, resolveNext } from '../src/next';

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

/* 2 seasons of 3 episodes, S02E02 is the last one out */
const d = {
  seasons: [1, 2].map((n) => ({ season_number: n, episode_count: 3 })),
  last_episode_to_air: { season_number: 2, episode_number: 2 },
  next_episode_to_air: { season_number: 2, episode_number: 3, air_date: '2026-12-04' },
};
const over = { ...d, last_episode_to_air: { season_number: 2, episode_number: 3 }, next_episode_to_air: null };
const go = (last: string, watched: string[], own: string[] = [], info: any = d) => episodeToPlay(last, watched, own, info).label;

eq('not finished → the same episode', go('S01E01', []), 'S01E01');
eq('finished → the next one', go('S01E01', ['S01E01']), 'S01E02');
eq('watched ones are skipped', go('S01E01', ['S01E01', 'S01E02']), 'S01E03');
eq('end of the season → the next season', go('S01E03', ['S01E03']), 'S02E01');
eq('skipping goes over the end of a season', go('S01E02', ['S01E02', 'S01E03', 'S02E01']), 'S02E02');
eq('older unwatched ones do not matter', go('S01E03', ['S01E03'], ['S01E01', 'S01E02', 'S01E03']), 'S02E01');
eq('not out yet', go('S02E02', ['S02E02']), null);
eq('not out yet: the note has the date', /S02E03 вийде/.test(episodeToPlay('S02E02', ['S02E02'], [], d).note || ''), true);
eq('everything watched', episodeToPlay('S02E03', ['S02E03'], [], over), { label: null, note: 'Ти переглянув усі серії, що вийшли' });
eq('own torrent has it: TMDB is not asked', go('S02E02', ['S02E02'], ['S02E02', 'S02E03']), 'S02E03');
eq('absolute numbers in an own anime pack', go('S01E11', ['S01E11'], ['S01E11', 'S01E12']), 'S01E12');
eq('a film or a file without a number', [go('', []), go('Film', ['Film'])], [null, null]);
eq('no data from TMDB', go('S01E01', ['S01E01'], [], {}), 'S01E02');
eq('resolveNext: season rollover', resolveNext('S01E04', d), { label: 'S02E01' });

const all = ['home', 'movies', 'tv', 'search', 'settings'];
eq('menu: nothing saved', [mergeOrder([], all), mergeOrder(null, all), mergeOrder('x', all)], [all, all, all]);
eq('menu: saved order', mergeOrder(['tv', 'home', 'settings', 'search', 'movies'], all), ['tv', 'home', 'settings', 'search', 'movies']);
eq('menu: unknown and repeated are dropped', mergeOrder(['tv', 'old', 'tv', 'home', 'movies', 'search', 'settings'], all), ['tv', 'home', 'movies', 'search', 'settings']);
eq('menu: a new section goes after its neighbour', mergeOrder(['settings', 'tv', 'home', 'movies'], all), ['settings', 'tv', 'search', 'home', 'movies']);
eq('menu: a new first section', mergeOrder(['tv', 'movies', 'search', 'settings'], all), ['home', 'tv', 'movies', 'search', 'settings']);

console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
