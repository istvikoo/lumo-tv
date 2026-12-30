// Choosing a release automatically, the pure part: which search result suits the user's
// preferences and which episodes it has. Only titles and TMDB are used — nothing is added
// to TorrServer until the user presses play (nCore is a private tracker).
// The language is required. So is the quality, but only with any language: a chosen language matters
// more, and then another quality will do. Tracker and codec are preferences. Tests: npm run test:autopick

import {
  authorsOf, contentsOf, covers, epLabel, hasAired, isShow, plainName,
  type Ep, type Offer, type Release, type ShowState,
} from './releases';
import { afterYear, cinemaCopy } from './copies';

export interface Prefs {
  quality: string; // '4K' | '1080p' | '720p' | 'any'
  lang?: string; // 'uk' | 'en' | 'ru' | 'hu'; 'any' or none = all the same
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

/**
 * Ukrainian audio or subtitles mentioned in a release title: "2xUkr/Eng", "UKR.DUB",
 * "UkrDub", "Ukrainian", "UA", "укр.", "український", "украинский".
 * Whole words only: "Укрытие", "Украденный" or the country "Украина" / "Ukraine" don't count.
 */
export function isUkrainian(title: string): boolean {
  const t = title.toLowerCase();
  return (
    /(?:^|[^a-z]|\dx)ukr(?:ainian)?[ ._-]?(?:dub|sub)?s?(?![a-z])/.test(t) ||
    /(?:^|[^a-z]|\dx)ukr(?:ainian)?(?![a-z])/.test(t) ||
    /(?:^|[^а-яёіїєґ])укр(?![а-яёіїєґ])/.test(t) ||
    /українськ|украинск/.test(t) ||
    /(?:^|[^A-Za-z])UA(?![A-Za-z])/.test(title)
  );
}

/** Hungarian trackers: their releases get a flag. */
const HU_TRACKERS = ['nCore', 'HunTorrent'];
const UA_TRACKERS = ['Toloka', 'Mazepa'];
/** Flags before the tracker name. Text is ignored for Hungarian trackers, Toloka and Mazepa are always Ukrainian. */
export function flags(r: Pick<Release, 'title' | 'trackers'>): { hu: boolean; ua: boolean } {
  const hu = r.trackers.some((t) => HU_TRACKERS.includes(t));
  return { hu, ua: r.trackers.some((t) => UA_TRACKERS.includes(t)) || (!hu && isUkrainian(r.title)) };
}

const trackerKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function onTracker(r: Pick<Release, 'trackers'>, p: Prefs): boolean {
  return !!p.tracker && p.tracker !== 'any' && r.trackers.some((t) => trackerKey(t) === trackerKey(p.tracker));
}

const hasCodec = (r: Release, p: Prefs) => p.codec !== 'any' && codecOf(r.title) === p.codec;

/** The title without its subtitles: "Ukr/Eng | Sub Ukr/Eng", "Dub + Original (Eng) + Sub (Rus, Ukr, Eng)", "UKR.SUB". */
const noSubs = (title: string) =>
  title
    .replace(/(?:ukr(?:ainian)?|rus|eng?|(?:укр|рус|англ)[а-яіїє]*)[ ._-]*(?:subs?|суб[а-яіїє]*)(?=\s*(?:$|[^\sa-zа-яіїє]))/gi, ' ')
    .replace(/(^|[^a-zа-яіїє])(?:sub(?:s|titles)?(?![a-z])|суб[а-яіїє]*)[\s.:]*(?:\([^)]*\)|\[[^\]]*\]|[^|+()[\]]*)/gi, '$1 ');

