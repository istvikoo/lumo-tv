// The second line of the Android player: "Сезон 1, серія 2 · Назва".

import { tmdb } from './api/tmdb';
import { animeOf, isAni } from './api/anilist';
import { epName } from './episodes';
import { t } from './i18n';
import { parseEp } from './releases';
import type { Card } from './store';

/** TMDB calls an episode without a name "Серія 2" / "Episode 2". */
export const realName = (name = '') => (/^(серія|серия|епізод|эпизод|episode)\s*\d+$/i.test(name.trim()) ? '' : name.trim());

/** Episode number → name. Anime is numbered by AniList here, so TMDB's names could be of other episodes. */
export async function seasonNames(card: Card, season: number): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  if (!season || card.type !== 'tv' || !card.id || isAni(card)) return names;
  try {
    const [data, anime] = await Promise.all([tmdb(`/tv/${card.id}/season/${season}`), animeOf(card)]);
    if (!anime) for (const x of data.episodes || []) if (realName(x.name)) names.set(x.episode_number, realName(x.name));
  } catch {
    // a name is optional
  }
  return names;
}

/** '' = unknown */
export async function episodeTitle(card: Card, label: string): Promise<string> {
  const ep = parseEp(label);
  return (ep && (await seasonNames(card, ep.s)).get(ep.e)) || '';
}

export function episodeLine(label: string, name: string): string {
  const ep = parseEp(label);
  const place = ep && ep.s ? t('Сезон {0}, серія {1}', ep.s, ep.e) : epName(label);
  return name ? place + ' · ' + name : place;
}
