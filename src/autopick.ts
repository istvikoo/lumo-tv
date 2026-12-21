// Choosing a release automatically, the pure part: which search result suits the user's
// preferences and which episodes it has. Only titles and TMDB are used — nothing is added
// to TorrServer until the user presses play (nCore is a private tracker).
// The quality is required; tracker and codec are preferences. Tests: npm run test:autopick

import {
  authorsOf, contentsOf, covers, epLabel, hasAired, isShow, plainName,
  type Ep, type Offer, type Release, type ShowState,
} from './releases';
import { afterYear, cinemaCopy } from './copies';

export interface Prefs {
  quality: string; // '4K' | '1080p' | '720p' | 'any'
  tracker: string; // 'nCore'…, 'any' or '' = no preference
  codec: string; // 'hevc' | 'avc' | 'any'
}

export interface Picked {
  offer: Offer;
  /** not from the same source as most of the season */
  other: boolean;
}

export function codecOf(title: string): 'hevc' | 'avc' | '' {
  if (/hevc|[xh][ ._]?265/i.test(title)) return 'hevc';
  if (/(?:^|[^a-z])avc(?![a-z])|[xh][ ._]?264/i.test(title)) return 'avc';
  return '';
}

const trackerKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function onTracker(r: Pick<Release, 'trackers'>, p: Prefs): boolean {
  return !!p.tracker && p.tracker !== 'any' && r.trackers.some((t) => trackerKey(t) === trackerKey(p.tracker));
}

const hasCodec = (r: Release, p: Prefs) => p.codec !== 'any' && codecOf(r.title) === p.codec;

// disc images: players can't open them as a single file
const DISC = /bdmv|(?:^|[^a-z])iso(?![a-z])|complete[ ._](?:uhd[ ._])?blu/i;

function suits(r: Release, p: Prefs): boolean {
  return r.seeders > 0 && !!r.link && (!p.quality || p.quality === 'any' || r.quality === p.quality) && !DISC.test(r.title);
}

const toOffer = (r: Release, sure: boolean): Offer => ({ ...r, authors: authorsOf(r.title, r.trackers), sure });

/** "PTHD · nCore · 1080p · H.265" */
export function offerLabel(o: Offer, p: Prefs): string {
  const tracker = onTracker(o, p) ? o.trackers.find((t) => trackerKey(t) === trackerKey(p.tracker)) : o.trackers[0];
  const codec = { hevc: 'H.265', avc: 'H.264', '': '' }[codecOf(o.title)];
  return [o.authors[0], tracker === o.authors[0] ? '' : tracker, o.quality, codec].filter(Boolean).join(' · ');
}

/* ---------- series ---------- */

/** Like covers(), but a pack of several finished seasons is trusted to have them whole. */
function contains(r: Release, x: Ep, show: ShowState): 'sure' | 'likely' | null {
  const has = covers(r, x, show);
  if (has === 'yes') return 'sure';
  const c = has === 'maybe' ? contentsOf(r.title, show) : null;
  const over = show.ended || (!!show.aired && show.aired.s > x.s);
  if (!c || !over || c.growing || c.eps) return null;
  if (c.all) return show.ended ? 'likely' : null;
  return c.to > c.from || !r.date ? 'likely' : null;
}

/**
 * A release for every aired episode of a season. One source for the whole season (a pack,
 * or one author's single episodes) beats the codec, so the language doesn't change between
 * episodes. The wanted tracker comes first if it has at least half of the season.
 */
