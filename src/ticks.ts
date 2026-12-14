// The "watched" tick set by hand on a title's page (holding OK).

import { getProgress, isKeyWatched, setKeyWatched, setPosition, updateProgress, watchedEpisodes, watchKey, type Card } from './store';
import { watchedChanged } from './follows';

/** A film (label null) or an episode. */
export function isTicked(card: Card, label: string | null): boolean {
  const key = watchKey(card, label);
  return !!key && isKeyWatched(key);
}

/** Returns the new state; null = this can't be ticked. */
export function toggleTick(card: Card, label: string | null): boolean | null {
  const key = watchKey(card, label);
  if (!key) return null;
  const on = !isKeyWatched(key);
  setKeyWatched(key, on);
  if (on) setPosition(key, null); // done with it
  const p = getProgress(card);
  if (p) {
    const seen = watchedEpisodes(card);
    const eps = p.eps || [];
    updateProgress(card, { watched: eps.length ? eps.filter((x) => seen.includes(x)).length : label ? p.watched : +on });
  }
  watchedChanged(card);
  return on;
}
