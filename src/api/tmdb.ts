import { request, trimSlash } from './http';
import { settings, type Card } from '../store';
import { t } from '../i18n';

const cache = new Map<string, { t: number; data: any }>();
const pending = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 128;
const TTL = 10 * 60 * 1000;

const DIRECT = 'api.themoviedb.org';

/**
 * Can the catalog work? With an own key, or through a proxy (`tmdbApi` other than TMDB's own: it adds the
 * key itself — the public build's Cloudflare Worker, proxy/tmdb-worker.js), no key needed here.
 */
export function tmdbReady(): boolean {
  const s = settings();
  return !!s.tmdbKey.trim() || !s.tmdbApi.includes(DIRECT);
}

export async function tmdb<T = any>(path: string, params: Record<string, string | number> = {}, signal?: AbortSignal, fresh = false): Promise<T> {
  const s = settings();
  const key = s.tmdbKey.trim();
  if (!tmdbReady()) throw new Error(t('Вкажи ключ TMDB у налаштуваннях'));
  const q: Record<string, string> = { language: s.lang };
  for (const k in params) q[k] = String(params[k]);
  const headers: Record<string, string> = {};
  // v4 "API Read Access Token" is a long JWT, v3 key is 32 hex chars
  if (key.length > 40) headers.Authorization = 'Bearer ' + key;
  else if (key) q.api_key = key;
  const qs = Object.keys(q)
    .map((k) => k + '=' + encodeURIComponent(q[k]))
    .join('&');
  const url = trimSlash(s.tmdbApi) + path + '?' + qs;

  if (fresh) return request<T>(url, { headers, signal, route: 'catalog' });
  const id = JSON.stringify([url, headers.Authorization]);
  const hit = cache.get(id);
  if (hit && Date.now() - hit.t < TTL) return hit.data;
  // A search owns its abort signal. Do not cancel a different caller's request.
  const shared = !signal && pending.get(id);
  if (shared) return shared as Promise<T>;
  const job = request<T>(url, { headers, signal, route: 'catalog' });
  if (!signal) pending.set(id, job);
  try {
    const data = await job;
    if (signal?.aborted) return data;
    const now = Date.now();
    cache.delete(id);
    // Entries are in completion order, oldest first.
    for (const [k, entry] of cache) {
      if (cache.size < MAX_ENTRIES && now - entry.t < TTL) break;
      cache.delete(k);
    }
    cache.set(id, { t: now, data });
    return data;
  } finally {
    if (!signal) pending.delete(id);
  }
}

export function img(path: string | null | undefined, size: 'w92' | 'w185' | 'w342' | 'w500' | 'w780' | 'w1280' | 'original') {
  if (!path) return '';
  // AniList has whole addresses; its "medium" is 230 px wide, "large" 460
  if (/^https?:/.test(path)) return size === 'w92' || size === 'w185' ? path.replace('/cover/large/', '/cover/medium/') : path;
  return trimSlash(settings().tmdbImg) + '/' + size + path;
}

export function toCard(r: any, forceType?: 'movie' | 'tv'): Card | null {
  const type = forceType || r.media_type;
  if (type !== 'movie' && type !== 'tv') return null;
  const date: string = r.release_date || r.first_air_date || '';
  return {
    id: r.id,
    type,
    title: r.title || r.name || '',
    original: r.original_title || r.original_name || '',
    year: date.slice(0, 4),
    poster: r.poster_path || null,
    vote: r.vote_average || 0,
  };
}

/** TMDB and AniList use the same UTC cutoff for film premieres. */
export const filmReleased = (date?: string) => !!date && date <= day(0);

const released = (r: any, type?: 'movie' | 'tv') =>
  (type || r.media_type) !== 'movie' || filmReleased(r.release_date);

/** Anime has its own section with data from AniList (anilist.ts): it is never shown from TMDB. */
const isJapaneseAnimation = (r: any) => r.original_language === 'ja' && (r.genre_ids || []).includes(16);

/**
 * Every catalog list, recommendations and search go through here: films that are not out yet
 * and anime are left out.
 */
