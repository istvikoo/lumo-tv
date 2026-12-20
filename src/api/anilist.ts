// AniList (anilist.co, public, no key): everything in the «Аніме» section. Its titles have
// NEGATIVE ids (-154587 = AniList 154587), so they never mix up with TMDB's, and their pages
// have the same fields as TMDB's: following, the automatic choice and «Продовжити» need no
// code of their own. One page = the whole show, though AniList has an entry per season.
// The limit is about 30 requests a minute: rows are loaded together, answers are kept.

import { HttpError, request } from './http';
import { animeHits, details as tmdbDetails, filmReleased, tmdb, type Row } from './tmdb';
import { read, write, type Card } from '../store';
import {
  buildAnime, hasCJK, isAnime, pickRoot, queryOf, rootOf, sequels, shortNames, withAnime,
  type Anime, type Media,
} from '../anime';
import { log } from '../log';
import { t } from '../i18n';

const API = 'https://graphql.anilist.co';
const TIMEOUT = 8000;
const HOUR = 3600000;
const KEEP = 200;
const VERSION = 3; // bump when Anime or its rules change
const FRESH = 10 * 60000; // pages and lists in memory

/** Is the card's data from AniList? */
export const isAni = (c: Pick<Card, 'id'>) => c.id < 0;

/* ---------- requests ---------- */

let blockedUntil = 0;
let sent: number[] = [];

/** How many requests are left this minute (a little less than AniList allows). */
function left(): number {
  sent = sent.filter((t) => Date.now() - t < 60000);
  return 25 - sent.length;
}

export const checkAniList = () => gql('query { Page(page: 1, perPage: 1) { media(type: ANIME) { id } } }');

async function gql(query: string, variables: object = {}): Promise<any> {
  if (Date.now() < blockedUntil || left() <= 0) throw new Error(t('AniList просить зачекати хвилину'));
  sent.push(Date.now());
  try {
    const r = await request(API, { route: 'catalog', method: 'POST', body: { query, variables }, timeout: TIMEOUT });
    if (!r?.data) throw new Error('AniList: ' + (r?.errors?.[0]?.message || t('дивна відповідь')));
    return r.data;
  } catch (e) {
    if (e instanceof HttpError && e.status === 429) {
      blockedUntil = Date.now() + 60000;
      throw new Error(t('AniList просить зачекати хвилину'));
    }
    throw e;
  }
}

const FLAT = `id format status episodes synonyms startDate{year month day} endDate{year month day}
title{romaji english native} nextAiringEpisode{episode airingAt}`;
const LINKS = 'relations{edges{relationType(version:2) node{id type format}}}';
const FIELDS = `${FLAT} ${LINKS}`;
/** The neighbours come whole too: long chains of seasons need half as many requests. */
const DEEP = `${FLAT} relations{edges{relationType(version:2) node{type ${FIELDS}}}}`;
const CARD = 'id format status averageScore startDate{year month day} title{romaji english} coverImage{extraLarge}';

