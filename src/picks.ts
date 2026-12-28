// Asking the sources: for the automatic choice (rules: autopick.ts) and the torrents screen.
// Answers are kept in memory per source and query, so changed preferences apply at once,
// and jac.red — always asked just by name — gets one request per show, not one per season.

import { settings, type Card } from './store';
import { tmdb } from './api/tmdb';
import { dedupe, searchOne, sources, type Source, type TorrentResult } from './api/parser';
import { loadShow } from './follows';
import { pickMovie, pickSeason, sameMovie, type Picked, type Prefs } from './autopick';
import { foundEnough, queryName, searchText, type Release, type ShowState, type Offer } from './releases';
import { animeQueries, sourceQuery } from './anime';
import { animeOf, isAni, releaseNames } from './api/anilist';
import { log } from './log';
import { noteResults } from './badges';
import { t } from './i18n';
import { pad } from './core/pad';

const TTL = 3 * 3600000;
const RETRY = 10 * 60000; // after an error: no new request on every redraw
const KEEP = 24;
const PAUSE = 6000; // jac.red answers 429 to requests that come one after another

interface Answer {
  at: number; // 0 = still waiting
  error: string;
  list: TorrentResult[];
  done: Promise<void>;
}
const answers = new Map<string, Answer>();

export const autoPickOn = () => settings().autoPick === '1';

export function prefs(): Prefs {
  const s = settings();
  return { quality: s.pickQuality, tracker: s.pickTracker.trim(), codec: s.pickCodec };
}

/* ---------- releases that turned out to be bad (until Lumo is restarted) ---------- */

const skips = new Set<string>();
/** The link is dead, or (with a label) that episode is not inside. */
export function skipPick(link: string, label = '') {
  if (link) skips.add(link + '|' + label);
}
const skipped = (link: string, label = '') => skips.has(link + '|') || skips.has(link + '|' + label);
/** Changes when something was skipped: the page has to be redrawn. */
export const skipCount = () => skips.size;

/* ---------- search ---------- */

const askedAt = new Map<string, number>();

/** `maxAge`: how old an answer may be, ms (0 = ask again). */
function known(src: Source, query: string, maxAge: number): Answer | null {
  const old = answers.get([src.type, src.url, src.key, query].join('|'));
  if (!old) return null;
  return !old.at || Date.now() - old.at < (old.error ? Math.min(RETRY, maxAge) : maxAge) ? old : null;
}

function ask(src: Source, query: string, maxAge: number): Answer {
  const key = [src.type, src.url, src.key, query].join('|');
  const old = known(src, query, maxAge);
  if (old) return old;
  askedAt.set(src.url, Date.now());
  const a: Answer = { at: 0, error: '', list: [], done: Promise.resolve() };
  a.done = searchOne(src, query)
    .then(
      (list) => void (a.list = list.filter((r) => r.link)),
      (e) => {
        a.error = e?.message || String(e);
        log('warn', 'autopick:', src.name, a.error);
      },
    )
    .then(() => void (a.at = Date.now()));
  answers.delete(key);
  answers.set(key, a);
  if (answers.size > KEEP) answers.delete(answers.keys().next().value!);
  return a;
}

/**
 * Asks every source. `texts` = what to ask for and (or '') another way to say it: a source
 * that found too little is asked once more, after a pause. Never more than two requests.
 */
export async function search(
  texts: (src: Source) => string[],
  enough: (list: TorrentResult[]) => boolean,
  maxAge = TTL,
  onMore: (text: string) => void = () => {},
): Promise<{ results: TorrentResult[]; failed: string[]; errors: string[] }> {
  const all = sources();
  if (!all.length) throw new Error(t('Не налаштовано жодного джерела торрентів (Налаштування → Парсер)'));
  const asked = await Promise.all(
    all.map(async (src) => {
      const [text, other] = texts(src);
      const a = ask(src, text, maxAge);
      await a.done;
      if (a.error || !other || other === text || enough(a.list)) return { src, error: a.error, none: !!a.error, list: a.list };
      onMore(other);
      if (src.type !== 'prowlarr' && !known(src, other, maxAge)) {
        const rest = (askedAt.get(src.url) || 0) + PAUSE - Date.now();
        if (rest > 0) await new Promise((r) => setTimeout(r, rest));
      }
      const b = ask(src, other, maxAge);
      await b.done;
      return { src, error: b.error, none: false, list: a.list.concat(b.list) };
    }),
  );
  if (asked.every((x) => x.none)) throw new Error(asked[0].error);
  const bad = asked.filter((x) => x.error);
  return {
    results: dedupe(asked.flatMap((x) => x.list)),
    failed: bad.map((x) => x.src.name),
    errors: bad.map((x) => `${x.src.name}: ${x.error}`),
  };
}

/** `failed`: sources that did not answer, so a better release may exist. */
export async function findSeason(
  card: Card,
  d: any,
  season: number,
  again: boolean,
) {
  return findShowSeason(await loadShow(card, d), season, again);
}

export async function findShowSeason(show: ShowState, season: number, again: boolean, playing?: Release)
  : Promise<{ found: Map<string, Picked>; failed: string[] }> {
  const what = 'S' + pad(season);
  const { results, failed } = await search(
    (src) => [searchText(show, '', src.type, what), searchText(show, '', src.type, what, 1)],
    (list) => foundEnough(list, show),
    again ? 0 : TTL,
  );
  return { found: pickSeason(results, season, show, prefs(), skipped, playing), failed };
}

export async function findMovie(card: Card, again: boolean): Promise<{ offer: Offer | null; failed: string[] }> {
  // releases are often named in English whatever the original language is
  const d = isAni(card) ? null : await tmdb(`/movie/${card.id}`, { language: 'en-US' }).catch(() => null);
  const anime = isAni(card) || d ? await animeOf(card, d || undefined) : null;
  const names = [...(anime ? releaseNames(anime) : []), card.original, d?.title || '', card.title].filter((n, i, all) => n && all.indexOf(n) === i);
  const { results, failed } = await search(
    (src) =>
      anime
        ? animeQueries(anime, '', card.year).map((q) => sourceQuery(q, src.type))
        : [`${queryName({ names }, '')} ${card.year}`],
    (list) => list.some((r) => sameMovie(r.title, names, card.year)),
    again ? 0 : TTL,
  );
  noteResults(card, names, results, !failed.length);
  return { offer: pickMovie(results, names, card.year, prefs(), skipped), failed };
}
