import { proxyConfig, parseProxyUrl, saveProxy, type ProxyRequest } from '../src/proxy';
import { imageUrl } from '../src/proxyImages';
import { checkAniList } from '../src/api/anilist';
import { testSource } from '../src/api/parser';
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

async function requests() {
  settings().tmdbApi = 'https://mock.invalid';
  let count = 0;
  let fail = false;
  const bridge = {
    fetch: async () => {
      count++;
      if (fail) throw new Error('offline');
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
      return { status: fail ? 407 : 200, text: req.image ? 'data:image/png;base64,QQ==' : '{"data":{}}' };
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
}
requests().then(() => {
  console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
  process.exit(bad ? 1 : 0);
});