export function cards(list: any[] | undefined, forceType?: 'movie' | 'tv'): Card[] {
  return (list || [])
    .filter((r) => released(r, forceType) && !isJapaneseAnimation(r))
    .map((r) => toCard(r, forceType))
    .filter((c): c is Card => !!c);
}

export interface Row {
  title: string;
  /** holding OK on a card */
  hold?: (c: Card, el: HTMLElement) => void;
  load: (page?: number) => Promise<Card[]>;
  /** shown at once, until load() answers */
  kept?: Card[];
  /** a row of colored tiles instead of posters, each opens its whole list */
  tiles?: Row[];
  /** personal: may repeat titles of other rows, and they may repeat its */
  own?: true;
  /** «Всі» in a section: false = none (one page only), a function = opens something else */
  all?: false | (() => void);
}

/** cards() checks it anyway; asking TMDB too keeps the rows full. */
const outOnly = (path: string): Record<string, string> =>
  path === '/discover/movie' ? { 'primary_release_date.lte': day(0) } : {};

const list = (path: string, type?: 'movie' | 'tv', extra: Record<string, string | number> = {}) =>
  async (page = 1) => cards((await tmdb(path, { page, ...outOnly(path), ...extra })).results, type);

// Animation has its own sections; the rest are kids' shows, news, reality, soaps and talk shows
const NOT_SERIES = [16, 10762, 10763, 10764, 10766, 10767];

// East, South-East and South Asia, by original language (anime has its own section)
const ASIAN_SERIES = [
  'ko', 'zh', 'cn', 'ja', 'th', 'vi', 'id', 'ms', 'tl', 'km', 'lo', 'my', 'mn',
  'hi', 'ta', 'te', 'ml', 'kn', 'bn', 'mr', 'pa', 'gu', 'ur', 'si', 'ne',
];

/**
 * Several TMDB pages as one page of a row: lists filtered on our side would be too short
 * otherwise. Pages may overlap when the ranking changes, so every title is taken once.
 */
async function merged(path: string, extra: Record<string, string | number>, page: number, count: number): Promise<any[]> {
  const parts = await Promise.all(
    Array.from({ length: count }, (_, i) => {
      const r = tmdb(path, { ...extra, page: (page - 1) * count + i + 1 });
      return i ? r.catch(() => null) : r; // the first one is enough
    }),
  );
  const seen = new Set<number>();
  return parts
    .flatMap((r: any) => r?.results || [])
    .filter((x: any) => !seen.has(x.id) && !!seen.add(x.id));
}

/**
 * Series without Asian ones. TMDB has no "without language" filter, so this is done on the results. */
const seriesList = (path: string, extra: Record<string, string | number> = {}) =>
  async (page = 1) =>
    cards((await merged(path, extra, page, 2)).filter((x) => !ASIAN_SERIES.includes(x.original_language)), 'tv');

/**
 * «Зараз дивляться»: what people watch today. /trending has no filters, so everything is
 * picked from the results; `count` = TMDB pages per page of the row (few cartoons get there).
 */
const trending = (type: 'movie' | 'tv', count: number, keep: (x: any) => boolean) =>
  async (page = 1) => cards((await merged(`/trending/${type}/day`, {}, page, count)).filter(keep), type);
const hasGenre = (x: any, ...ids: number[]) => (x.genre_ids || []).some((g: number) => ids.includes(g));

const watchedNow = {
  films: trending('movie', 2, (x) => !hasGenre(x, 16)),
  series: trending('tv', 2, (x) => !hasGenre(x, ...NOT_SERIES) && !ASIAN_SERIES.includes(x.original_language)),
  // about 3 cartoons per TMDB page: 5 pages fill the row's first screen, the next ones come with the focus
  cartoons: trending('movie', 5, (x) => hasGenre(x, 16) && !ASIAN.includes(x.original_language)),
  cartoonSeries: trending('tv', 5, (x) => hasGenre(x, 16) && !ASIAN.includes(x.original_language)),
};

