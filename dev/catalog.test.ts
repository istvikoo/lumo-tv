// Run: npm run test:catalog — films that are not out yet never get into the catalog
import { cards } from '../src/api/tmdb';

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const film = (title: string, release_date?: string) => ({ id: 1, title, release_date });
const titles = (list: any[], type?: 'movie' | 'tv') => cards(list, type).map((c) => c.title);

eq(
  'films: out already, today, tomorrow, next year, no date',
  titles([film('old', '1999-01-01'), film('today', day(0)), film('tomorrow', day(1)), film('later', day(400)), film('empty', ''), film('none')], 'movie'),
  ['old', 'today'],
);
eq(
  'mixed list (trending, search): only films are checked, people are dropped',
  titles([
    { ...film('film out', day(-1)), media_type: 'movie' },
    { ...film('film later', day(30)), media_type: 'movie' },
    { id: 2, name: 'series later', first_air_date: day(30), media_type: 'tv' },
    { id: 3, name: 'series without a date', media_type: 'tv' },
    { id: 4, name: 'actor', media_type: 'person' },
  ]),
  ['film out', 'series later', 'series without a date'],
);
eq('nothing at all', titles(undefined as any), []);

console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