const two = (n: number) => (n < 10 ? '0' + n : String(n));
const date = (d: any): string => (d?.year ? `${d.year}-${two(d.month || 1)}-${two(d.day || 1)}` : '');
function localDay(seconds: number): string {
  const d = new Date(seconds * 1000);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

function toMedia(m: any): Media {
  const next = m.nextAiringEpisode;
  return {
    id: m.id,
    format: m.format || '',
    status: m.status || '',
    start: date(m.startDate),
    end: date(m.endDate),
    episodes: m.episodes || 0,
    next: next ? { episode: next.episode, date: localDay(next.airingAt) } : null,
    romaji: m.title?.romaji || '',
    english: m.title?.english || '',
    native: m.title?.native || '',
    synonyms: m.synonyms || [],
    relations: (m.relations?.edges || [])
      .filter((e: any) => e.node?.type === 'ANIME')
      .map((e: any) => ({ type: e.relationType, id: e.node.id, format: e.node.format || '' })),
  };
}

/* ---------- seasons of a show ---------- */

/** Load entries with their neighbours. */
async function learn(ids: number[], known: Map<number, Media>) {
  const data = await gql(`query($ids:[Int]){Page(perPage:20){media(id_in:$ids,type:ANIME){${DEEP}}}}`, { ids });
  for (const m of data.Page?.media || []) {
    known.set(m.id, toMedia(m));
    for (const e of m.relations?.edges || [])
      if (e.node?.type === 'ANIME' && !known.has(e.node.id)) known.set(e.node.id, toMedia(e.node));
  }
}

/** Everything connected with the entry: what it continues and what continues it. */
async function chainOf(start: Media, known: Map<number, Media>, back: boolean): Promise<Media[]> {
  let chain = sequels(start, known, back);
  for (let i = 0; i < 6 && chain.missing.length; i++) {
    const before = known.size;
    await learn(chain.missing.slice(0, 20), known);
    if (known.size === before) break; // hidden or deleted entries
    chain = sequels(start, known, back);
  }
  return chain.list;
}

interface Saved {
  v: number;
  at: number;
  /** null = AniList has no such title */
  a: Anime | null;
  /** AniList id of the show's first season (for a TMDB title: of its own entry) */
  root?: number;
}

function ttl(a: Anime | null): number {
  if (!a) return 24 * HOUR;
  return a.next || a.more ? 12 * HOUR : 7 * 24 * HOUR;
}

const failedAt = new Map<string, number>();
const running = new Map<string, Promise<Saved | null>>();

/** A kept answer, or a new one. null = AniList did not answer and nothing is known. */
function kept(
  key: string,
  load: () => Promise<{ a: Anime | null; root?: number }>,
  /** other keys this answer is good for */
  also: (x: Saved) => string[] = () => [],
): Promise<Saved | null> {
  const old = read<Record<string, Saved>>('anilist', {})[key];
  const good = old && old.v === VERSION ? old : null;
  if (good && Date.now() - good.at < ttl(good.a)) return Promise.resolve(good);
  if (Date.now() - (failedAt.get(key) || 0) < 60000) return Promise.resolve(good);
  let job = running.get(key);
  if (!job) {
    job = load().then(
      (x) => {
        const fresh: Saved = { v: VERSION, at: Date.now(), ...x };
        const all = read<Record<string, Saved>>('anilist', {});
        for (const k of [key, ...also(fresh)]) all[k] = fresh;
        const keys = Object.keys(all).sort((p, q) => all[p].at - all[q].at);
        for (const k of keys) if (all[k].v !== VERSION) delete all[k];
        for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete all[k];
        write('anilist', all);
        return fresh;
      },
      (e) => {
        failedAt.set(key, Date.now());
        log('warn', 'AniList:', key, e?.message || String(e));
        return good; // an old answer is better than none
      },
    );
    running.set(key, job);
    const end = () => void running.delete(key);
    job.then(end, end);
  }
  return job;
}

export interface Show {
  /** AniList id of the first season */
  root: number;
  a: Anime;
}

/** The whole show that an AniList entry belongs to. */
export async function showOf(id: number): Promise<Show> {
  const load = async () => {
    const known = new Map<number, Media>();
    await learn([id], known);
    const m = known.get(id);
    if (!m) throw new Error(t('На AniList немає такого аніме'));
    const root = rootOf(m, m.format === 'MOVIE' ? [m] : await chainOf(m, known, true));
    const a = buildAnime(root, m.format === 'MOVIE' ? [m] : await chainOf(root, known, false));
    const own = [root.id, ...a.seasons.flatMap((x) => x.ids)];
    a.others = Array.from(known.values())
      .filter((x) => (x.format === 'TV' || x.format === 'TV_SHORT') && !own.includes(x.id))
      .flatMap((x) => [x.english, x.romaji])
      .filter((n, i, all) => n && !a.names.includes(n) && all.indexOf(n) === i)
      .slice(0, 30);
    return { root: root.id, a };
  };
  const saved = await kept('al:' + id, load, (x) => [x.root!, ...x.a!.seasons.flatMap((y) => y.ids)].map((n) => 'al:' + n));
  if (!saved?.a || !saved.root) throw new Error(t('AniList не відповідає, спробуй ще раз'));
  return { root: saved.root, a: saved.a };
}

/** Names that releases may have. */
export function releaseNames(a: Anime): string[] {
  const short = a.seasons.length ? shortNames(a) : []; // a film must have its whole name
  return Array.from(new Set([...a.names, ...short, ...a.seasons.flatMap((s) => s.names), ...a.also]));
}

/* ---------- pages ---------- */

const GENRES: Record<string, string> = {
  Action: t('Екшн'), Adventure: t('Пригоди'), Comedy: t('Комедія'), Drama: t('Драма'), Ecchi: t('Етті'), Fantasy: t('Фентезі'),
  Horror: t('Жахи'), 'Mahou Shoujo': t('Махо-сьоджьо'), Mecha: t('Меха'), Music: t('Музика'), Mystery: t('Містика'),
  Psychological: t('Психологія'), Romance: t('Романтика'), 'Sci-Fi': t('Наукова фантастика'), 'Slice of Life': t('Повсякденність'),
  Sports: t('Спорт'), Supernatural: t('Надприродне'), Thriller: t('Трилер'),
};

const PAGE = `query($id:Int){Media(id:$id,type:ANIME){${CARD} description(asHtml:false) duration genres countryOfOrigin bannerImage
studios(isMain:true){nodes{name}}
relations{edges{node{type ${CARD}}}}
recommendations(sort:RATING_DESC,perPage:25){nodes{mediaRecommendation{type ${CARD}}}}}}`;

function toCard(m: any): Card {
  return {
    id: -m.id,
    type: m.format === 'MOVIE' ? 'movie' : 'tv',
    title: (m.title?.english || m.title?.romaji || '').replace(/’/g, "'"),
    original: m.title?.romaji || m.title?.english || '', // never in Japanese: it is searched by
    year: m.startDate?.year ? String(m.startDate.year) : '',
    poster: m.coverImage?.extraLarge || null,
    vote: (m.averageScore || 0) / 10,
  };
}

const OUT_STATUSES = ['RELEASING', 'FINISHED', 'HIATUS'];
const OUT = `status_in:[${OUT_STATUSES.join(',')}]`;
const SEARCH = `${OUT},format_not:MUSIC,sort:SEARCH_MATCH`;

function isOut(m: any): boolean {
  if (!m || !OUT_STATUSES.includes(m.status) || m.format === 'MUSIC') return false;
  if (m.format !== 'MOVIE') return true;
  // date() supplies January 1 for missing fields, which could show a film too early.
  const start = m.startDate;
  return !!(start?.year && start.month && start.day) && filmReleased(date(start));
}

/** "Show Season 2", "Show 2nd Season Part 2", "Show III" → "show" */
function baseName(title: string): string {
  let t = title.toLowerCase();
  for (let i = 0; i < 3; i++)
    t = t.replace(/[\s:,-]*(?:(?:the )?final season|season \d+|\d+(?:st|nd|rd|th) season|(?:part|cour) \d+|\s(?:i{2,3}|iv|v|vi))\s*$/, '');
  return t.replace(/[^a-z0-9]/g, '');
}

/** Lists have an entry per season, but they all open one page: the first one in the list stays. */
export function onePerShow(list: Card[]): Card[] {
  const seen = new Set<string>();
  return list.filter((c) => {
    const k = c.type + (baseName(c.title) || c.id);
    return !seen.has(k) && !!seen.add(k);
  });
}

const nodes = (list: any[] | undefined) => onePerShow((list || []).filter((m) => isOut(m) && m.type === 'ANIME').map(toCard));

const pages = new Map<number, { at: number; d: any }>();

/** An AniList title in the form of TMDB details (`id` is negative, any season of the show). */
export async function aniDetails(id: number): Promise<any> {
  const { root, a } = await showOf(-id);
  /** the season that was opened */
  const entry = a.seasons.find((s) => s.ids.includes(-id))?.n || 0;
  const hit = pages.get(root);
  if (hit && Date.now() - hit.at < FRESH) return { ...hit.d, entry };
  const m = (await gql(PAGE, { id: root })).Media;
  const card = toCard(m);
  if (a.names[0]) card.title = a.names[0].replace(/’/g, "'");
  const own = a.seasons.flatMap((s) => s.ids);
  const film = card.type === 'movie';
  const start = date(m.startDate);
  const d = withAnime(
    {
      id: -root,
      /** the card everything is stored under: the show, not one of its seasons */
      card,
      anime: a,
      ...(film ? { release_date: start } : { first_air_date: start }),
      overview: String(m.description || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/\(Source:[^)]*\)/gi, '')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&amp;/g, '&')
        .replace(/\n{2,}/g, '\n')
        .trim(),
      genres: (m.genres || []).map((g: string) => ({ name: GENRES[g] || g })),
      original_language: 'ja',
      vote_average: card.vote,
      poster_path: card.poster,
      backdrop_path: m.bannerImage || null,
      production_countries: m.countryOfOrigin ? [{ iso_3166_1: m.countryOfOrigin }] : [],
      runtime: film ? m.duration || 0 : 0,
      studio: (m.studios?.nodes || []).map((x: any) => x.name).join(', '),
      status: a.more ? 'Returning Series' : 'Ended',
      related: nodes((m.relations?.edges || []).map((e: any) => e.node)).filter((c) => !own.includes(-c.id) && c.id !== -root),
      recs: nodes((m.recommendations?.nodes || []).map((x: any) => x.mediaRecommendation)),
    },
    a,
  );
  pages.set(root, { at: Date.now(), d });
  if (pages.size > 30) pages.delete(pages.keys().next().value!);
  return { ...d, entry };
}

