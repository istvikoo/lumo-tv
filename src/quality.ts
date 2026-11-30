// The best quality a film can be found in, for the badge on its poster: the pure part.
// Tests: npm run test:quality

import { detectQuality } from './api/parser';
import { sameMovie } from './autopick';
import { afterYear, cinemaCopy } from './copies';

/** Best first. A real release always beats a copy from a cinema, whatever its resolution. */
export const BADGES = ['4K', 'FHD', 'HD', 'SD', 'TC', 'TS', 'CAM'] as const;
/** '' = nothing found */
export type Badge = (typeof BADGES)[number] | '';

export interface Found {
  title: string;
  seeders: number;
}

const UPSCALED = /up-?scal|апскейл|(?:^|[^a-z])ai[ ._-]?(?:4k|2160p)/i;

function badgeOf(title: string, year: string): Badge {
  const copy = cinemaCopy(afterYear(title, year));
  if (copy) return copy;
  switch (detectQuality(title)) {
    case '4K':
      return UPSCALED.test(title) ? 'FHD' : '4K';
    case '1080p':
      return 'FHD';
    case '720p':
      return 'HD';
    default:
      return 'SD'; // "BDRip-AVC", "WEB-DLRip"…: the resolution is written when there is something to show
  }
}

/** Only releases somebody is seeding; the whole name and the year must match. */
export function bestBadge(list: Found[], names: string[], year: string): Badge {
  let best: number = BADGES.length;
  for (const r of list) {
    if (r.seeders < 1 || !sameMovie(r.title, names, year)) continue;
    best = Math.min(best, BADGES.indexOf(badgeOf(r.title, year) as (typeof BADGES)[number]));
  }
  return BADGES[best] || '';
}

export function betterBadge(a: Badge, b: Badge): Badge {
  if (!a || !b) return a || b;
  return BADGES.indexOf(a) <= BADGES.indexOf(b) ? a : b;
}

const DAY = 24 * 3600000;

/**
 * 4K and FHD stay true (there may only be something better by now); worse ones get out of
 * date quickly — a wrong "TS" is worse than no badge.
 */
export function stillValid(badge: Badge, at: number, now: number): boolean {
  return badge === '4K' || badge === 'FHD' || now - at < 7 * DAY;
}