// Home order: (Оновлення, Історія, Для вас) → these → (Схожі на: …)
export const homeRows: Row[] = [
  { title: t('У тренді'), load: list('/trending/all/week') },
  { title: t('Зараз у кіно'), load: list('/movie/now_playing', 'movie') },
  { title: t('Фільми, які зараз дивляться'), load: watchedNow.films },
  { title: t('Серіали, які зараз дивляться'), load: watchedNow.series },
  { title: t('Популярні фільми'), load: list('/movie/popular', 'movie') },
  { title: t('Найкращі серіали'), load: seriesList('/tv/top_rated') },
  { title: t('Найкращі фільми'), load: list('/movie/top_rated', 'movie') },
];

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
// Cartoons: Japanese / Chinese / Korean animation lives in «Аніме», so it is left out here.
// TMDB discover has no "without language" filter, so this is done on the results.
const ASIAN = ['ja', 'zh', 'ko', 'cn'];
const cartoonList = (path: string, type: 'movie' | 'tv', extra: Record<string, string | number> = {}) =>
  async (page = 1) => {
    const r = await tmdb(path, { page, with_genres: 16, ...outOnly(path), ...extra });
    return cards((r.results || []).filter((x: any) => !ASIAN.includes(x.original_language)), type);
  };
const studio = (title: string, company: number): Row => ({
  title,
  load: cartoonList('/discover/movie', 'movie', { with_companies: company, sort_by: 'popularity.desc' }),
});

export function cartoonRows(): Row[] {
  return [
    { title: t('Мультфільми, які зараз дивляться'), load: watchedNow.cartoons },
    { title: t('Мультсеріали, які зараз дивляться'), load: watchedNow.cartoonSeries },
    {
      title: t('Нові мультфільми'),
      load: cartoonList('/discover/movie', 'movie', {
        'primary_release_date.gte': day(-120),
        'primary_release_date.lte': day(0),
        sort_by: 'popularity.desc',
      }),
    },
    { title: t('Популярні мультфільми'), load: cartoonList('/discover/movie', 'movie', { sort_by: 'popularity.desc' }) },
    { title: t('Популярні мультсеріали'), load: cartoonList('/discover/tv', 'tv', { sort_by: 'popularity.desc' }) },
    {
      title: t('Для малечі'),
      load: cartoonList('/discover/tv', 'tv', { with_genres: '16,10762', sort_by: 'popularity.desc' }),
    },
    {
      title: t('Найкращі мультфільми'),
      load: cartoonList('/discover/movie', 'movie', { 'vote_count.gte': 1000, sort_by: 'vote_average.desc' }),
    },
    studio('Pixar', 3),
    studio('Disney', 6125),
    studio('DreamWorks', 521),
    studio('Illumination', 6704),
    studio('Sony Animation', 2251),
    studio('LAIKA', 11537),
    {
      title: t('Українська анімація'),
      load: cartoonList('/discover/movie', 'movie', { with_original_language: 'uk', sort_by: 'popularity.desc' }),
    },
    {
      title: t('Українські мультсеріали'),
      load: cartoonList('/discover/tv', 'tv', { with_original_language: 'uk', sort_by: 'popularity.desc' }),
    },
    {
      title: t('Для дорослих'),
      load: cartoonList('/discover/tv', 'tv', {
        without_genres: '10762,10751', // not kids / family
        with_original_language: 'en',
        sort_by: 'popularity.desc',
      }),
    },
  ];
}

const FRESH = -5 * 365; // days: older titles would fill every list sorted by popularity

const popular = { sort_by: 'popularity.desc' };

/** Opens the whole genre, of all years: the sections' own rows have what is new. */
const filmGenre = (title: string, id: number): Row => ({
  title,
  load: list('/discover/movie', 'movie', { ...popular, with_genres: id, 'vote_count.gte': 100 }),
});

const genres = (tiles: Row[]): Row => ({ title: t('Жанри'), tiles, load: async () => [] });

