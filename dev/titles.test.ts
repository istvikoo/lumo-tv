// Run: npm run test:titles — saved titles follow the language of the device, what is saved (and synced) does not change
import type { Card } from '../src/store';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};
(globalThis as any).window = globalThis;

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

const asked: string[] = [];
let status = 200;
(globalThis as any).fetch = async (input: any) => {
  const url = new URL(String(input?.url || input));
  const [type, id] = url.pathname.split('/').slice(-2);
  const lang = url.searchParams.get('language')!;
  asked.push(`${type}/${id} ${lang}`);
  const code = id === '404' ? 404 : status;
  const body = { id: +id, [type === 'tv' ? 'name' : 'title']: `${lang} ${id}`, poster_path: id === '3' ? null : `/${lang}-${id}.jpg` };
  return new Response(JSON.stringify(code === 200 ? body : {}), { status: code, headers: { 'content-type': 'application/json' } });
};

const card = (id: number, type: 'movie' | 'tv' = 'movie'): Card => ({ id, type, title: `old ${id}`, original: `o${id}`, year: '2020', poster: `/old-${id}.jpg`, vote: 7 });
const names = (list: Card[]) => list.map((c) => [c.title, c.poster]);

(async () => {
  const { saveSettings, history, addHistory } = await import('../src/store');
  const { localized, fetchTitles } = await import('../src/titles');
  const { sortedFollows } = await import('../src/follows');
  saveSettings({ tmdbKey: 'k', tmdbApi: 'http://tmdb.test/3', lang: 'en-US' });
  for (const c of [card(-5, 'tv'), card(404), card(3), card(2, 'tv'), card(1)]) addHistory(c);
  const show = { names: ['x'], counts: {}, aired: null, next: null, ended: false };
  mem.set('follows', JSON.stringify([{ card: card(2, 'tv'), show, base: { s: 1, e: 0 }, binding: null, own: [], target: '', since: 0, ready: null, alt: null, skip: [], searchAt: 0, tmdbAt: 0 }]));
  const saved = [mem.get('history'), mem.get('follows')];

  eq('nothing known yet: as saved', localized(history()), history());
  await Promise.all([fetchTitles(history()), fetchTitles(history())]);
  eq('each title is asked once, AniList never', asked.slice().sort(), ['movie/1 en-US', 'movie/3 en-US', 'movie/404 en-US', 'tv/2 en-US']);
  eq('names and posters in the new language; no poster, no such title, anime: as saved', names(localized(history())), [
    ['en-US 1', '/en-US-1.jpg'], ['en-US 2', '/en-US-2.jpg'], ['en-US 3', '/old-3.jpg'], ['old 404', '/old-404.jpg'], ['old -5', '/old--5.jpg'],
  ]);
  eq('the episode note stays', localized([{ ...card(1), note: 'S01E02' }])[0].note, 'S01E02');
  eq('followed shows too', sortedFollows()[0].f.card.title, 'en-US 2');
  eq('nothing to ask again', await fetchTitles([card(1), card(2, 'tv')]), false);

  saveSettings({ lang: 'ru-RU' });
  eq('another language: the old names are not used', localized([card(1)])[0].title, 'old 1');
  status = 500;
  await fetchTitles([card(1)]);
  eq('no answer: as saved', localized([card(1)])[0].title, 'old 1');
  status = 200;
  await fetchTitles([card(1)]);
  eq('…and asked again next time', localized([card(1)])[0].title, 'ru-RU 1');
  eq('what is saved and synced has not changed', [mem.get('history'), mem.get('follows')], saved);

  console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
  process.exit(bad ? 1 : 0);
})();
