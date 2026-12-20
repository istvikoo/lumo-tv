import { proxyConfig, parseProxyUrl, saveProxy, type ProxyRequest } from '../src/proxy';
import { imageUrl } from '../src/proxyImages';
import { animeRows, aniSearch, checkAniList } from '../src/api/anilist';
import { searchOne, testSource, type Source } from '../src/api/parser';
import { request } from '../src/api/http';
// Run: npm run test:catalog — films that are not out yet never get into the catalog
import { settings } from '../src/store';
import { cards, tmdb, searchRow } from '../src/api/tmdb';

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
const cartoon = (title: string, original_language: string) => ({ ...film(title, day(-1)), original_language, genre_ids: [16] });
eq(
  'anime is only in its own section; other animation and Japanese films stay',
  titles([cartoon('anime', 'ja'), cartoon('cartoon', 'en'), cartoon('donghua', 'zh'), { ...film('japanese film', day(-1)), original_language: 'ja', genre_ids: [18] }], 'movie'),
  ['cartoon', 'donghua', 'japanese film'],
);
eq('nothing at all', titles(undefined as any), []);

async function animeSearch() {
  const date = (offset: number) => {
    const [year, month, dayOfMonth] = day(offset).split('-').map(Number);
    return { year, month, day: dayOfMonth };
  };
  const hit = (offset: number) => ({ ...cartoon('Завтра', 'ja'), original_title: '明日', release_date: day(offset) });
  const movie = { id: 11, format: 'MOVIE', title: { native: '明日', romaji: 'Tomorrow' }, startDate: date(0), status: 'FINISHED' };
  const upcoming = { ...movie, id: 12, status: 'NOT_YET_RELEASED', startDate: date(1) };
  let movies = [hit(1)];
  let shows: unknown[] = [];
  let media: unknown[] = [upcoming];
  const queries: string[] = [];
  (globalThis as any).window = { lumo: {
    fetch: async (url: string, opts: { body: string }) => {
      if (url.includes('/search/')) {
        return { status: 200, text: JSON.stringify({ results: url.includes('/search/movie') ? movies : shows }) };
      }
      queries.push(JSON.parse(opts.body).query);
      return { status: 200, text: JSON.stringify({ data: { p0: { media } } }) };
    },
  } };
  const ids = async (q: string) => (await aniSearch(q)).map(c => c.id);
  eq('Cyrillic: no unreleased film', await ids('Завтра'), []);
  eq('no AniList request for future TMDB films', queries.length, 0);

  movies = [hit(0)];
  media = [
    { ...upcoming, startDate: date(0) }, { ...movie, id: 13, status: 'CANCELLED' },
    { ...movie, id: 14, startDate: date(1) }, movie,
  ];
  eq('Cyrillic: discard cancelled and upcoming matches before picking the root', await ids('Сьогодні'), [-11]);
  eq('Cyrillic: request only released anime and exclude music', queries[queries.length - 1]?.includes('status_in:[RELEASING,FINISHED,HIATUS],format_not:MUSIC'), true);
  media = [{ ...movie, startDate: date(1) }];
  eq('Cyrillic: a future AniList date wins over a stale status', await ids('Прем’єра'), []);
  media = [
    movie, { ...movie, id: 15, title: { romaji: 'Later' }, startDate: date(1) },
    { ...movie, id: 16, title: { romaji: 'Unknown' }, startDate: null },
    { ...movie, id: 19, title: { romaji: 'Incomplete' }, startDate: { year: date(0).year } },
    { id: 17, format: 'TV', status: 'RELEASING', title: { romaji: 'Series' } },
    { id: 18, format: 'MUSIC', status: 'FINISHED', title: { romaji: 'Song' } },
  ];
  eq('Latin: today and airing shows stay, future and undated films are skipped', await ids('Tomorrow'), [-11, -17]);
  const now = Date.now;
  try {
    Date.now = () => now() + 601000;
    media = [{ ...movie, id: 20 }];
    eq('a new release can appear after the search cache expires', await ids('Прем’єра'), [-20]);
  } finally {
    Date.now = now;
  }
  movies = [];
  shows = [{ genre_ids: [16], original_language: 'ja', original_name: '明日', first_air_date: day(0) }];
  media = [];
  eq('TMDB offline: try Cyrillic directly', await aniSearch('Серіал', true), []);
  eq('direct query contains the original text', queries.at(-1)?.includes('Серіал'), true);
  media = [{ ...movie, id: 21, format: 'TV', status: 'HIATUS' }];
  eq('Cyrillic: shows on hiatus stay searchable', await ids('Серіал'), [-21]);
}

