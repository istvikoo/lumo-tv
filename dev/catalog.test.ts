import { proxyConfig, parseProxyUrl, saveProxy, type ProxyRequest } from '../src/proxy';
import { imageUrl } from '../src/proxyImages';
import { animeRows, aniSearch, checkAniList } from '../src/api/anilist';
import { searchOne, testSource, type Source } from '../src/api/parser';
import { request } from '../src/api/http';
// Run: npm run test:catalog — films that are not out yet never get into the catalog
import { settings } from '../src/store';
import { forYou, rank } from '../src/api/title';
import { cards, daily, movieRows, tvRows, related, tmdb, searchRow } from '../src/api/tmdb';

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
/** TMDB's real answers about "Dune" and "Crash", shortened. */
async function relatedFilms() {
  const f = (id: number, original_title: string, release_date: string, col = 0, writer = 1) => ({
    id, title: original_title, original_title, release_date,
    belongs_to_collection: col ? { id: col } : null,
    credits: { crew: [{ id: writer, department: 'Writing' }, { id: 99, department: 'Production' }] },
  });
  const dune = f(438631, 'Dune', '2021-09-15', 726871);
  const old = f(841, 'Dune', '1984-12-14');
  const two = f(693134, 'Dune: Part Two', '2024-02-27', 726871);
  const three = f(1170608, 'Dune: Part Three', day(5), 726871);
  const crash = f(1640, 'Crash', '2005-05-06', 0, 2);
  const films = [three, two, dune, old, crash, f(884, 'Crash', '1996-07-17', 0, 3)];
  let broken = '';
  (globalThis as any).window = { lumo: { fetch: async (url: string) => {
    if (broken && url.includes(broken)) return { status: 404, text: '{}' };
    const { pathname, searchParams } = new URL(url);
    const id = +pathname.split('/').pop()!;
    const body = pathname.startsWith('/collection/') ? { parts: films.filter((x) => x.belongs_to_collection?.id === id) }
      : pathname === '/search/movie' ? { results: films.filter((x) => x.original_title.includes(searchParams.get('query')!)) }
      : films.find((x) => x.id === id);
    return { status: 200, text: JSON.stringify(body) };
  } } };
  let n = 0;
  const ids = async (d: any) => {
    settings().tmdbApi = 'https://related' + n++ + '.invalid'; // past the cache
    return (await related(d)).map((c) => c.id);
  };
  eq('related: the franchise and the 1984 version, by year, without itself and what is not out', await ids(dune), [841, 693134]);
  eq('related: from the 1984 version — the whole franchise', await ids(old), [438631, 693134]);
  eq('related: from a sequel — the old version too', await ids(two), [841, 438631]);
  eq('related: a namesake by other writers is left out', await ids(crash), []);
  eq('related: no data', await ids({}), []);
  broken = '/collection/';
  eq('related: without the collection — still the other version', await ids(dune), [841]);
  broken = '/search/';
  eq('related: without the search — still the franchise', await ids(dune), [693134]);
}

