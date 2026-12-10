// Anime, the pure part: which AniList entries are the seasons of one show, and how to
// read release and file names (S01, TV-1, ТВ-2, 2nd Season, 第二季, OVA1, "S2 - 38", [29-38]).
// AniList has an entry per season; Lumo shows them on one page. TMDB details are used only
// for titles that AniList could not be asked about (and to move old data, see fixLabel).
// Tests with real titles: npm run test:anime

import { EXTRA_BASE, episodeOf, type Episode, type Extra } from './episodes';
import { parseContents, seasonLabel, type Contents, type SeasonLabel, type ShowInfo } from './seasons';
import { t } from './i18n';

/** Genre "animation" + made in Asia, by TMDB details. */
export function isAnime(d: any): boolean {
  return (d?.genres || []).some((g: any) => g.id === 16) && ['ja', 'zh', 'ko', 'cn'].includes(d.original_language);
}

/** Japanese, Chinese or Korean letters. */
export const hasCJK = (s: string) => /[぀-ヿ㐀-鿿가-힯]/.test(s);

/* ---------- AniList entries → seasons ---------- */

export interface Media {
  id: number;
  /** TV, TV_SHORT, MOVIE, OVA, ONA, SPECIAL, MUSIC */
  format: string;
  /** FINISHED, RELEASING, NOT_YET_RELEASED, CANCELLED, HIATUS */
  status: string;
  /** "2023-09-29"; '' = unknown */
  start: string;
  end: string;
  episodes: number;
  next: { episode: number; date: string } | null;
  romaji: string;
  english: string;
  native: string;
  synonyms: string[];
  relations: { type: string; id: number; format: string }[];
}

export interface AnimeSeason {
  n: number;
  /** 0 = unknown */
  eps: number;
  aired: number;
  start: string;
  airing: boolean;
  /** the number of episodes is not announced, `eps` is what has aired */
  open: boolean;
  names: string[];
  /** AniList entries of this season (several = parts / cours) */
  ids: number[];
}

export interface Anime {
  /** English first, then romaji: never in Japanese */
  names: string[];
  /** only seasons that have started; empty = AniList doesn't know, use TMDB's */
  seasons: AnimeSeason[];
  next: { s: number; e: number; date: string } | null;
  /** TMDB's [season, episodes], if it has more seasons: One Piece is 1 here and 23 there */
  tmdb?: [number, number][];
  /** other names that releases may have */
  also: string[];
  /** names of the series connected with it that have pages of their own */
  others?: string[];
  /** when the last episode came out; '' = unknown */
  last: string;
  /** still airing, or the next season is announced */
  more: boolean;
  /** the title itself is an OVA / ONA / special: then these words in releases are not extras */
  kind?: Extra;
}

const DAY = 86400000;
const days = (a: string, b: string) => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / DAY : Infinity);
/** For comparing whole names: no case, spaces or punctuation. */
const flat = (s: string) => s.toLowerCase().replace(/[^0-9a-zÀ-ɏЀ-ӿ぀-ヺ㐀-鿿가-힯]/g, '');

/**
 * The entry a TMDB title stands for. The first search hit can't be trusted (for Frieren it is
 * a mini anime): the name, the date and the kind have to agree.
 */
export function pickRoot(list: Media[], type: 'movie' | 'tv', names: string[], date: string): Media | null {
  const wanted = names.map(flat).filter(Boolean);
  let best: Media | null = null;
  let top = 4;
  for (const m of list) {
    if (m.format === 'MUSIC' || (type === 'movie') !== (m.format === 'MOVIE')) continue;
    const gap = days(m.start, date);
    let score = [m.native, m.english, m.romaji].some((n) => wanted.includes(flat(n || '')))
      ? 4
      : m.synonyms.some((n) => wanted.includes(flat(n)))
        ? 3
        : 0;
    if (!score && !(type === 'tv' && gap <= 3 && m.format === 'TV')) continue;
    score += gap <= 10 ? 4 : gap <= 60 ? 2 : m.start.slice(0, 4) === date.slice(0, 4) ? 1 : -2;
    if (m.format === 'TV') score += 1;
    if (score > top) {
      top = score;
      best = m;
    }
  }
  return best;
}

/**
 * The entry and everything that continues it (`back`: also what it continues);
 * `missing` = ids that have to be loaded first.
 */