export const movieRows: Row[] = [
  { title: t('Зараз дивляться'), load: watchedNow.films },
  // above «Популярні»: a title stands in one row only, and the popular ones would leave it just the unknown
  { title: t('Зараз у кіно'), load: list('/movie/now_playing', 'movie') },
  genres([
    filmGenre(t('Бойовики'), 28),
    filmGenre(t('Комедії'), 35),
    filmGenre(t('Трилери'), 53),
    filmGenre(t('Жахи'), 27),
    filmGenre(t('Фантастика'), 878),
    filmGenre(t('Драми'), 18),
    filmGenre(t('Детективи'), 9648),
    filmGenre(t('Фентезі'), 14),
    filmGenre(t('Пригоди'), 12),
    filmGenre(t('Кримінал'), 80),
    filmGenre(t('Романтика'), 10749),
    filmGenre(t('Сімейні'), 10751),
    filmGenre(t('Мультфільми'), 16),
    filmGenre(t('Історичні'), 36),
    filmGenre(t('Воєнні'), 10752),
    filmGenre(t('Вестерни'), 37),
    filmGenre(t('Музичні'), 10402),
    filmGenre(t('Документальні'), 99),
  ]),
  { title: t('Популярні'), load: list('/movie/popular', 'movie') },
  { title: t('Найкращі'), load: list('/movie/top_rated', 'movie') },
];

/** `n` of the list for today, other ones tomorrow; the same on every device. */
export function daily<T>(all: T[], n: number, now = new Date()): T[] {
  const today = Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000); // the user's date
  return Array.from({ length: Math.min(n, all.length) }, (_, i) => all[(today * n + i) % all.length]);
}

// The neighbours here stand on the screen together. No lists by length: TMDB's with_runtime also finds films
// of which only some other cut is that long.
const decade = (from: number) => ({ 'primary_release_date.gte': `${from}-01-01`, 'primary_release_date.lte': `${from + 9}-12-31` });
/** What is new has few votes only because it is new. */
const SETTLED = -2 * 365;

export function filmPicks(): Row[] {
  const row = (title: string, extra: Record<string, string | number>): Row => ({
    title, load: list('/discover/movie', 'movie', { ...popular, ...extra }),
  });
  return daily([
    row(t('Хіти 90-х'), { ...decade(1990), sort_by: 'vote_count.desc' }),
    row(t('Корейські трилери'), { with_original_language: 'ko', with_genres: 53, 'vote_count.gte': 100 }),
    row(t('Недооцінені фільми'), {
      'vote_average.gte': 7.3, 'vote_count.gte': 200, 'vote_count.lte': 1500,
      'primary_release_date.lte': day(SETTLED), without_genres: '16,99,10402',
    }),
    row(t('На реальних подіях'), { with_keywords: 9672, 'vote_count.gte': 500 }),
    row(t('Українське кіно'), { with_original_language: 'uk', 'vote_count.gte': 5 }),
    row(t('Фільми про пограбування'), { with_keywords: 10051, 'vote_count.gte': 300 }),
    row(t('Хіти 80-х'), { ...decade(1980), sort_by: 'vote_count.desc' }),
    row(t('Подорожі в часі'), { with_keywords: 4379, 'vote_count.gte': 300 }),
    row(t('Французьке кіно'), { with_original_language: 'fr', 'vote_count.gte': 300 }),
    row(t('Постапокаліпсис'), { with_keywords: 4458, 'vote_count.gte': 300 }),
  ], 2);
}

const HALF_YEAR = -180;

// 2 = miniseries, 4 = scripted
const series = { ...popular, with_type: '2|4', without_genres: NOT_SERIES.join(',') };

