// A title's data, wherever it comes from: AniList (negative id) or TMDB.

import { aniDetails, aniRecommendations, isAni } from './anilist';
import * as tmdb from './tmdb';
import type { Card } from '../store';

export function details(type: 'movie' | 'tv', id: number): Promise<any> {
  return isAni({ id }) ? aniDetails(id) : tmdb.details(type, id);
}

/** "Because you watched X" */
export function recommendations(c: Card, page = 1): Promise<Card[]> {
  return isAni(c) ? aniRecommendations(c.id, page) : tmdb.recommendations(c.type, c.id, page);
}

/** What several lists have in common goes first, then what stands higher in its own list. */
export function rank(lists: Card[][]): Card[] {
  const found = new Map<string, { c: Card; n: number; at: number }>();
  for (const list of lists)
    list.forEach((c, at) => {
      const x = found.get(c.type + c.id);
      if (!x) found.set(c.type + c.id, { c, n: 1, at });
      else {
        x.n++;
        x.at = Math.min(x.at, at);
      }
    });
  return [...found.values()].sort((a, b) => b.n - a.n || a.at - b.at).map((x) => x.c);
}

/** «Для вас»: what is recommended for the seeds together, 20 a page. One that fails doesn't stop the others. */
export async function forYou(seeds: Card[], known: Set<string>, page = 1): Promise<Card[]> {
  let error: unknown;
  const got = await Promise.all(seeds.map((c) => recommendations(c).catch((e) => void (error = e))));
  const lists = got.filter((x): x is Card[] => !!x);
  if (!lists.length) throw error;
  return rank(lists).filter((c) => !known.has(c.type + c.id)).slice((page - 1) * 20, page * 20);
}