export async function aniRecommendations(id: number, page: number): Promise<Card[]> {
  return page > 1 ? [] : (await aniDetails(id)).recs;
}

/* ---------- lists ---------- */

interface Job {
  args: string;
  page: number;
  ok: (list: Card[]) => void;
  fail: (e: unknown) => void;
}
let queue: Job[] = [];
const lists = new Map<string, { at: number; list: Card[] }>();

/** The rows of a section ask at the same moment: that becomes one or two requests. */
async function flush() {
  const all = queue;
  queue = [];
  for (let i = 0; i < all.length; i += 6) {
    const jobs = all.slice(i, i + 6);
    const body = jobs.map((j, n) => `p${n}:Page(page:${j.page},perPage:25){media(type:ANIME,isAdult:false,${j.args}){${CARD}}}`);
    gql(`query{${body.join(' ')}}`).then(
      (data) =>
        jobs.forEach((j, n) => {
          const list = onePerShow((data[`p${n}`]?.media || []).filter(isOut).map(toCard));
          const key = `${j.args}|${j.page}`;
          lists.delete(key);
          lists.set(key, { at: Date.now(), list });
          if (lists.size > 80) lists.delete(lists.keys().next().value!);
          j.ok(list);
        }),
      (e) => jobs.forEach((j) => j.fail(e)),
    );
  }
}

