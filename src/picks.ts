// Choosing a release automatically, the part that asks the sources (rules: autopick.ts).
// Answers are kept in memory per source and query, so changed preferences apply at once,
// and jac.red — always asked just by name — gets one request per show, not one per season.

import { settings, type Card } from './store';
import { tmdb } from './api/tmdb';
import { dedupe, searchOne, sources, type Source, type TorrentResult } from './api/parser';
import { loadShow } from './follows';
import { pickMovie, pickSeason, type Picked, type Prefs } from './autopick';
import { queryName, type Offer } from './releases';
import { log } from './log';
import { noteResults } from './badges';

const TTL = 3 * 3600000;
const RETRY = 10 * 60000; // after an error: no new request on every redraw
const KEEP = 24;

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

function ask(src: Source, query: string, again: boolean): Answer {
  const key = [src.type, src.url, src.key, query].join('|');
  const old = answers.get(key);
  if (old && (!old.at || (!again && Date.now() - old.at < (old.error ? RETRY : TTL)))) return old;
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

/** Prowlarr understands "Name S04"; jac.red-like sources write "4 сезон", so they get just the name. */
async function search(name: string, season: string, again: boolean) {
  const list = sources();
  if (!list.length) throw new Error('Не налаштовано жодного джерела торрентів');
  const asked = list.map((src) => ({
    src,
    a: ask(src, season && src.type === 'prowlarr' ? `${name} ${season}` : name, again),
  }));
  await Promise.all(asked.map((x) => x.a.done));
  const failed = asked.filter((x) => x.a.error).map((x) => x.src.name);
  if (failed.length === list.length) throw new Error(asked[0].a.error);
  return { results: dedupe(asked.flatMap((x) => x.a.list)), failed };
}

/** `failed`: sources that did not answer, so a better release may exist. */
export async function findSeason(
  card: Card,
  d: any,
  season: number,
  again: boolean,
): Promise<{ found: Map<string, Picked>; failed: string[] }> {
  const show = await loadShow(card, d);
  const { results, failed } = await search(queryName(show, ''), 'S' + (season < 10 ? '0' : '') + season, again);
  return { found: pickSeason(results, season, show, prefs(), skipped), failed };
}

export async function findMovie(card: Card, again: boolean): Promise<{ offer: Offer | null; failed: string[] }> {
  // releases are often named in English whatever the original language is
  const en = await tmdb(`/movie/${card.id}`, { language: 'en-US' }).then((r: any) => r.title || '', () => '');
  const names = [card.original, en, card.title].filter((n, i, all) => n && all.indexOf(n) === i);
  const { results, failed } = await search(`${queryName({ names }, '')} ${card.year}`, '', again);
  noteResults(card, names, results, !failed.length);
  return { offer: pickMovie(results, names, card.year, prefs(), skipped), failed };
}