export function sequels(root: Media, known: Map<number, Media>, back = false): { list: Media[]; missing: number[] } {
  const list = [root];
  const missing: number[] = [];
  for (let i = 0; i < list.length && list.length < 40; i++) {
    for (const r of list[i].relations) {
      if ((r.type !== 'SEQUEL' && !(back && r.type === 'PREQUEL')) || r.format === 'MUSIC') continue;
      const m = known.get(r.id);
      if (!m) missing.push(r.id);
      else if (!list.includes(m)) list.push(m);
    }
  }
  return { list, missing: Array.from(new Set(missing)) };
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

/** "… 2nd Season", "… Season 3 Part 2", "Overlord III" → the season and the part; 0 = not said. */
function numberIn(m: Media, root: Media | null): { season: number; part: number } {
  let season = 0;
  let part = 0;
  for (const name of [m.english, m.romaji]) {
    if (!name) continue;
    const p = /(?:part|cour)\s*(\d)(?!\d)|(\d)(?:st|nd|rd|th)\s+(?:part|cour)/i.exec(name);
    if (p) part = part || +(p[1] || p[2]);
    const bare = name.replace(/[:,\s-]*(?:(?:part|cour)\s*\d|\d(?:st|nd|rd|th)\s+(?:part|cour))\s*$/i, '');
    const x = /season\s*(\d{1,2})(?!\d)/i.exec(bare) || /(?:^|\D)(\d{1,2})(?:st|nd|rd|th)\s+season/i.exec(bare);
    if (x) season = season || +x[1];
    else if (root) {
      const tail = /\s(\d|[IVX]+)$/.exec(bare);
      const n = tail ? +tail[1] || ROMAN.indexOf(tail[1]) : 0;
      // "Kaiju No. 8" is not a season
      if (n > 1 && ![root.english, root.romaji].some((r) => r && r.endsWith(tail![0]))) season = season || n;
    }
  }
  return { season, part };
}

const uniq = <T>(list: T[]) => list.filter((x, i) => x && list.indexOf(x) === i);
const latin = (s: string) => !!s && !hasCJK(s) && /[a-z]/i.test(s);

/** Can be a season of a show that starts with `root`. */
const isSeason = (m: Media, root: Media) =>
  m.status !== 'CANCELLED' &&
  (m.format === 'TV' || m.format === 'TV_SHORT' || (m.format === 'ONA' && (root.format === 'ONA' || numberIn(m, root).season > 1)));

const byDate = (x: Media, y: Media) => ((x.start || '9999') < (y.start || '9999') ? -1 : 1);

/**
 * Is it one more season of the same show? Its name has a number, or begins with the show's
 * name. But after a long show such a name means a new one: «Naruto» (220) → «Naruto:
 * Shippuden», «Dragon Ball» → «Dragon Ball Z», «BLEACH» → «BLEACH: Thousand-Year Blood War».
 */
function continues(group: Media[], m: Media): boolean {
  const root = group[0];
  const said = numberIn(m, root);
  if (said.season > 1 || said.part > 1) return true;
  if (group.some((x) => x.episodes > LONG || (x.next?.episode || 0) > LONG)) return false;
  const base = [root.english, root.romaji].map(flat).filter((n) => n.length > 2);
  return [m.english, m.romaji].map(flat).some((n) => base.some((b) => n.startsWith(b)));
}
const LONG = 60;

/** First entry of the show `m` belongs to, without TMDB. `list` = sequels(m, …, true). */
export function rootOf(m: Media, list: Media[]): Media {
  if (!isSeason(m, m)) return m;
  const all = list.filter((x) => isSeason(x, m)).sort(byDate);
  let group: Media[] = [];
  for (const x of all) {
    if (group.length && continues(group, x)) group.push(x);
    else if (group.includes(m)) break;
    else group = [x];
  }
  return group.includes(m) ? group[0] : m;
}

/**
 * `list` = the root and its sequels. With TMDB details (`d`) sequels are taken only while
 * TMDB has episodes left for them or their name carries a season number; without them see
 * continues().
 */
export function buildAnime(root: Media, list: Media[], d: any = null): Anime {
  const names = uniq(
    [root.english, root.romaji]
      .filter(latin)
      .map((n) => n.replace(/[\s:-]+(?:season|part|cour) 1$/i, '')),
  );
  const a: Anime = {
    names,
    seasons: [],
    next: null,
    also: uniq(root.synonyms.filter((n) => n.length > 3 && !hasCJK(n))).slice(0, 10),
    last: '',
    more: false,
  };
  if (root.format === 'OVA') a.kind = 'OVA';
  else if (root.format === 'SPECIAL') a.kind = 'SP';
  else if (root.format === 'ONA') a.kind = 'ONA';
  if (root.format === 'MOVIE') return a;

  const tmdb = (d?.seasons || []).filter((s: any) => s.season_number > 0 && s.episode_count > 0);
  const total = tmdb.reduce((n: number, s: any) => n + s.episode_count, 0);
  const lastDate = d?.last_episode_to_air?.air_date || '';
  const rest = isSeason(root, root)
    ? list.filter((m) => m !== root && (m.start || '9999') > root.start && isSeason(m, root)).sort(byDate)
    : [];

  let covered = 0;
  const group: Media[] = [];
  for (const m of [root].concat(rest)) {
    const said = numberIn(m, m === root ? null : root);
    const prev = a.seasons[a.seasons.length - 1];
    const part2 = !!prev && said.part > 1;
    if (!d && group.length && !continues(group, m)) break;
    if (d && prev && said.season < 2 && !part2) {
      const late = !!lastDate && m.start > lastDate && days(m.start, lastDate) > 30;
      if (total - covered < 3 || late) break;
    }
    // TMDB splits the show too: then a new season begins where it begins there
    const same = tmdb.length > 1 && !tmdb.some((s: any) => days(s.air_date, m.start) <= 30);
    const n = said.season || (!prev ? 1 : part2 || same ? prev.n : prev.n + 1);
    if (prev && n < prev.n) continue;
    group.push(m);

    const airing = m.status === 'RELEASING' || m.status === 'HIATUS';
    const aired = m.status === 'FINISHED' ? m.episodes : m.next ? m.next.episode - 1 : airing ? m.episodes : 0;
    const before = prev && n === prev.n ? prev.eps : 0;
    if (m.next && !a.next) a.next = { s: n, e: before + m.next.episode, date: m.next.date };
    if (airing || m.status === 'NOT_YET_RELEASED') a.more = true;
    if (m.status === 'NOT_YET_RELEASED' || (!aired && m.next)) break; // not out yet
    a.last = m.status === 'FINISHED' ? m.end : m.next ? new Date(Date.parse(m.next.date) - 7 * DAY).toISOString().slice(0, 10) : '';
    const open = airing && !m.episodes;
    const eps = m.episodes || aired;
    covered += eps;
    const own = uniq([m.english, m.romaji].filter(latin));
    if (prev && n === prev.n) {
      prev.eps += eps;
      prev.aired += aired;
      prev.airing = airing;
      prev.open = open;
      prev.names = uniq(prev.names.concat(own));
      prev.ids.push(m.id);
    } else a.seasons.push({ n, eps, aired, start: m.start, airing, open, names: own, ids: [m.id] });
  }
  if (a.seasons.length && tmdb.length > a.seasons.length)
    a.tmdb = tmdb.map((s: any): [number, number] => [s.season_number, s.episode_count]);
  return a;
}

/** TMDB details with AniList's seasons, for everything that counts episodes. */
export function withAnime(d: any, a: Anime | null): any {
  if (!a || !a.seasons.length) return d;
  const last = a.seasons[a.seasons.length - 1];
  const date = a.last || d.last_episode_to_air?.air_date || '';
  return {
    ...d,
    seasons: a.seasons.map((s) => ({ season_number: s.n, episode_count: s.eps, air_date: s.start })),
    number_of_seasons: a.seasons.length,
    number_of_episodes: a.seasons.reduce((n, s) => n + s.eps, 0),
    last_episode_to_air: last.aired ? { season_number: last.n, episode_number: last.aired, air_date: date } : null,
    next_episode_to_air: a.next ? { season_number: a.next.s, episode_number: a.next.e, air_date: a.next.date } : null,
  };
}

export function animeShow(a: Anime): ShowInfo | null {
  if (!a.seasons.length) return null;
  const last = a.seasons[a.seasons.length - 1];
  return { seasons: new Map(a.seasons.map((s): [number, number] => [s.n, s.eps])), last: last.n, airing: last.airing ? last.n : 0 };
}

/**
 * Releases number episodes in three ways; the result is always "the season's own number":
 * "S2 - 38" (season + number through the whole show) and a plain "- 38" → S02E10. A season
 * that only TMDB has (Naruto S03E05) is counted from the start of the show → S01E109.
 */
export function placeEpisode(a: Anime, x: Episode): Episode {
  const at = a.seasons.findIndex((s) => s.n === x.s);
  const cur = a.seasons[at];
  const there = cur ? null : tmdbSeason(a, x.s);
  if (there) return placeEpisode(a, { s: a.seasons[0].n, e: x.e > there.eps ? x.e : there.before + x.e });
  if (!cur || !cur.eps || x.e <= cur.eps) return x;
  // a season without a known end: the cached number may be a little behind
  const cap = cur.eps + (cur.open ? 3 : 0);
  if (x.e <= cap) return x;
  const before = a.seasons.slice(0, at).reduce((n, s) => n + s.eps, 0);
  if (before) return x.e > before && x.e - before <= cap ? { s: x.s, e: x.e - before } : x;
  let e = x.e;
  for (const s of a.seasons.slice(at)) {
    if (e <= s.eps + (s.open ? 3 : 0)) return { s: s.n, e };
    e -= s.eps;
  }
  return x; // more than AniList knows about
}

/** A season AniList doesn't have, but TMDB does: how many episodes are before it and in it. */
function tmdbSeason(a: Anime, n: number): { before: number; eps: number } | null {
  if (!a.tmdb || a.seasons.some((s) => s.n === n)) return null;
  const at = a.tmdb.findIndex((s) => s[0] === n);
  return at < 0 ? null : { before: a.tmdb.slice(0, at).reduce((sum, s) => sum + s[1], 0), eps: a.tmdb[at][1] };
}

/** A label stored before the show was numbered by AniList: "S01E29" → "S02E01". */
export function fixLabel(a: Anime | null, label: string): string {
  const m = /^S(\d+)E(\d+)$/.exec(label);
  if (!a || !m || +m[1] < 1) return label;
  const x = placeEpisode(a, { s: +m[1], e: +m[2] });
  return `S${pad(x.s)}E${pad(x.e)}`;
}

/** A name for the query line: "Frieren: Beyond Journey’s End" → "Frieren Beyond Journey's End". */
export function queryOf(name: string): string {
  return name.replace(/[’`]/g, "'").replace(/[:!?,;]+|\.(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
}

/** "Frieren: Beyond Journey’s End" → "Frieren", "Re:ZERO -Starting Life…-" → "Re:ZERO". */
function shortName(name: string): string {
  return /^(.{4,}?)(?::\s|\s[-–—~])/.exec(name)?.[1].trim() || name;
}

/** Names cut to their beginning, unless another show is called just that («Naruto: Shippuden»). */
export function shortNames(a: Anime): string[] {
  const others = (a.others || []).map(flat);
  return uniq(a.names.map((n) => (others.includes(flat(shortName(n))) ? n : shortName(n))));
}

/**
 * What to search for, the second one only if the first finds too little. Trackers have long
 * names in many spellings, and jac.red seems to compare only a part of the title, often the
 * romaji name: "Frieren Beyond Journeys End" found 2 releases, "Frieren" 163. So a series is
 * searched by the beginning of its English name, then by romaji (if it says something new);
 * a film by its whole name and year, then by the beginning. `stem`: the name in the followed
 * release; if that is the romaji one, it goes first.
 */
export function animeQueries(a: Anime, stem = '', year = ''): string[] {
  const full = a.names.map(queryOf);
  const short = shortNames(a).map(queryOf);
  if (year) return uniq([full[0], short[0], full[1]]).slice(0, 2).map((n) => `${n} ${year}`);
  const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ').trim()} `;
  const [first, ...rest] = short;
  const list = [first, ...rest.filter((n) => !words(n).includes(words(first)))].slice(0, 2);
  const s = words(stem);
  return list[1] && s.startsWith(words(list[1])) && !s.startsWith(words(first)) ? list.reverse() : list;
}

/** Is it one of the show's names, however it is written? */
export function isNameOf(a: Anime, text: string): boolean {
  return [...a.names, ...shortNames(a)].some((n) => flat(n) === flat(text));
}

/**
 * What a source gets for a name offered by Lumo. Trackers look for every word as it is written,
 * and releases have both "Journey's" and "Journeys": Prowlarr gets the words before it if there
 * are at least two ("Frieren Beyond"). jac.red-like sources get the name without apostrophes.
 */
export function sourceQuery(query: string, type: string): string {
  if (type !== 'prowlarr') return query.replace(/'/g, '');
  const words = query.split(' ');
  const i = words.findIndex((w) => w.includes("'"));
  return i >= 2 ? words.slice(0, i).join(' ') : query;
}

/* ---------- names of releases and files ---------- */

const pad = (n: number) => (n < 10 ? '0' + n : String(n));
const HAN = '一二三四五六七八九十';
const sTag = (n: string | number) => ` S${pad(+n)} `;

/** Anime ways to write a season → "S02", which the common parsers know. */
export function plain(text: string): string {
  return text
    .replace(/[​-‍﻿]/g, '')
    .replace(/[–—~〜～]/g, '-')
    .replace(/_/g, ' ')
    .replace(/第([一二三四五六七八九十]|\d{1,2})[季期]/g, (_, n) => sTag(HAN.indexOf(n) >= 0 && !/\d/.test(n) ? HAN.indexOf(n) + 1 : n))
    // TV-1,2 · ТВ-1+2 · TV1-3
    .replace(/(^|[^a-zа-яё])(?:tv|тв)-?(\d)\s?[,+&-]\s?(\d)(?![\da-zа-яё])/gi, (_, b, x, y) => `${b} S${pad(+x)}-S${pad(+y)} `)
    // TV-2 · TV2 · ТВ 2 ("TV 1080p" and "TV 01-12" are something else)
    .replace(/(^|[^a-zа-яё])(?:tv|тв)(?:\s?-\s?0?|\s)?([1-9]\d?)(?![\da-zа-яё]|-\d|\s?(?:из|of)\s)/gi, (_, b, n) => b + sTag(n))
    .replace(/(^|[^\d])(\d{1,2})(?:st|nd|rd|th)[\s.]+season(?!s)/gi, (_, b, n) => b + sTag(n))
    .replace(/(^|[^a-z0-9])(s\d{1,2})v\d(?![a-z0-9])/gi, '$1$2');
}

const KINDS: [Extra, RegExp][] = [
  ['OVA', /(?:^|[^a-zа-яё])(?:ova|oad|ова)s?[\s.]?[-#]?\s?(\d{1,2})?(?![\da-zа-яё])/i],
  ['ONA', /(?:^|[^a-zа-яё])(?:ona|она|mini[\s.-]?anime)s?[\s.]?[-#]?\s?(\d{1,2})?(?![\da-zа-яё])/i],
  ['SP', /(?:^|[^a-zа-яё])(?:specials?|спешл[а-яіы]*|спэшл[а-яы]*|спецвипуск[а-яи]*|спецвыпуск[а-яы]*|sp(?=\s?-?\d|[\])]))[\s.]?[-#]?\s?(\d{1,2})?(?![\da-zа-яё])/i],
];
const FILM = /(?:^|[^a-zа-яё])(?:movies?|films?|фильмы?|фільми?|gekijou ?ban)(?![a-zа-яё])|劇場版|剧场版/i;

/** OVA, ONA and specials named in a text. */
function extrasIn(t: string): Extra[] {
  return KINDS.filter(([, re]) => re.test(t)).map(([k]) => k);
}

/** Words for the episodes themselves: then the extras are only an addition to them. */
const MAIN = /(?:^|[^a-z0-9])s(?!00)\d{1,2}(?![\da-z])|(?:^|[^a-z0-9])s(?!00)\d{1,2}e\d|season|сезон|(?:^|[^a-zа-яё])(?:tv|тв)\s?[\])+,]|\+/i;
const onlyExtras = (t: string) => extrasIn(t).length > 0 && !MAIN.test(t);

const NOT_EPISODE = [264, 265, 480, 540, 576, 720, 1080, 2160];
const isNumber = (n: number) => n > 0 && n < 1900 && !NOT_EPISODE.includes(n);
const OF = '(?:из|із|з|of)';

/** "[01-28]", "[28 из 28]", "01-38 ", " - 08v2 ", "[38]", "第38話" */
function numbersIn(t: string): { from: number; to: number; total?: number } | null {
  let m = new RegExp(`[\\[(]\\s?(?:(\\d{1,4})\\s?-\\s?)?(\\d{1,4})(?:\\+\\d{1,3})*\\s?${OF}\\s?(\\d{1,4})`, 'i').exec(t);
  if (m && isNumber(+m[2])) return { from: m[1] ? +m[1] : 1, to: +m[2], total: +m[3] };
  // spaces around the dash only inside brackets: "Kaiju No. 8 - 12" is one episode
  for (const re of [
    /[\[(【第](\d{1,4})(?:v\d)?\s?-\s?(\d{1,4})(?:v\d)?\s?(?:end|fin)?[\])】話话集]/gi,
    /(?:^|\s)(\d{1,4})-(\d{1,4})(?=$|[\s\])])(?!\s?(?:сезон|season))/gi,
  ])
    while ((m = re.exec(t)))
      if (+m[2] > +m[1] && isNumber(+m[2]) && !/(?:seasons?|сезон[а-яи]*)\s*$/i.test(t.slice(0, m.index))) return { from: +m[1], to: +m[2] };
  for (const re of [/\s-\s(\d{1,4})(?:v\d)?(?=$|[\s.\[(])/g, /[\[【](\d{2,4})(?:v\d)?\s?(?:end|fin)?[\]】]/gi, /第(\d{1,4})[話话集]/g])
    while ((m = re.exec(t))) if (isNumber(+m[1])) return { from: +m[1], to: +m[1] };
  return null;
}

export interface AnimeContents {
  /** null = no episodes of the show itself, or it is unknown which ones */
  main: Contents | null;
  extras: Extra[];
  film: boolean;
}

/** What a torrent contains, from its title. null = unknown. */
export function parseAnime(title: string, a: Anime): AnimeContents | null {
  const t = plain(title);
  const extras = extrasIn(t);
  const film = FILM.test(t);
  if (a.kind && extras.includes(a.kind)) {
    // the title itself is an OVA: "OVA 2" is its second episode; with a TV season it is a pack
    if (MAIN.test(t)) return { main: null, extras, film };
    return { main: mainIn(withoutKind(t, a.kind), a) || { from: 1, to: 1 }, extras: [], film: false };
  }
  if (onlyExtras(t)) return { main: null, extras, film };
  const main = mainIn(t, a);
  return main || extras.length || film ? { main, extras, film } : null;
}

/** "Show OVA2 [1080p]" → "Show - 2 [1080p]" */
function withoutKind(t: string, kind: Extra): string {
  return t.replace(KINDS.find(([k]) => k === kind)![1], (_, n) => (n ? ` - ${n} ` : ' ')).replace(/\s{2,}/g, ' ');
}

/**
 * The same for choosing a release automatically, once its name is known to match: if the show
 * has only one season, a title without any numbers is that season.
 */
export function mainContents(title: string, a: Anime): Contents | null {
  const c = parseAnime(title, a);
  if (c) return c.main && !(c.film && !c.main.eps) ? c.main : null;
  return a.seasons.length === 1 ? { from: a.seasons[0].n, to: a.seasons[0].n } : null;
}

function mainIn(t: string, a: Anime): Contents | null {
  // "S2 - 08" would be seasons 2–8 in a usual series
  const core = /seasons\s*\d+\s*-/i.test(t) ? t : t.replace(/\s-\s\d{1,4}(?:v\d)?(?=$|[\s.\[(])/g, ' ');
  const c = parseContents(core);
  if (c?.all) return c;
  const nums = c?.eps || numbersIn(t);
  if (!c) {
    const arc = arcIn(t, a);
    const first = a.seasons[0]?.n || 1;
    if (!nums) return arc ? { from: arc, to: arc } : null;
    return FILM.test(t) ? null : place(a, arc || first, nums);
  }
  // a whole TMDB season is a part of an AniList one; packs of several are left as they are
  const there = c.from === c.to ? tmdbSeason(a, c.from) : null;
  if (there && !nums) return place(a, c.from, { from: 1, to: there.eps });
  if (!nums || c.growing) return c;
  if (c.to > c.from) return { ...c, eps: nums };
  return { ...place(a, c.from, nums), ...(c.whole ? { whole: true } : {}) };
}

function place(a: Anime, s: number, nums: { from: number; to: number; total?: number }): Contents {
  const x = placeEpisode(a, { s, e: Math.max(1, nums.from) });
  const y = placeEpisode(a, { s, e: nums.to });
  if (x.s === y.s && y.e >= x.e) {
    const moved = x.s !== s || x.e !== Math.max(1, nums.from);
    return { from: x.s, to: x.s, eps: { from: x.e, to: y.e, ...(nums.total && !moved ? { total: nums.total } : {}) } };
  }
  if (y.s < x.s) return { from: s, to: s, eps: nums };
  const whole = x.e <= 1 && y.e >= (a.seasons.find((i) => i.n === y.s)?.eps || 0);
  return { from: x.s, to: y.s, ...(whole ? {} : { growing: true }) };
}

/** A season called by its own name ("Entertainment District Arc"); 0 = none. */
function arcIn(t: string, a: Anime): number {
  const text = flat(t);
  const show = a.names.map(flat);
  let best = 0;
  let length = 7;
  for (const s of a.seasons.slice(1))
    for (const name of s.names.map(flat))
      if (name.length > length && !show.some((n) => n.includes(name)) && text.includes(name)) {
        best = s.n;
        length = name.length;
      }
  return best;
}

/** "S02", "S01 + OVA", "OVA" */
export function animeLabel(c: AnimeContents, show: ShowInfo): SeasonLabel {
  const more = c.extras.map((x): string => (x === 'SP' ? t('спешли') : x)).concat(c.film ? [t('фільм')] : []);
  if (!c.main) return { text: more.join(' + '), kind: 'season' };
  const main = seasonLabel(c.main, show);
  return { text: [main.text].concat(more).join(' + '), kind: main.kind };
}

/** Does it surely or probably have this episode? */
export function hasEpisode(c: AnimeContents, x: Episode): boolean {
  const m = c.main;
  if (!m) return false;
  if (m.all) return true;
  if (x.s < m.from || x.s > m.to) return false;
  return m.from !== m.to || !m.eps || (m.eps.from <= x.e && x.e <= m.eps.to);
}

/** The episode in a file. Extras get numbers of their own in season 0 (see epName). */
export function animeEpisode(path: string, torrentTitle: string, a: Anime): Episode | null {
  const clean = (x: string) => (a.kind ? withoutKind(plain(x), a.kind) : plain(x));
  const parts = path.split('/').map(clean);
  const file = parts.pop() || '';
  const name = file.replace(/\.[a-z0-9]{2,4}$/i, '');
  const title = clean(torrentTitle);

  const explicit = /s(\d{1,2})[ ._-]?e(\d{1,4})(?!\d)/i.exec(name);
  if (explicit) return placeEpisode(a, { s: +explicit[1], e: +explicit[2] });

  // the nearest place that says it: the file, its folders, the torrent
  const where = [name].concat(parts.slice().reverse(), title).find((x) => extrasIn(x).length || MAIN.test(x));
  if (where && (where === name ? extrasIn(name).length > 0 : onlyExtras(where))) {
    const kind = extrasIn(where)[0];
    const said = KINDS.find(([k]) => k === kind)![1].exec(name);
    const e = +(said?.[1] || 0) || numbersIn(name)?.from || episodeOf(file, { series: true })?.e || 1;
    return e < 100 ? { s: 0, e: EXTRA_BASE[kind] + e } : null;
  }
  if (FILM.test(name)) return null;

  const own = /(?:^|[^a-z0-9])s(\d{1,2})(?![\da-z])/i.exec(name) || /season[ .-]?(\d{1,2})(?!\d)/i.exec(name);
  const season = own ? `S${pad(+own[1])}` : '';
  let x = season ? episodeOf(file, { series: true, torrentTitle: season }) : episodeOf(parts.concat(file).join('/'), { series: true, torrentTitle: title });
  if (!x) {
    // "[Group] Show [38][1080p]" · "Show 05 [1080p]"
    const loose = /[\s.](\d{2,3})(?:v\d)?\s*(?=[\[(]|$)/.exec(name);
    const inName = !!loose && a.names.some((n) => new RegExp(`(^|\\D)${+loose[1]}(\\D|$)`).test(n));
    const n = numbersIn(name)?.from || (loose && !inName && isNumber(+loose[1]) ? +loose[1] : 0);
    if (!n) return null;
    // the season is found the same way as for any other file
    const dir = parts.length && !season ? parts.join('/') + '/' : '';
    x = episodeOf(`${dir}E${n}.mkv`, { series: true, torrentTitle: season || title });
  }
  return x && placeEpisode(a, x);
}