function listPage(args: string, page: number): Promise<Card[]> {
  const hit = lists.get(`${args}|${page}`);
  if (hit && Date.now() - hit.at < FRESH) return Promise.resolve(hit.list);
  return new Promise((ok, fail) => {
    if (!queue.length) setTimeout(flush, 0);
    queue.push({ args, page, ok, fail });
  });
}

const SERIES = `format_in:[TV,TV_SHORT,ONA],${OUT}`;
const FILMS = `format:MOVIE,${OUT}`;

export function animeRows(): Row[] {
  const row = (title: string, args: string): Row => ({ title, load: (page = 1) => listPage(args, page) });
  const genre = (title: string, name: string) => row(title, `${SERIES},genre:"${name}",sort:POPULARITY_DESC`);
  const now = new Date();
  const season = ['WINTER', 'SPRING', 'SUMMER', 'FALL'][Math.floor(now.getMonth() / 3)];
  return [
    row(t('Зараз дивляться'), `${SERIES},sort:TRENDING_DESC`),
    row(t('Зараз виходять'), 'format_in:[TV,TV_SHORT,ONA],status:RELEASING,sort:POPULARITY_DESC'),
    row(t('Новинки сезону'), `${SERIES},season:${season},seasonYear:${now.getFullYear()},sort:POPULARITY_DESC`),
    row(t('Популярні серіали'), `${SERIES},sort:POPULARITY_DESC`),
    row(t('Популярні фільми'), `${FILMS},sort:POPULARITY_DESC`),
    row(t('Нові фільми'), `${FILMS},popularity_greater:3000,sort:START_DATE_DESC`),
    row(t('Найкращі серіали'), `${SERIES},popularity_greater:20000,sort:SCORE_DESC`),
    row(t('Найкращі фільми'), `${FILMS},popularity_greater:20000,sort:SCORE_DESC`),
    genre(t('Екшн'), 'Action'),
    genre(t('Фентезі'), 'Fantasy'),
    genre(t('Комедії'), 'Comedy'),
    genre(t('Романтика'), 'Romance'),
    genre(t('Містика'), 'Mystery'),
    genre(t('Наукова фантастика'), 'Sci-Fi'),
  ];
}

