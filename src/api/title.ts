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
