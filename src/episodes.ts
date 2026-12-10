// Season / episode detection from torrent file paths.
//
// Explicit markers (always used):    S02E06 · s2.e6 · 2x06 · E06 · Ep 6 · Episode 06 · Серія 5 · 5 серия
// Bare numbers (only when the torrent is clearly a series — a TV card or several videos):
//                                    "[Group] Show - 05 (1080p).mkv" · "05. Title.mkv" · "05.mkv"
// Season when the file name has none: folder ("Season 2", "Show.S02.1080p", "2 сезон"),
//                                    then the torrent title, otherwise 1.

import { t } from './i18n';
export interface Episode {
  s: number;
  e: number;
}

export interface EpisodeContext {
  /** allow bare numbers ("- 05", "05.mkv"): TV card or more than one video */
  series: boolean;
  /** torrent title, a last resort for the season number */
  torrentTitle?: string;
}

const pad = (n: number) => (n < 10 ? '0' + n : String(n));

export function episodeLabel(ep: Episode) {
  return `S${pad(ep.s)}E${pad(ep.e)}`;
}

/**
 * Anime extras live in season 0, each kind with its own numbers: special 1 = S00E01,
 * OVA 1 = S00E101, ONA 1 = S00E201. So their ticks don't get mixed up.
 */
export type Extra = 'SP' | 'OVA' | 'ONA';
export const EXTRA_BASE: Record<Extra, number> = { SP: 0, OVA: 100, ONA: 200 };

/** How a label is shown: "S01E05", "OVA 1", "Спешл 3". */
export function epName(label: string): string {
  const m = /^S00E(\d+)$/.exec(label);
  if (!m || +m[1] > 299) return label;
  const n = +m[1] % 100;
  return +m[1] > 200 ? `ONA ${n}` : +m[1] > 100 ? `OVA ${n}` : t('Спешл {0}', n);
}

function seasonIn(text: string): number | null {
  const m =
    text.match(/s(\d{1,2})[ ._-]?e\d/i) || // "Show - S02E06" in a torrent title
    text.match(/season[ ._-]?(\d{1,2})(?!\d)/i) ||
    text.match(/(?:^|[^a-z0-9])s(\d{1,2})(?![0-9]|[ ._-]?e\d)/i) ||
    text.match(/(\d{1,2})[ ._-]*(?:-?й[ ._-]*)?сезон/i) ||
    text.match(/сезон[ ._:-]*(\d{1,2})(?!\d)/i) ||
    text.match(/(?:^|[^0-9])(\d{1,2})[xх]\d{2}(?!\d)/i); // "[04x01-07 из 10]"
  const n = m ? +m[1] : 0;
  return n > 0 && n < 100 ? n : null;
}

export function episodeOf(path: string, ctx: EpisodeContext): Episode | null {
  const parts = path.split('/');
  const file = parts.pop() || path;
  const name = file.replace(/\.[a-z0-9]{2,4}$/i, ''); // drop extension

  // 1. explicit season + episode
  let m = name.match(/s(\d{1,2})[ ._-]?e(\d{1,4})(?!\d)/i) || name.match(/(?:^|[^0-9])(\d{1,2})x(\d{2,3})(?!\d)/i);
  if (m) return { s: +m[1], e: +m[2] };

  // 2. episode only — season comes from the folders / torrent title
  let e: number | null = null;
  m =
    name.match(/(?:^|[^a-z])(?:episode|ep|e)[ ._-]?(\d{1,4})(?!\d)/i) ||
    name.match(/(?:серія|серия|seriya)[ ._-]*(\d{1,4})(?!\d)/i) ||
    name.match(/(?:^|[^0-9])(\d{1,4})[ ._-]*(?:серія|серия)/i);
  if (m) e = +m[1];

  if (e === null && ctx.series) {
    const bare = name.replace(/^(\s*\[[^\]]*\]\s*)+/, ''); // "[SubsPlease] " tags
    m =
      bare.match(/\s-\s(\d{1,4})(?:v\d)?(?=[\s.\[(]|$)/) || // "Show - 05 (1080p)"
      bare.match(/^(\d{1,3})(?=[ ._\-\])]|$)/); // "05. Title" / "05"
    if (m) e = +m[1];
  }
  // a year is not an episode ("WALL-E.2008", "Show.E.2019")
  if (e === null || e <= 0 || (e >= 1900 && e <= 2099)) return null;

  const s = seasonIn(parts.join('/')) ?? seasonIn(ctx.torrentTitle || '') ?? 1;
  return { s, e };
}