/** /tv/popular and /tv/on_the_air are not used: mostly decades-old series, soaps and daily shows. */
export function tvRows(): Row[] {
  const genre = (title: string, id: number, kind: Record<string, string | number> = series): Row => ({
    title,
    load: seriesList('/discover/tv', { ...kind, with_genres: id, 'vote_count.gte': 20 }),
  });
  return [
    { title: t('Зараз дивляться'), load: watchedNow.series },
    {
      title: t('Онгоінги'),
      load: seriesList('/discover/tv', {
        ...series,
        'air_date.gte': day(-7),
        'air_date.lte': day(7),
        'first_air_date.gte': day(FRESH),
      }),
    },
    genres([
      genre(t('Драми'), 18),
      genre(t('Комедії'), 35),
      genre(t('Кримінал'), 80),
      genre(t('Детективи'), 9648),
      genre(t('Фантастика й фентезі'), 10765),
      genre(t('Бойовики й пригоди'), 10759),
      genre(t('Війна й політика'), 10768),
      genre(t('Вестерни'), 37),
      genre(t('Сімейні'), 10751),
      genre(t('Анімація'), 16, popular),
      genre(t('Документальні'), 99, popular), // not scripted
    ]),
    {
      title: t('Нові серіали'),
      load: seriesList('/discover/tv', { ...series, 'first_air_date.gte': day(HALF_YEAR), 'first_air_date.lte': day(0) }),
    },
    {
      title: t('Популярні останніх років'),
      load: seriesList('/discover/tv', {
        ...series,
        'first_air_date.gte': day(FRESH),
        'first_air_date.lte': day(HALF_YEAR - 1), // newer ones are in the row above
        'vote_count.gte': 20,
      }),
    },
    { title: t('Найкращі за весь час'), load: seriesList('/tv/top_rated') },
  ];
}

export function seriesPicks(): Row[] {
  const row = (title: string, extra: Record<string, string | number>): Row => ({
    title, load: seriesList('/discover/tv', { ...series, ...extra }),
  });
  return daily([
    row(t('Мінісеріали'), { with_type: 2, 'vote_count.gte': 200 }),
    row(t('Скандинавські детективи'), { with_original_language: 'sv|da|no|is|fi', with_genres: '80|9648', 'vote_count.gte': 20 }),
    row(t('Недооцінені серіали'), {
      'vote_average.gte': 7.8, 'vote_count.gte': 100, 'vote_count.lte': 600, 'first_air_date.lte': day(SETTLED),
    }),
    row(t('Українські серіали'), { with_original_language: 'uk' }),
    row(t('Короткі серії'), { 'with_runtime.gte': 15, 'with_runtime.lte': 30, 'vote_count.gte': 200 }),
    row(t('Британські детективи'), { with_origin_country: 'GB', with_genres: 9648, 'vote_count.gte': 50 }),
    row(t('Хіти 2000-х'), { 'first_air_date.gte': '2000-01-01', 'first_air_date.lte': '2009-12-31', sort_by: 'vote_count.desc' }),
    row(t('Іспанські серіали'), { with_original_language: 'es', 'vote_count.gte': 100 }),
  ], 2);
}

/** "Because you watched X" */
export async function recommendations(type: 'movie' | 'tv', id: number, page = 1): Promise<Card[]> {
  const r = await tmdb(`/${type}/${id}/recommendations`, { page });
  return cards(r.results, type);
}

export function details(type: 'movie' | 'tv', id: number) {
  return tmdb(`/${type}/${id}`, { append_to_response: 'credits,recommendations,external_ids' + (type === 'tv' ? ',keywords' : '') });
}

const writers = (d: any): number[] =>
  [...(d.created_by || []), ...(d.credits?.crew || []).filter((p: any) => p.department === 'Writing')].map((p: any) => p.id);
const outOn = (r: any): string => r.release_date || r.first_air_date || '9';
const byDate = (a: any, b: any) => outOn(a).localeCompare(outOn(b));

/** documentary, news, reality, talk: podcasts and "best of" specials about a show */
const ABOUT = [99, 10763, 10764, 10767];
const SPIN_OFF = /spin.?off|prequel|sequel/i;

/**
 * Shows have no collections in TMDB. Related are:
 * - "NCIS" ↔ "NCIS: Sydney" by the title; the very same title needs a common author ("The Office" UK and US);
 * - a recommended one with a common author, if the newer of the two is tagged as a spin-off, prequel or sequel
 *   ("Better Call Saul"). An author alone is not enough: "Parks and Recreation" is no relative of "The Office".
 */
