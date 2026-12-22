// The second line of the Android player: "Сезон 1, серія 2 · Назва".

import { tmdb } from './api/tmdb';
import { animeOf, isAni } from './api/anilist';
import { epName } from './episodes';
import { t } from './i18n';
import { parseEp } from './releases';
import type { Card } from './store';

/** TMDB calls an episode without a name "Серія 2" / "Episode 2". */
export const realName = (name = '') => (/^(серія|серия|епізод|эпизод|episode)\s*\d+$/i.test(name.trim()) ? '' : name.trim());

/** '' = unknown. Anime is numbered by AniList here, so TMDB's names could be of other episodes. */
export async function episodeTitle(card: Card, label: string): Promise<string> {
  const ep = parseEp(label);
  if (!ep || !ep.s || card.type !== 'tv' || !card.id || isAni(card)) return '';
  try {
    const [season, anime] = await Promise.all([tmdb(`/tv/${card.id}/season/${ep.s}`), animeOf(card)]);
    return anime ? '' : realName(season.episodes?.find((x: any) => x.episode_number === ep.e)?.name);
  } catch {
    return '';
  }
}

export function episodeLine(label: string, name: string): string {
  const ep = parseEp(label);
  const place = ep && ep.s ? t('Сезон {0}, серія {1}', ep.s, ep.e) : epName(label);
  return name ? place + ' · ' + name : place;
}
