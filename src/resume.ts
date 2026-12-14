// Where a film or an episode was stopped, PURE part: what to remember after the player has answered,
// and from where to start next time. Kept per title (store.ts `positions`), not per torrent, so another
// release goes on from the same minute. Tests: npm run test:resume

import type { PlayResult } from './releases';

export interface Position {
  p: number; // seconds
  d: number; // the whole length, seconds (0 = unknown)
  t: number; // when it was stopped
}

/** Stopped in the first minute: nothing worth remembering. */
const TOO_EARLY = 60;
/** A film is ticked at 85 %, but the rest of it may be 15 minutes: the place is kept until here. */
const FILM_END = 0.95;
/** Start a little earlier, to remember the scene. */
const REWIND = 5;

/**
 * What to do with the remembered place: a new one, null = forget it, undefined = leave it as it is.
 * `from` = where this playback was started (ms; 0 = from the beginning on purpose, undefined = not told).
 */
export function afterPlay(r: PlayResult | null, watched: boolean, film: boolean, from: number | undefined, now: number): Position | null | undefined {
  if (!r) return undefined; // Mac, or the answer is lost
  const p = Math.round((r.position || 0) / 1000);
  const d = Math.round((r.duration || 0) / 1000);
  const place = { p, d, t: now };
  if (watched) {
    if (film && d && p >= TOO_EARLY && p / d < FILM_END) return place;
    // a player that says nothing is ticked by time alone: nothing is known about the place
    return d || r.code === 1 || r.endBy === 'playback_completion' ? null : undefined;
  }
  if (p >= TOO_EARLY) return place;
  // closed at once: what was remembered stays, unless the user wanted to start over
  return from === 0 && d ? null : undefined;
}

/** Where to start, ms. */
export const startAt = (x: Position): number => Math.max(0, x.p - REWIND) * 1000;

/** 2050 → "34:10", 5025 → "1:23:45" */
export function clock(sec: number): string {
  const two = (n: number) => (n < 10 ? '0' + n : String(n));
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec / 60) % 60;
  return (h ? h + ':' + two(m) : String(m)) + ':' + two(Math.floor(sec) % 60);
}