/** The same for shows: TMDB's real cases, shortened. */
async function relatedShows() {
  const f = (id: number, original_name: string, first_air_date: string, author: number, keyword = '', more = {}) => ({
    id, name: original_name, original_name, first_air_date, vote_count: 500, genre_ids: [18],
    created_by: [{ id: author }], credits: { crew: [] }, keywords: { results: keyword ? [{ name: keyword }] : [] }, ...more,
  });
  const shows: any[] = [
    f(1, 'NCIS', '2003-09-23', 1), f(2, 'NCIS: Sydney', '2023-11-10', 2), f(3, 'NCISters', '2010-01-01', 1),
    f(4, 'NCIS: The Podcast', '2024-01-01', 1, '', { genre_ids: [10767] }), f(5, 'NCIS: Fan Cut', '2024-01-01', 1, '', { vote_count: 1 }),
    f(10, 'Breaking Bad', '2008-01-20', 3), f(11, 'Better Call Saul', '2015-02-08', 3, 'spin off'),
    f(12, 'Pluribus', '2025-11-07', 3), f(13, 'Dune: Prophecy', '2024-11-17', 4, 'prequel'),
    f(20, 'The Office', '2005-03-24', 5, 'remake'), f(21, 'The Office', '2001-07-09', 5), f(22, 'The Office', '1995-01-01', 6),
    f(23, 'Parks and Recreation', '2009-04-09', 5),
  ];
  const plainOnes = shows.map(({ created_by, credits, keywords, ...r }) => r); // lists have no authors
  let broken = '';
  (globalThis as any).window = { lumo: { fetch: async (url: string) => {
    if (broken && url.includes(broken)) return { status: 404, text: '{}' };
    const { pathname, searchParams } = new URL(url);
    const body = pathname === '/search/tv' ? { results: plainOnes.filter((x) => x.original_name.includes(searchParams.get('query')!)) }
      : shows.find((x) => x.id === +pathname.split('/').pop()!);
    return { status: 200, text: JSON.stringify(body) };
  } } };
  let n = 0;
  const ids = async (id: number) => {
    settings().tmdbApi = 'https://shows' + n++ + '.invalid'; // past the cache
    const d = { ...shows.find((x) => x.id === id), recommendations: { results: plainOnes } };
    return (await related(d)).map((c) => c.type + c.id);
  };
  eq('related shows: by the title, without podcasts, unknown ones and other words', await ids(1), ['tv2']);
  eq('related shows: from a spin-off to the main one', await ids(2), ['tv1']);
  eq('related shows: a tagged spin-off with a common author', await ids(10), ['tv11']);
  eq('related shows: from it to the older one only, not to the author\'s next show', await ids(11), ['tv10']);
  eq('related shows: the same title needs a common author; an author alone is not enough', await ids(20), ['tv21']);
  broken = '/search/';
  eq('related shows: without the search — still the spin-off', await ids(10), ['tv11']);
}

async function forYouRow() {
  const c = (id: number) => ({ type: 'movie' as const, id, title: 'F' + id, original: '', year: '', poster: null, vote: 0 });
  eq('for you: common first, then the place in the list', rank([[c(1), c(2), c(3)], [c(4), c(3)], []]).map((x) => x.id), [3, 1, 4, 2]);
  const answer = (url: string) => {
    const seed = Number(url.match(/movie\/(\d+)/)![1]);
    if (seed === 903) return { status: 500, text: '{}' };
    const results = (seed === 901 ? [1, 2, 3] : [3, 4]).map((id) => ({ id, title: 'F' + id, release_date: '2001-01-01' }));
    return { status: 200, text: JSON.stringify({ results }) };
  };
  (globalThis as any).window = { lumo: { fetch: async (url: string) => answer(url) } };
  const ids = async (seeds: number[], page?: number) => (await forYou(seeds.map(c), new Set(['movie1']), page)).map((x) => x.id);
  eq('for you: without the known ones, one failed seed is not the end', await ids([901, 902, 903]), [3, 2, 4]);
  eq('for you: no second page of a short list', await ids([901, 902], 2), []);
  eq('for you: all failed', await ids([903]).then(() => 'ok', () => 'error'), 'error');
}

async function genresAndPicks() {
  const all = ['a', 'b', 'c', 'd', 'e', 'f'];
  const on = (d: number, hour = 12) => daily(all, 2, new Date(2027, 0, d, hour)).join('');
  eq('picks: the same all day', on(5, 0), on(5, 23));
  eq('picks: everything in turn, nothing twice', [on(5), on(6), on(7)].join('').split('').sort().join(''), 'abcdef');
  eq('picks: no more than there are', daily(['a'], 2, new Date(2027, 0, 5)), ['a']);
  const urls: URL[] = [];
  (globalThis as any).window = { lumo: { fetch: async (url: string) => (urls.push(new URL(url)), { status: 200, text: '{"results":[]}' }) } };
  const asked = async (rows: any[], title: string) => {
    urls.length = 0;
    await rows.find((r) => r.tiles).tiles.find((r: any) => r.title === title).load(1);
    return ['with_genres', 'without_genres', 'with_type', 'vote_count.gte', 'primary_release_date.gte'].map((k) => urls[0].searchParams.get(k));
  };
  eq('genre tile: films of all years', await asked(movieRows, 'Вестерни'), ['37', null, null, '100', null]);
  eq('genre tile: cartoon series do not leave themselves out', await asked(tvRows(), 'Анімація'), ['16', null, null, '20', null]);
  eq('genre tile: documentary series are not scripted', await asked(tvRows(), 'Документальні'), ['99', null, null, '20', null]);
}

requests().then(animeListCache).then(genresAndPicks).then(forYouRow).then(relatedFilms).then(relatedShows).then(() => {
  console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
  process.exit(bad ? 1 : 0);
});