const found = new Map<string, { at: number; list: Card[] }>();

/**
 * Search. AniList doesn't know Ukrainian names, so for Cyrillic letters TMDB is asked only
 * what the anime is called in Japanese; what is shown comes from AniList.
 */
export async function aniSearch(query: string, tmdbUnavailable = false): Promise<Card[]> {
  const key = query.trim().toLowerCase();
  const old = found.get(key);
  if (old && Date.now() - old.at < FRESH) return old.list;
  let list: Card[] = [];
  if (/[а-яёіїєґ]/i.test(key)) {
    // A direct match is still possible. Keep it out of the translated search cache
    // so a retry can resolve the original Japanese title when TMDB recovers.
    if (tmdbUnavailable) return listPage(`search:${JSON.stringify(query.trim())},${SEARCH}`, 1);
    const hits = (await animeHits(query)).slice(0, 5);
    if (hits.length) {
      const body = hits.map(
        (x, i) => `p${i}:Page(perPage:8){media(search:${JSON.stringify(x.name)},type:ANIME,isAdult:false,${SEARCH}){${FIELDS} ${CARD}}}`,
      );
      const data = await gql(`query{${body.join(' ')}}`);
      hits.forEach((x, i) => {
        const all: any[] = (data[`p${i}`]?.media || []).filter(isOut);
        const m = pickRoot(all.map(toMedia), x.type, [x.name], x.date);
        if (m) list.push(toCard(all.find((y) => y.id === m.id)));
      });
      list = onePerShow(list);
    }
  } else list = await listPage(`search:${JSON.stringify(query.trim())},${SEARCH}`, 1);
  found.set(key, { at: Date.now(), list });
  if (found.size > 50) found.delete(found.keys().next().value!);
  return list;
}

/* ---------- TMDB titles ---------- */

/** AniList's entry for an anime from TMDB (an old bookmark, a deep link). */
function match(card: Card, d: any): Promise<Saved | null> {
  return kept(`${card.type}:${card.id}`, async () => {
    const en = await tmdb(`/${card.type}/${card.id}`, { language: 'en-US' }).then((r: any) => r.name || r.title || '', () => '');
    const original = d.original_name || d.original_title || card.original;
    const names = [original, en].filter((n, i, all) => n && all.indexOf(n) === i);
    const known = new Map<number, Media>();
    let root: Media | null = null;
    for (const s of names) {
      const data = await gql(`query($s:String){Page(perPage:15){media(search:$s,type:ANIME,sort:SEARCH_MATCH){${FIELDS}}}}`, { s });
      for (const m of data.Page?.media || []) known.set(m.id, toMedia(m));
      root = pickRoot(Array.from(known.values()), card.type, names, d.first_air_date || d.release_date || '');
      if (root) break;
    }
    if (!root) return { a: null };
    const a = buildAnime(root, card.type === 'tv' ? await chainOf(root, known, false) : [root], d);
    return { a: a.names.length ? a : null, root: root.id };
  });
}

/** The AniList id (negative) of a TMDB anime; 0 = unknown. Never fails. */
export async function aniIdOf(card: Card, d: any): Promise<number> {
  if (!card.id || isAni(card) || !isAnime(d)) return 0;
  return -((await match(card, d))?.root || 0);
}

/**
 * null = not anime (or no data). For anime there is always a name to search by: from
 * AniList, else TMDB's English one, never the Japanese one. Never fails.
 */
export async function animeOf(card: Card, data?: any): Promise<Anime | null> {
  if (!card.id) return null;
  if (isAni(card))
    return showOf(-card.id).then(
      (x) => x.a,
      () => nameOnly([card.title, card.original]),
    );
  let d = data;
  try {
    if (!d) d = await tmdbDetails(card.type, card.id);
  } catch {
    return null;
  }
  if (!isAnime(d)) return null;
  const saved = await match(card, d);
  if (saved?.a) return saved.a;
  const en = await tmdb(`/${card.type}/${card.id}`, { language: 'en-US' }).then((r: any) => r.name || r.title || '', () => '');
  return nameOnly([en, card.original, card.title]);
}

function nameOnly(names: string[]): Anime {
  const name = names.find((n) => n && !hasCJK(n)) || names[names.length - 1];
  return { names: [queryOf(name)], seasons: [], next: null, also: [], last: '', more: false };
}