// "English" and "Russian" only in capitals: "The English", "Russian Doll" are names
const ENG = /(?:^|[^a-z]|\d[xх])eng(?![a-z])|(?:^|[^а-яіїє])англ/i;
const ENG_CAPS = /(?:^|[^A-Za-z])(?:EN|ENGL[Ii]SH)(?![A-Za-z])/;
const RUS = /(?:^|[^a-z]|\d[xх])rus(?![a-z])|(?:^|[^а-яіїє])рус(?![а-яіїє])/i;
const RUS_CAPS = /(?:^|[^A-Za-z])RUSS[Ii]AN(?![A-Za-z])/;
/** Russian trackers name the dubbing: "Dub", "MVO", "Дубляж", "| D, P". */
const RUS_DUB = /(?:^|[^a-z])(?:dub|[mda]?vo)(?![a-z])|дубляж|\|\s*[DPAL]\d?(?:\s*,\s*[DPAL]\d?)*\s*(?:\||$)/i;
const UKR_DUB = /dub[ ._-]*\(?ukr|ukr[ ._-]*dub|укр[а-яіїє]*\.?\s*дубляж/gi;
const ORIGINAL = /(?:^|[^a-z])(?:original|jap|jpn|kor|chi)(?![a-z])|оригинал/i;
const RU_TRACKERS = [
  'RuTracker', 'RuTor', 'NNM-Club', 'Kinozal', 'BitRu', 'MegaPeer', 'Torrent.by', 'Korsars', 'Selezen', 'Ultradox', 'TorrentMasters',
  'LostFilm', 'BaibaKo', 'Rudub', 'Leproduction', 'Viruseproject', 'AniLibria', 'Aniliberty', 'AniFilm', 'AnimeLayer', 'Anistar', 'Anidub',
];

const isEnglish = (audio: string) => ENG.test(audio) || ENG_CAPS.test(audio);

/** On Russian trackers a release with no language named is a Russian one. */
function isRussian(audio: string, trackers: string[]): boolean {
  if (RUS.test(audio) || RUS_CAPS.test(audio)) return true;
  if (!trackers.some((t) => RU_TRACKERS.includes(t))) return false;
  return RUS_DUB.test(audio.replace(UKR_DUB, ' ')) || !(isUkrainian(audio) || isEnglish(audio) || ORIGINAL.test(audio));
}

/** Has it a sound track in the chosen language? Subtitles alone are not enough, on Toloka either. */
function inLang(r: Release, p: Prefs): boolean {
  const audio = noSubs(r.title);
  switch (p.lang) {
    case 'uk': return flags(r).ua && (isUkrainian(audio) || !isUkrainian(r.title));
    case 'en': return isEnglish(audio);
    case 'ru': return isRussian(audio, r.trackers);
    case 'hu': return flags(r).hu;
    default: return true;
  }
}

const anyLang = (p: Prefs) => !p.lang || p.lang === 'any';

/** 0 = the wanted quality, then the others: lighter 720p before 4K, unknown and SD last. */
function qualityRank(r: Release, p: Prefs): number {
  if (!p.quality || p.quality === 'any' || r.quality === p.quality) return 0;
  return ['1080p', '720p', '4K'].indexOf(r.quality) + 1 || 4;
}

// disc images: players can't open them as a single file
const DISC = /bdmv|(?:^|[^a-z])iso(?![a-z])|complete[ ._](?:uhd[ ._])?blu/i;

/** Everything but the quality. */
const playable = (r: Release, p: Prefs) => r.seeders > 0 && !!r.link && inLang(r, p) && !DISC.test(r.title);
const goodQuality = (r: Release, p: Prefs) => !anyLang(p) || !qualityRank(r, p);
const suits = (r: Release, p: Prefs) => playable(r, p) && goodQuality(r, p);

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
      const quality = qualityRank(r, p);
      const tracker = onTracker(r, p);
      const codec = hasCodec(r, p);
      const authors = authorsOf(r.title, r.trackers);
      const author = authors[0];
      const sameVoice = authors.some(a => voices.some(v => v.toLowerCase() === a.toLowerCase()));
      const sameTracker = playing && r.trackers.some(t => playing.trackers.includes(t));
      const match = +sameVoice * 4 + Number(!!playing?.quality && playing.quality === r.quality) * 2 + Number(!!sameTracker);
      const source = author ? [tracker || r.trackers[0], codec, author.toLowerCase()].join('|') : r.link;
      return { r, own, quality, tracker, codec, source, match };
    })
    .filter((x) => x.own.size);

  const union = (list: typeof all) => new Set(list.flatMap((x) => Array.from(x.own.keys()))).size;
  const reach = new Map<string, number>();
  for (const x of all) if (!reach.has(x.source)) reach.set(x.source, union(all.filter((y) => y.source === x.source)));
  const trackerFirst = union(all.filter((x) => x.tracker)) * 2 >= eps.length;

  all.sort(
    (a, b) =>
      b.match - a.match ||
      a.quality - b.quality ||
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

/** A copy made in a cinema (CAM, TS, TC) is taken only while the film has no other release at all. */
export function pickMovie(
  results: Release[],
  names: string[],
  year: string,
  p: Prefs,
  skipped: (link: string) => boolean = () => false,
): Offer | null {
  const all = results.filter(
    (r) => playable(r, p) && !skipped(r.link) && sameMovie(r.title, names, year) && !IN_3D.test(afterYear(r.title, year)),
  );
  const real = all.filter((r) => !cinemaCopy(afterYear(r.title, year)));
  const best = (real.length ? real : all)
    .filter((r) => goodQuality(r, p))
    .sort(
      (a, b) =>
        qualityRank(a, p) - qualityRank(b, p) || +onTracker(b, p) - +onTracker(a, p) || +hasCodec(b, p) - +hasCodec(a, p) || b.seeders - a.seeders,
    )[0];
  return best ? toOffer(best, true) : null;
}