async function requests() {
  settings().tmdbApi = 'https://mock.invalid';
  await animeSearch();
  let count = 0;
  let fail = false;
  let parserText = '{"version":"1.0"}';
  const bridge = {
    fetch: async (url: string) => {
      count++;
      if (fail) throw new Error('offline');
      if (url.startsWith('http://parser.invalid')) return { status: 200, text: parserText };
      return { status: 200, text: '{"results":[]}' };
    },
  };
  (globalThis as any).window = { lumo: bridge };
  await Promise.all(Array.from({ length: 10 }, () => tmdb('/same')));
  eq('concurrent requests share a response', count, 1);
  await tmdb('/same');
  eq('cache hit', count, 1);
  for (let i = 0; i < 128; i++) await tmdb('/item/' + i);
  await tmdb('/same');
  eq('oldest entry evicted', count, 130);
  const now = Date.now;
  Date.now = () => now() + 601000;
  await tmdb('/same');
  eq('expired entry refreshed', count, 131);
  Date.now = now;
  fail = true;
  await tmdb('/retry').catch(() => {});
  fail = false;
  await tmdb('/retry');
  eq('failed request can be retried', count, 133);
  const ctrl = new AbortController();
  let cancelled = false;
  (window.lumo as any).cancelFetch = () => { cancelled = true; };
  const result = searchRow('movie', 'old', ctrl.signal).load();
  ctrl.abort();
  eq('old search cancelled', await result.then(() => false, e => e.name === 'AbortError' && cancelled), true);
  await searchRow('movie', 'old').load();
  eq('cancelled response not cached', count, 135);

  const calls: ProxyRequest[] = [];
  let stored = '';
  (globalThis as any).localStorage = { setItem: (_: string, value: string) => stored = value };
  (window.lumo as any).proxy = {
    seal: async () => ({ secret: 'encrypted' }),
    send: async (req: ProxyRequest) => {
      calls.push(req);
      return { status: fail ? 407 : 200, text: req.image ? 'data:image/png;base64,QQ==' : req.url.startsWith('http://parser.invalid') ? parserText : '{"data":{}}' };
    },
  };
  saveProxy({ ...await parseProxyUrl('socks5://demo:private@localhost:1080'), enabled: true, catalog: true });
  eq('password excluded from storage', stored.includes('private'), false);
  await tmdb('/worker');
  eq('custom worker via proxy', calls[0].url.startsWith('https://mock.invalid/worker?'), true);
  settings().tmdbApi = 'https://api.themoviedb.org/3';
  settings().tmdbKey = 'a'.repeat(32);
  await tmdb('/own');
  eq('personal TMDB key via proxy', new URL(calls[1].url).searchParams.get('api_key'), settings().tmdbKey);
  settings().tmdbKey = 'b'.repeat(50);
  await tmdb('/token');
  eq('personal TMDB token via proxy', calls[2].headers.Authorization, 'Bearer ' + settings().tmdbKey);
  await checkAniList();
  eq('AniList via proxy', calls[3].method, 'POST');
  eq('poster via proxy', await imageUrl('https://mock.invalid/poster'), 'data:image/png;base64,QQ==');
  settings().parserType = 'prowlarr';
  settings().parserUrl = 'http://parser.invalid';
  await testSource('main');
  eq('parser direct with only catalog enabled', count, 136);
  saveProxy({ ...proxyConfig(), catalog: false, parser: true });
  await testSource('main');
  eq('parser via proxy', calls[5].url, 'http://parser.invalid/api/v1/system/status');
  await tmdb('/direct');
  await request('http://other.invalid');
  eq('unselected traffic direct', count, 138);
  fail = true;
  eq('proxy error rejects', await testSource('main').then(() => false, () => true), true);
  eq('no direct retry', count, 138);
  fail = false;
  settings().src2Url = settings().parserUrl;
  const src: Source = { type: 'prowlarr', name: 'test', url: settings().parserUrl, key: '' };
  const rejected = (p: Promise<unknown>) => p.then(() => false, () => true);
  for (const body of ['<html>Login</html>', '', '{}', '{"error":"invalid key"}']) {
    parserText = body;
    eq('reject invalid status: ' + body, await rejected(testSource('main')), true);
    eq('reject invalid Jackett response: ' + body, await rejected(testSource('extra')), true);
    eq('reject invalid Prowlarr search: ' + body, await rejected(searchOne(src, 'test')), true);
  }
  parserText = '[]';
  eq('empty Prowlarr search', await searchOne(src, 'test'), []);
  parserText = '{"Results":[]}';
  eq('empty Jackett search', await searchOne({ ...src, type: 'jackett' }, 'test'), []);
  const check = new AbortController();
  let stopped = 0;
  (window.lumo as any).proxy.cancel = async ({ id }: { id: number }) => { stopped = id; };
  const pending = testSource('main', check.signal);
  check.abort();
  eq('cancel parser check', await pending.catch(e => e.name), 'AbortError');
  eq('cancel correct request', stopped, calls[calls.length - 1].id);
}
async function animeListCache() {
  let calls = 0;
  window.lumo!.fetch = async () => {
    calls++;
    return { status: 200, text: '{"data":{}}' };
  };
  const row = animeRows()[0];
  const now = Date.now;
  try {
    // Start in a fresh rate-limit window. Each GraphQL request batches up to six pages.
    Date.now = () => now() + 1200000;
    await Promise.all(Array.from({ length: 81 }, (_, i) => row.load(i + 1)));
    const batches = calls;
    await row.load(2);
    eq('AniList: page 2 remains at capacity', calls, batches);
    await row.load(1);
    eq('AniList: oldest page is fetched again', calls, batches + 1);
    await row.load(81);
    await row.load(1);
    eq('AniList: newest and reloaded pages stay cached', calls, batches + 1);
  } finally {
    Date.now = now;
  }
}
requests().then(animeListCache).then(() => {
  console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
  process.exit(bad ? 1 : 0);
});
