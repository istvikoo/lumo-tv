import { request, trimSlash } from './http';
import { settings, type Card } from '../store';

const cache = new Map<string, { t: number; data: any }>();
const TTL = 10 * 60 * 1000;

export async function tmdb<T = any>(path: string, params: Record<string, string | number> = {}): Promise<T> {
  const s = settings();
  const key = s.tmdbKey.trim();
  if (!key) throw new Error('Вкажи ключ TMDB у налаштуваннях');
  const q: Record<string, string> = { language: s.lang };
  for (const k in params) q[k] = String(params[k]);
  const headers: Record<string, string> = {};
  // v4 "API Read Access Token" is a long JWT, v3 key is 32 hex chars
  if (key.length > 40) headers.Authorization = 'Bearer ' + key;
  else q.api_key = key;
  const qs = Object.keys(q)
    .map((k) => k + '=' + encodeURIComponent(q[k]))
    .join('&');
  const url = trimSlash(s.tmdbApi) + path + '?' + qs;

  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < TTL) return hit.data;
  const data = await request<T>(url, { headers });
  cache.set(url, { t: Date.now(), data });
  return data;
}

export function img(path: string | null | undefined, size: 'w185' | 'w342' | 'w500' | 'w780' | 'w1280' | 'original') {
  if (!path) return '';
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

/** A film whose release date has come. No date = not known to be out. Series are not checked. */
const released = (r: any, type?: 'movie' | 'tv') =>
  (type || r.media_type) !== 'movie' || (!!r.release_date && r.release_date <= day(0));

/** Every catalog list, recommendations and search go through here: films that are not out yet are left out. */
export function cards(list: any[] | undefined, forceType?: 'movie' | 'tv'): Card[] {
  return (list || [])
    .filter((r) => released(r, forceType))
    .map((r) => toCard(r, forceType))
    .filter((c): c is Card => !!c);
}

export interface Row {
  title: string;
  /** button next to the title, phones only */
  action?: { label: string; run: () => void };
  /** holding OK on a card */
  hold?: (c: Card, el: HTMLElement) => void;
  load: (page?: number) => Promise<Card[]>;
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
  cartoons: trending('movie', 10, (x) => hasGenre(x, 16) && !ASIAN.includes(x.original_language)),
  cartoonSeries: trending('tv', 10, (x) => hasGenre(x, 16) && !ASIAN.includes(x.original_language)),
  // no row for anime films: only about 2 of them in 10 pages
  anime: trending('tv', 5, (x) => hasGenre(x, 16) && x.original_language === 'ja'),
};

// Home order: (Історія) → these → (Схожі на: …)
export const homeRows: Row[] = [
  { title: 'У тренді', load: list('/trending/all/week') },
  { title: 'Зараз у кіно', load: list('/movie/now_playing', 'movie') },
  { title: 'Фільми, які зараз дивляться', load: watchedNow.films },
  { title: 'Серіали, які зараз дивляться', load: watchedNow.series },
  { title: 'Популярні фільми', load: list('/movie/popular', 'movie') },
  { title: 'Найкращі серіали', load: seriesList('/tv/top_rated') },
  { title: 'Найкращі фільми', load: list('/movie/top_rated', 'movie') },
];

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const ANIME_TV = { with_genres: 16, with_original_language: 'ja' };
const ANIME_MOVIE = { with_genres: 16, with_original_language: 'ja' };
// built per call so "now airing" dates stay current
export function animeRows(): Row[] {
  return [
    { title: 'Зараз дивляться', load: watchedNow.anime },
    {
      title: 'Зараз виходять',
      load: list('/discover/tv', 'tv', {
        ...ANIME_TV,
        'air_date.gte': day(-14),
        'air_date.lte': day(7),
        'first_air_date.gte': day(-365), // fresh ongoings, not 20-year-long kids shows
        sort_by: 'popularity.desc',
      }),
    },
    { title: 'Популярні аніме-серіали', load: list('/discover/tv', 'tv', { ...ANIME_TV, sort_by: 'popularity.desc' }) },
    { title: 'Популярні аніме-фільми', load: list('/discover/movie', 'movie', { ...ANIME_MOVIE, sort_by: 'popularity.desc' }) },
    {
      title: 'Нові аніме-фільми',
      load: list('/discover/movie', 'movie', {
        ...ANIME_MOVIE,
        'primary_release_date.lte': day(0),
        'vote_count.gte': 10,
        sort_by: 'primary_release_date.desc',
      }),
    },
    {
      title: 'Найкращі аніме-серіали',
      load: list('/discover/tv', 'tv', { ...ANIME_TV, 'vote_count.gte': 300, sort_by: 'vote_average.desc' }),
    },
    {
      title: 'Найкращі аніме-фільми',
      load: list('/discover/movie', 'movie', { ...ANIME_MOVIE, 'vote_count.gte': 300, sort_by: 'vote_average.desc' }),
    },
    { title: 'Екшн і пригоди', load: list('/discover/tv', 'tv', { ...ANIME_TV, with_genres: '16,10759', sort_by: 'popularity.desc' }) },
    { title: 'Фентезі й фантастика', load: list('/discover/tv', 'tv', { ...ANIME_TV, with_genres: '16,10765', sort_by: 'popularity.desc' }) },
    { title: 'Комедії', load: list('/discover/tv', 'tv', { ...ANIME_TV, with_genres: '16,35', sort_by: 'popularity.desc' }) },
    { title: 'Детективи й містика', load: list('/discover/tv', 'tv', { ...ANIME_TV, with_genres: '16,9648', sort_by: 'popularity.desc' }) },
  ];
}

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
    { title: 'Мультфільми, які зараз дивляться', load: watchedNow.cartoons },
    { title: 'Мультсеріали, які зараз дивляться', load: watchedNow.cartoonSeries },
    {
      title: 'Нові мультфільми',
      load: cartoonList('/discover/movie', 'movie', {
        'primary_release_date.gte': day(-120),
        'primary_release_date.lte': day(0),
        sort_by: 'popularity.desc',
      }),
    },
    { title: 'Популярні мультфільми', load: cartoonList('/discover/movie', 'movie', { sort_by: 'popularity.desc' }) },
    { title: 'Популярні мультсеріали', load: cartoonList('/discover/tv', 'tv', { sort_by: 'popularity.desc' }) },
    {
      title: 'Для малечі',
      load: cartoonList('/discover/tv', 'tv', { with_genres: '16,10762', sort_by: 'popularity.desc' }),
    },
    {
      title: 'Найкращі мультфільми',
      load: cartoonList('/discover/movie', 'movie', { 'vote_count.gte': 1000, sort_by: 'vote_average.desc' }),
    },
    studio('Pixar', 3),
    studio('Disney', 6125),
    studio('DreamWorks', 521),
    studio('Illumination', 6704),
    studio('Sony Animation', 2251),
    studio('LAIKA', 11537),
    {
      title: 'Українська анімація',
      load: cartoonList('/discover/movie', 'movie', { with_original_language: 'uk', sort_by: 'popularity.desc' }),
    },
    {
      title: 'Українські мультсеріали',
      load: cartoonList('/discover/tv', 'tv', { with_original_language: 'uk', sort_by: 'popularity.desc' }),
    },
    {
      title: 'Для дорослих',
      load: cartoonList('/discover/tv', 'tv', {
        without_genres: '10762,10751', // not kids / family
        with_original_language: 'en',
        sort_by: 'popularity.desc',
      }),
    },
  ];
}