async function relatedShows(d: any): Promise<Card[]> {
  const mine = writers(d);
  const base = d.original_name.split(':')[0];
  const found = await tmdb('/search/tv', { query: base }).catch(() => null);
  const titled = (found?.results || []).filter(
    (r: any) =>
      r.id !== d.id &&
      (r.original_name + ':').startsWith(base + ':') &&
      r.vote_count >= 10 && // almost unknown namesakes
      !(r.genre_ids || []).some((g: number) => ABOUT.includes(g)),
  );
  const same = (r: any) => r.original_name === d.original_name;
  const sure = titled.filter((r: any) => !same(r));
  const known = [d.id, ...titled.map((r: any) => r.id)];
  const recs = (d.recommendations?.results || []).filter((r: any) => !known.includes(r.id)).slice(0, 10);
  const checked = await Promise.all(
    (mine.length ? [...titled.filter(same).slice(0, 5), ...recs] : []).map(async (r: any) => {
      const x = await details('tv', r.id).catch(() => null);
      if (!x || !writers(x).some((id) => mine.includes(id))) return null;
      const newer = byDate(x, d) > 0 ? x : d;
      return same(r) || (newer.keywords?.results || []).some((k: any) => SPIN_OFF.test(k.name)) ? r : null;
    }),
  );
  return cards([...sure, ...checked.filter(Boolean)].sort(byDate), 'tv');
}

/**
 * A film's franchise and its other screen versions, oldest first, without the film itself (shows: above).
 * TMDB doesn't link remakes: they have the same original title and a writer in common
 * ("Dune" 1984 and 2021 — Frank Herbert), unlike namesakes ("Crash" 1996 and 2005).
 * `d` — the title's details. A failed request only makes the list shorter.
 */
export async function related(d: any): Promise<Card[]> {
  if (d.original_name) return relatedShows(d);
  if (!d.original_title) return [];
  const parts = async (x: any): Promise<any[]> => {
    if (!x.belongs_to_collection) return [];
    return (await tmdb(`/collection/${x.belongs_to_collection.id}`).catch(() => null))?.parts || [];
  };
  const own = (await parts(d)).sort(byDate);
  const known = new Set<number>([d.id, ...own.map((r) => r.id)]);
  const mine = writers(d);
  // from "Dune: Part Two" the 1984 film is found by the title of the first part
  const names = [...new Set<string>([d.original_title, own[0]?.original_title || d.original_title])];
  const versions = async (name: string): Promise<any[]> => {
    const found = await tmdb('/search/movie', { query: name }).catch(() => null);
    const same = (found?.results || []).filter((r: any) => r.original_title === name && !known.has(r.id)).slice(0, 5);
    const lists = await Promise.all(
      same.map(async (r: any) => {
        const x = await details('movie', r.id).catch(() => null);
        return x && writers(x).some((id) => mine.includes(id)) ? [r, ...(await parts(x))] : [];
      }),
    );
    return lists.flat();
  };
  const all = [...own, ...(mine.length ? (await Promise.all(names.map(versions))).flat() : [])];
  const unique = new Map(all.filter((r) => r.id !== d.id).map((r) => [r.id, r]));
  return cards([...unique.values()].sort(byDate), 'movie');
}

/** Anime among TMDB's search results: only its Japanese name, to find it on AniList. */
export async function animeHits(query: string): Promise<{ type: 'movie' | 'tv'; name: string; date: string }[]> {
  const ask = async (type: 'movie' | 'tv') =>
    ((await tmdb(`/search/${type}`, { page: 1, query, include_adult: 'false' })).results || [])
      .filter((r: any) => isJapaneseAnimation(r) && released(r, type))
      .map((r: any) => ({
        type,
        name: r.original_name || r.original_title || '',
        date: r.first_air_date || r.release_date || '',
        popularity: r.popularity || 0,
      }));
  const all = (await Promise.all([ask('tv'), ask('movie')])).flat();
  return all.filter((x) => x.name).sort((a, b) => b.popularity - a.popularity);
}

/** Films and series are searched apart, so each has its own row with its own further pages. */
export const searchRow = (type: 'movie' | 'tv', query: string, signal?: AbortSignal): Row => ({
  title: type === 'movie' ? t('Фільми') : t('Серіали'),
  load: async (page = 1) => {
    const path = `/search/${type}`;
    const data = await tmdb(path, { page, ...outOnly(path), query, include_adult: 'false' }, page === 1 ? signal : undefined);
    return cards(data.results, type);
  },
});