export function pickSeason(
  results: Release[],
  season: number,
  show: ShowState,
  p: Prefs,
  skipped: (link: string, label: string) => boolean = () => false,
  playing?: Release,
): Map<string, Picked> {
  const out = new Map<string, Picked>();
  const last = Math.max(show.counts[season] || 0, show.aired && show.aired.s === season ? show.aired.e : 0);
  const eps: Ep[] = [];
  for (let e = 1; e <= last && hasAired({ s: season, e }, show); e++) eps.push({ s: season, e });
  if (!eps.length) return out;

  const voices = playing ? authorsOf(playing.title, playing.trackers) : [];
  const all = results
    .filter((r) => suits(r, p) && isShow(r.title, show) && r.link !== playing?.link)
    .map((r) => {
      const own = new Map<string, boolean>(); // episode → surely there
      for (const x of eps) {
        const label = epLabel(x);
        const has = skipped(r.link, label) ? null : contains(r, x, show);
        if (has) own.set(label, has === 'sure');
      }
      const tracker = onTracker(r, p);
      const codec = hasCodec(r, p);
      const authors = authorsOf(r.title, r.trackers);
      const author = authors[0];
      const sameVoice = authors.some(a => voices.some(v => v.toLowerCase() === a.toLowerCase()));
      const sameTracker = playing && r.trackers.some(t => playing.trackers.includes(t));
      const match = +sameVoice * 4 + Number(!!playing?.quality && playing.quality === r.quality) * 2 + Number(!!sameTracker);
      const source = author ? [tracker || r.trackers[0], codec, author.toLowerCase()].join('|') : r.link;
      return { r, own, tracker, codec, source, match };
    })
    .filter((x) => x.own.size);

  const union = (list: typeof all) => new Set(list.flatMap((x) => Array.from(x.own.keys()))).size;
  const reach = new Map<string, number>();
  for (const x of all) if (!reach.has(x.source)) reach.set(x.source, union(all.filter((y) => y.source === x.source)));
  const trackerFirst = union(all.filter((x) => x.tracker)) * 2 >= eps.length;

  all.sort(
    (a, b) =>
      b.match - a.match ||
      (trackerFirst ? +b.tracker - +a.tracker : 0) ||
      reach.get(b.source)! - reach.get(a.source)! ||
      +b.tracker - +a.tracker ||
      +b.codec - +a.codec ||
      b.own.size - a.own.size ||
      b.r.seeders - a.r.seeders,
  );

  const uses = new Map<string, number>();
  const chosen: { label: string; x: (typeof all)[number] }[] = [];
  for (const ep of eps) {
    const label = epLabel(ep);
    const x = all.find((y) => y.own.has(label));
    if (!x) continue;
    chosen.push({ label, x });
    uses.set(x.source, (uses.get(x.source) || 0) + 1);
  }
  const most = Math.max(0, ...Array.from(uses.values()));
  const main = chosen.find(({ x }) => uses.get(x.source) === most)?.x.source;
  for (const { label, x } of chosen) out.set(label, { offer: toOffer(x.r, !!x.own.get(label)), other: x.source !== main });
  return out;
}

/** The release most of the season comes from (for the caption). */
export function mainOffer(found: Map<string, Picked>): Offer | null {
  return Array.from(found.values()).find((x) => !x.other)?.offer || null;
}

/* ---------- films ---------- */

const COLLECTION =
  /trilog|duolog|quadrilog|antholog|collection|трилог|дилог|антолог|коллекц|колекц|(?:19|20)\d\d\s?[-–]\s?(?:19|20)\d\d/i;
const SERIES = /(?:^|[^a-z0-9])s\d{1,2}(?:e\d|[\s._-])|[сc]езон|évad/i;
const IN_3D = /(?:^|[^a-z0-9])(?:3d|h-?sbs|h-?ou)(?![a-z0-9])/i;

/** The whole name and the exact year must match: no film is better than a wrong one. */
export function sameMovie(title: string, names: string[], year: string): boolean {
  if (!/^\d{4}$/.test(year) || SERIES.test(title) || COLLECTION.test(title)) return false;
  const want = names.map(plainName).filter(Boolean);
  const hasYear = new RegExp(`(?:^|\\D)${year}(?!\\d)`).test(title);
  return title
    .split(/[/|()[\]]/)
    .map(plainName)
    .some((s) => want.some((w) => (s === w && hasYear) || (s + ' ').startsWith(`${w} ${year} `)));
}

export function pickMovie(
  results: Release[],
  names: string[],
  year: string,
  p: Prefs,
  skipped: (link: string) => boolean = () => false,
): Offer | null {
  const best = results
    .filter((r) => {
      const tail = afterYear(r.title, year);
      return suits(r, p) && !skipped(r.link) && sameMovie(r.title, names, year) && !cinemaCopy(tail) && !IN_3D.test(tail);
    })
    .sort(
      (a, b) =>
        +onTracker(b, p) - +onTracker(a, p) || +hasCodec(b, p) - +hasCodec(a, p) || b.seeders - a.seeders,
    )[0];
  return best ? toOffer(best, true) : null;
}