export const movieRows: Row[] = [
  { title: 'Зараз дивляться', load: watchedNow.films },
  { title: 'Популярні', load: list('/movie/popular', 'movie') },
  { title: 'Зараз у кіно', load: list('/movie/now_playing', 'movie') },
  { title: 'Найкращі', load: list('/movie/top_rated', 'movie') },
  { title: 'Бойовики', load: list('/discover/movie', 'movie', { with_genres: 28, sort_by: 'popularity.desc' }) },
  { title: 'Комедії', load: list('/discover/movie', 'movie', { with_genres: 35, sort_by: 'popularity.desc' }) },
  { title: 'Жахи', load: list('/discover/movie', 'movie', { with_genres: 27, sort_by: 'popularity.desc' }) },
  { title: 'Фантастика', load: list('/discover/movie', 'movie', { with_genres: 878, sort_by: 'popularity.desc' }) },
  { title: 'Мультфільми', load: list('/discover/movie', 'movie', { with_genres: 16, sort_by: 'popularity.desc' }) },
];

const FRESH = -5 * 365; // days: older shows would fill every list sorted by popularity
const HALF_YEAR = -180;

/** /tv/popular and /tv/on_the_air are not used: mostly decades-old series, soaps and daily shows. */
export function tvRows(): Row[] {
  const popular = { sort_by: 'popularity.desc' };
  // 2 = miniseries, 4 = scripted
  const series = { ...popular, with_type: '2|4', without_genres: NOT_SERIES.join(',') };
  const genre = (title: string, id: number): Row => ({
    title,
    load: seriesList('/discover/tv', { ...series, with_genres: id, 'first_air_date.gte': day(FRESH), 'vote_count.gte': 20 }),
  });
  return [
    { title: 'Зараз дивляться', load: watchedNow.series },
    {
      title: 'Онгоінги',
      load: seriesList('/discover/tv', {
        ...series,
        'air_date.gte': day(-7),
        'air_date.lte': day(7),
        'first_air_date.gte': day(FRESH),
      }),
    },
    {
      title: 'Нові серіали',
      load: seriesList('/discover/tv', { ...series, 'first_air_date.gte': day(HALF_YEAR), 'first_air_date.lte': day(0) }),
    },
    {
      title: 'Популярні останніх років',
      load: seriesList('/discover/tv', {
        ...series,
        'first_air_date.gte': day(FRESH),
        'first_air_date.lte': day(HALF_YEAR - 1), // newer ones are in the row above
        'vote_count.gte': 20,
      }),
    },
    { title: 'Найкращі за весь час', load: seriesList('/tv/top_rated') },
    genre('Драми', 18),
    genre('Кримінал', 80),
    genre('Фантастика', 10765),
    {
      title: 'Анімація',
      load: seriesList('/discover/tv', { ...popular, with_genres: 16, 'first_air_date.gte': day(FRESH) }),
    },
  ];
}

/** "Because you watched X" */
export async function recommendations(type: 'movie' | 'tv', id: number, page = 1): Promise<Card[]> {
  const r = await tmdb(`/${type}/${id}/recommendations`, { page });
  return cards(r.results, type);
}

export function details(type: 'movie' | 'tv', id: number) {
  return tmdb(`/${type}/${id}`, { append_to_response: 'credits,recommendations,external_ids' });
}

/** One page of search results; `more` = there are further pages. */
export async function search(query: string, page = 1): Promise<{ list: Card[]; more: boolean }> {
  const r = await tmdb('/search/multi', { query, page, include_adult: 'false' });
  return { list: cards(r.results), more: (r.page || 1) < (r.total_pages || 1) };
}
