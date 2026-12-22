// Following new episodes, the pure part: who made a release, is it the same show, does it
// contain the episode, which one to offer. No app imports except the title parser.
// A followed show is tied to "tracker + author"; the language is not analysed at all —
// the author decides it. Tests: npm run test:follows

import { parseContents, type Contents } from './seasons';
import { animeQueries, mainContents, plain, sourceQuery, withAnime, type Anime } from './anime';
import { t } from './i18n';

export interface Ep {
  s: number;
  e: number;
}

/** What has to be known about a search result (TorrentResult has all of it). */
export interface Release {
  title: string;
  link: string;
  trackers: string[];
  quality: string;
  seeders: number;
  size: number;
  date: number;
  source: string; // which search source returned it
  page: string; // its page on the tracker
  indexerId?: number; // Prowlarr only: lets us ask just this tracker
}

/** Only the fields worth keeping in localStorage. */
export function trimRelease(r: Release): Release {
  const { title, link, trackers, quality, seeders, size, date, source, page, indexerId } = r;
  return { title, link, trackers, quality, seeders, size, date, source, page, ...(indexerId ? { indexerId } : {}) };
}

/** Whose releases are followed. */
export interface Binding {
  trackers: string[];
  /** every author of the release the user played… */
  allAuthors: string[];
  /** …and the ones that count (a subset the user can narrow down) */
  authors: string[];
  /** any author on these trackers */
  any: boolean;
  quality: string;
  source: string;
  indexerId?: number;
  page: string;
  /** show name as this release spells it (Hungarian titles etc.) */
  stem: string;
}

/** Aired state from TMDB. */
export interface ShowState {
  names: string[]; // names the show may have in titles; the first one is used for searching
  counts: Record<number, number>; // season → number of episodes
  aired: (Ep & { date: string }) | null;
  next: (Ep & { date: string }) | null;
  ended: boolean;
  /** anime: its releases are named and numbered in their own way */
  anime?: Anime;
}

const pad = (n: number) => (n < 10 ? '0' + n : String(n));
export const epLabel = (x: Ep) => `S${pad(x.s)}E${pad(x.e)}`;
export function parseEp(label: string): Ep | null {
  const m = /^S(\d+)E(\d+)$/i.exec(label || '');
  return m ? { s: +m[1], e: +m[2] } : null;
}
export const epCompare = (a: Ep, b: Ep) => a.s - b.s || a.e - b.e;

/** The episode after `pos`; rolls over to the next season by TMDB's episode counts. */
export function nextAfter(pos: Ep, show: ShowState): Ep {
  const count = show.counts[pos.s] || 0;
  const moreAired = !!show.aired && show.aired.s === pos.s && show.aired.e > pos.e;
  if (count && pos.e >= count && !moreAired) return { s: pos.s + 1, e: 1 };
  return { s: pos.s, e: pos.e + 1 };
}

export function hasAired(x: Ep, show: ShowState): boolean {
  return !!show.aired && epCompare(x, show.aired) <= 0;
}

/** Days before the date TMDB gives when a release may already be there. */
export const EARLY_DAYS = 3;

/**
 * The next episode, whose date is at most EARLY_DAYS away: TMDB gives the TV channel's date, while
 * the streaming service often has it earlier (Dexter: Resurrection, 4.12 instead of 6.12).
 */
export function comingSoon(x: Ep, show: ShowState, today: string): boolean {
  const n = show.next;
  if (!n || !n.date || epCompare(x, n) !== 0 || hasAired(x, show)) return false;
  const days = (Date.parse(n.date) - Date.parse(today)) / 86400000;
  return days > 0 && days <= EARLY_DAYS;
}

/** How many aired episodes come after `pos`. */
export function airedAfter(pos: Ep, show: ShowState): number {
  let n = 0;
  for (let x = nextAfter(pos, show); hasAired(x, show) && n < 500; x = nextAfter(x, show)) n++;
  return n;
}

/** TMDB details → aired state. An episode whose date has come counts as aired even if TMDB lags. */
export function showState(d: any, names: string[], today: string): ShowState {
  const ep = (x: any) =>
    x && x.season_number > 0 && x.episode_number > 0
      ? { s: x.season_number, e: x.episode_number, date: x.air_date || '' }
      : null;
  const counts: Record<number, number> = {};
  for (const x of (d && d.seasons) || [])
    if (x.season_number > 0 && x.episode_count > 0) counts[x.season_number] = x.episode_count;
  const st: ShowState = {
    names,
    counts,
    aired: ep(d.last_episode_to_air),
    next: ep(d.next_episode_to_air),
    ended: d.status === 'Ended' || d.status === 'Canceled',
  };
  return rollAired(st, today);
}

/** The same for anime. A season whose length is not announced has no count: it is not over. */
export function animeState(a: Anime, names: string[], today: string): ShowState {
  const st = showState(withAnime({ status: a.more ? 'Returning Series' : 'Ended' }, a), names, today);
  for (const s of a.seasons) if (s.open) delete st.counts[s.n];
  return { ...st, anime: a };
}

/** The "next" episode's day has come → it is the last aired one now. */
export function rollAired(show: ShowState, today: string): ShowState {
  const n = show.next;
  if (!n || !n.date || n.date > today) return show;
  return { ...show, aired: !show.aired || epCompare(n, show.aired) > 0 ? n : show.aired, next: null };
}

/** Where the user is: the starting point or the furthest watched episode after it. */
export function positionOf(base: Ep, watched: string[]): Ep {
  let pos = base;
  for (const label of watched) {
    const x = parseEp(label);
    if (x && epCompare(x, pos) > 0) pos = x;
  }
  return pos;
}

/** Name to search by: as the followed release spells it, else the first one in Latin letters. */
function nameFor(show: Pick<ShowState, 'names'>, stem: string): string {
  const latin = show.names.filter((n) => /[a-z]/i.test(n) && !/[^\u0000-\u024f\u2010-\u2026]/.test(n));
  return latin.find((n) => norm(n) === stem) || latin[0] || show.names[0] || '';
}

/**
 * What a source is asked for. Prowlarr understands "Name S04" and "Name S04E05"; jac.red-like
 * sources write "4 сезон", so they get just the name. Anime is always searched by the name:
 * trackers write S02, TV-2, 2nd Season or only "- 38". `n` = 1: its other name ('' if none).
 */
export function searchText(show: ShowState, stem: string, type: string, what: string, n = 0): string {
  if (show.anime) return sourceQuery(animeQueries(show.anime, stem)[n] || '', type);
  if (n) return '';
  const name = queryName(show, stem);
  return type === 'prowlarr' ? `${name} ${what}` : name;
}

export function queryName(show: Pick<ShowState, 'names'>, stem: string): string {
  const name = nameFor(show, stem);
  return name.replace(/['’`]/g, '').replace(/[:!?,;]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/* ---------- authors ---------- */

// Dubbing studios as release titles spell them. Only known names count:
// "author unknown" is better than a technical tag taken for a name.
const STUDIOS: [string, RegExp][] = [
  ['LostFilm', /lost ?film/],
  ['HDRezka', /hd ?rezka/],
  ['TVShows', /tv ?shows/],
  ['NewComers', /new ?comers/],
  ['NewStudio', /new ?studio/],
  ['Red Head Sound', /red ?head ?sound|(?:^|[^a-z])rhs(?![a-z])/],
  ['AlexFilm', /alex ?film/],
  ['Кубик в Кубе', /кубик в куб/],
  ['BaibaKo', /baibako/],
  ['Jaskier', /jaskier/],
  ['ColdFilm', /cold ?film/],
  ['IdeaFilm', /idea ?film/],
  ['LakeFilms', /lake ?films/],
  ['Невафильм', /невафильм/],
  ['Пифагор', /пифагор/],
  ['Amedia', /amedia/],
  ['Ultradox', /ultradox/],
  ['RuDub', /rudub/],
  ['LE-Production', /le-?production/],
  ['NovaMedia', /nova ?media/],
  ['1WinStudio', /1 ?win ?studio/],
  ['OMSKBIRD', /omskbird/],
  ['FocusStudio', /focus ?studio/],
  ['HamsterStudio', /hamster ?studio/],
  ['SDI Media', /sdi ?media|iyuno/],
  ['ViruseProject', /viruse ?project/],
  ['Selena', /selena/],
  ['Кравец', /кравец/],
  // anime
  ['AniLibria', /anilibria|анилибрия/],
  ['AniDUB', /ani ?dub/],
  ['SHIZA Project', /shiza/],
  ['Studio Band', /studio ?band|студийная банда/],
  ['AnimeVost', /anime ?vost/],
  ['AniStar', /anistar/],
  ['JAM Club', /jam ?club/],
  ['Dream Cast', /dream ?cast/],
  ['FanVoxUA', /fanvox ?ua/],
  ['Amanogawa', /amanogawa/],
  ['Gwean & Maslinka', /gwean/],
];

/** Trackers that belong to one studio: the tracker itself is the author. */
const STUDIO_TRACKERS: Record<string, string> = {
  lostfilm: 'LostFilm',
  baibako: 'BaibaKo',
  ultradox: 'Ultradox',
  rudub: 'RuDub',
  leproduction: 'LE-Production',
  viruseproject: 'ViruseProject',
  coldfilm: 'ColdFilm',
  anilibria: 'AniLibria',
};

/** "[SubsPlease] Show - 05 (1080p)": the usual way to sign anime releases. */
function leadingGroup(t: string): string {
  const m = /^(?:\[([^\]]{2,40})\]|【([^】]{2,40})】)/.exec(t);
  const name = m ? (m[1] || m[2]).replace(/[\u200b-\u200d\ufeff]/g, '').trim() : '';
  const tech = /^(?:\d+[pi]?|4k|uhd|tv|тв|bd|dvd|web|ova|ona|anime|аниме|аніме|rus|ukr|jap|eng|hun|s\d+.*)$|\d{3,4}p|rip|web-?dl|blu-?ray/i;
  return name.length < 2 || tech.test(name) || NOT_GROUP.test(name) ? '' : name;
}

/** "-DL" of WEB-DL and the like at the end of a title is not a group. */
const NOT_GROUP = /^(dl|dlrip|rip|hd|ma|ray|avc|hevc|x26[45]|h26[45]|\d+p?|eng|hun|ukr|rus)$/i;

/** "….HUN.ENG-PTHD" → ["PTHD"]; "… | LostFilm, HDRezka" → both; unknown → []. */
export function authorsOf(title: string, trackers: string[]): string[] {
  const t = title.trim();
  const group = leadingGroup(t);
  if (group) return [group];
  if (!/\s/.test(t)) {
    const m = /-([a-z0-9]{2,20})$/i.exec(t.replace(/\.(mkv|mp4|avi|torrent)$/i, ''));
    if (m && !NOT_GROUP.test(m[1])) return [m[1]];
  }
  const low = t.toLowerCase();
  const out = STUDIOS.filter(([, re]) => re.test(low)).map(([name]) => name);
  for (const tr of trackers) {
    const own = STUDIO_TRACKERS[tr.toLowerCase().replace(/[^a-z0-9]/g, '')];
    if (own && !out.includes(own)) out.push(own);
  }
  return out;
}

const common = (a: string[], b: string[]) => {
  const low = b.map((x) => x.toLowerCase());
  return a.some((x) => low.includes(x.toLowerCase()));
};

/** A link to one release's page; links to a site's front page identify nothing. */
export function samePage(a: string, b: string): boolean {
  return !!a && a === b && /\d/.test(a.replace(/^https?:\/\/[^/]+/i, ''));
}

/** Follow whoever made this release. Toloka has no authors in titles: any author there. */
export function bindingOf(r: Release): Binding {
  const authors = authorsOf(r.title, r.trackers);
  const toloka = !authors.length && r.trackers.includes('Toloka');
  return {
    trackers: toloka ? ['Toloka'] : r.trackers.slice(),
    allAuthors: authors,
    authors: authors.slice(),
    any: toloka,
    quality: r.quality,
    source: r.source,
    ...(r.indexerId ? { indexerId: r.indexerId } : {}),
    page: r.page,
    stem: stemOf(r.title),
  };
}

/** Is it a release of the author we already follow? */
export function fits(b: Binding, r: Pick<Release, 'title' | 'trackers' | 'page'>): boolean {
  if (!common(b.trackers, r.trackers)) return false;
  return b.any || samePage(b.page, r.page) || common(b.authors, authorsOf(r.title, r.trackers));
}

/** "PTHD · nCore · 1080p" */
export function bindingLabel(b: Binding): string {
  const who = b.any ? t('будь-який автор') : b.authors.join(', ') || t('автор невідомий');
  const where = b.trackers.slice(0, 2).join(', ') + (b.trackers.length > 2 ? ` +${b.trackers.length - 2}` : '');
  // a studio's own tracker: "LostFilm", not "LostFilm · LostFilm"
  return [who, where === who ? '' : where, b.quality].filter(Boolean).join(' · ');
}

/* ---------- same show ---------- */

/** Lower case, no accents or punctuation: "The.Matrix" → "the matrix". */
export function plainName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&amp;|&/g, ' and ')
    .replace(/['’`ʼ]/g, '')
    .replace(/[^a-z0-9а-яієґ]+/g, ' ')
    .trim();
}

function norm(s: string): string {
  return plainName(s)
    .replace(/ (?:19|20)\d\d$/, '')
    .replace(/ (?:us|uk)$/, '');
}

// where the show's name ends: S04, S04E05, 04x05, Season 4, Сезон 4, 4 сезон, COMPLETE
const NAME_END =
  /(?:^|[\s._,:-])(?:s\d{1,2}(?:e\d|[\s._-]|$)|\d{1,2}[xх]\d\d|seasons?[\s._]|complete|[cс]езон|\d{1,2}(?:-\d{1,2})?\s*(?:-?[а-яії]{1,2}\s+)?[cс]езон|\d{1,2}\.?\s?évad)/i;

function segments(title: string): string[] {
  return title
    .split(/[/|()[\]]/)
    .map((part) => {
      const m = NAME_END.exec(part);
      return norm(m ? part.slice(0, m.index) : part);
    })
    .filter(Boolean);
}

/** The name at the start of a title ("The.Gilded.Age.S04E05…" → "the gilded age"). */
export function stemOf(title: string): string {
  if (leadingGroup(title.trim())) return animeSegments(title)[1]?.[0] || '';
  return NAME_END.test(title) ? segments(title)[0] || '' : '';
}

/** The whole name must match, so "Breaking Bad" ≠ "MythBusters.S12.Breaking.Bad.Special". */
export function sameShow(title: string, names: string[]): boolean {
  const want = names.map(norm).filter(Boolean);
  return segments(title).some((s) => want.includes(s));
}

const ANIME_END =
  /\s-\s*\d|(?:^|\s)\d{1,4}-\d{1,4}(?=\s|$)|(?:^|[\s._-])(?:s\d{1,2}(?:e\d+)?|seasons?|сезон[а-яи]*|final season|tv|тв|ova|ona|bd|bd-?rip|bd-?remux|blu-?ray|web|web-?rip|web-?dl|dvd|dvd-?rip|remux|\d{3,4}[pi]|\d{3,4}x\d{3,4}|hevc|avc|[xh][ .]?26[45]|batch|complete)(?![a-zа-я0-9])/i;

/** Parts of an anime title that may be its name: as they are and cut where the name ends. */
function animeSegments(title: string): string[][] {
  return plain(title)
    .split(/[/|()[\]【】★]/)
    .map((part) => {
      const m = ANIME_END.exec(part);
      return [m ? norm(part.slice(0, m.index)) : '', norm(part)].filter(Boolean);
    })
    .filter((x) => x.length);
}

/** Is this release of that show? `stem` = the name as the followed release spells it. */
export function isShow(title: string, show: Pick<ShowState, 'names' | 'anime'>, stem = ''): boolean {
  const names = show.names.concat(stem || []);
  if (!show.anime) return sameShow(title, names);
  const want = names.map(norm).filter(Boolean);
  // "Frieren.Beyond.Journeys.End.Sousou.no.Frieren.S02": two names in a row
  const two = (s: string) => want.some((a) => s.startsWith(a + ' ') && want.includes(s.slice(a.length + 1)));
  return animeSegments(title).some((list) => list.some((s) => want.includes(s) || two(s)));
}

/** Has the search found enough of this show? If not, its other name is worth asking for. */
export function foundEnough(list: Pick<Release, 'title'>[], show: Pick<ShowState, 'names' | 'anime'>, stem = ''): boolean {
  return list.filter((r) => isShow(r.title, show, stem)).length >= 3;
}

/** What the release has inside, by its title. */
export function contentsOf(title: string, show: ShowState): Contents | null {
  return show.anime ? mainContents(title, show.anime) : parseContents(title);
}

/* ---------- the episode inside a release ---------- */

/** By title only: 'yes', 'no' or 'maybe' (no episode numbers while the season is airing). */
export function covers(r: Pick<Release, 'title' | 'date'>, x: Ep, show: ShowState): 'yes' | 'no' | 'maybe' {
  const c = contentsOf(r.title, show);
  if (!c) return 'no';
  if (c.all) return 'maybe';
  if (x.s < c.from || x.s > c.to) return 'no';
  if (c.to > c.from) return 'maybe'; // episodes of several seasons are numbered through
  if (c.growing) {
    // "[+15 серия]": the 15th was just added; about the others we can't be sure
    const added = /\+\s?(\d{1,3})\s*сер/i.exec(r.title);
    return added && +added[1] === x.e ? 'yes' : 'maybe';
  }
  if (c.eps) return c.eps.from <= x.e && x.e <= c.eps.to ? 'yes' : 'no';
  // just "S04": the whole season — if it was over when the release came out
  if (!show.aired || show.aired.s < x.s) return 'maybe';
  if (show.aired.s > x.s) return 'yes';
  const over = show.aired.e >= (show.counts[x.s] || Infinity);
  const after = !!r.date && r.date >= Date.parse(show.aired.date);
  return over && after ? 'yes' : 'maybe';
}

export interface Offer extends Release {
  authors: string[];
  /** false: the episode may be inside, only the file list will tell */
  sure: boolean;
}

/**
 * ready — followed author, the episode is there, somebody is seeding: one-button play.
 * alt   — on the same tracker: the episode for certain but by another author, or a release
 *         of the followed author that may have it. Others' "maybe" is noise (old packs).
 */
export function pick(
  results: Release[],
  b: Binding,
  x: Ep,
  show: ShowState,
): { ready: Offer | null; alt: Offer | null } {
  let ready: Offer | null = null;
  let alt: Offer | null = null;
  let readyScore = -1;
  let altScore = -1;
  for (const r of results) {
    if (r.seeders < 1 || !common(b.trackers, r.trackers) || !isShow(r.title, show, b.stem)) continue;
    const has = covers(r, x, show);
    if (has === 'no') continue;
    const mine = fits(b, r);
    const offer: Offer = { ...r, authors: authorsOf(r.title, r.trackers), sure: has === 'yes' };
    const score = (r.quality && r.quality === b.quality ? 1e6 : 0) + Math.min(r.seeders, 9e5);
    if (mine && offer.sure) {
      if (score > readyScore) [ready, readyScore] = [offer, score];
    } else if (mine || offer.sure) {
      // a certain episode by someone else first, then own "maybe" releases
      const s = score + (offer.sure ? 2e6 : 0);
      if (s > altScore) [alt, altScore] = [offer, s];
    }
  }
  return { ready, alt: ready ? null : alt };
}

/* ---------- watched to the end? ---------- */

/** What an Android player returned when it was closed (null = Mac / browser: no answer). */
export interface PlayResult {
  code: number;
  player?: string;
  position?: number; // ms
  duration?: number; // ms
  episodeIndex?: number;
  episodeName?: string; // stable across background updates to the Android menu
  started?: boolean; // embedded Android player
  endBy?: string; // MX Player: "user" / "playback_completion"
  errorName?: string; // embedded Android player, for the log
  journal?: string; // embedded Android player: start, seeks and stalls
}

const CANCELED = 0; // Android's RESULT_CANCELED
const VIMU_ERROR = 4;
/** A player that says nothing: watched only after this long (like a lost answer, playback.ts). */
const SILENT_WATCH = 20 * 60000;

/**
 * The system's "open with" window was shown: Android names a stub (XGIMI) or nobody instead of
 * the real player. A player chosen in the settings is named as it is.
 */
const chooser = (player = '') => !player || player === 'android' || /frameworkpackagestubs|resolver/i.test(player);

/**
 * Nothing was played: the "open with" window was closed, or the player failed. A player chosen
 * in the settings did open, even if it answers nothing: MX Player on the XGIMI returns code 0
 * without a position however long it was watched (2026-12-03), so the title goes to the history.
 */
export function notStarted(r: PlayResult | null, elapsedMs: number): boolean {
  if (r?.player === 'lumo') return r.started !== true;
  if (!r || r.duration) return false;
  return r.code === VIMU_ERROR || (r.code === CANCELED && elapsedMs < 20000 && chooser(r.player));
}

const VIMU = 'net.gtvbox.videoplayer';

/**
 * Use the selected threshold when the player reports a position. A player that answers nothing can't be judged: watched if it was
 * open for 20 minutes (the tick can be set or removed by hand). No answer at all (Mac): watched.
 */
export function playedEnough(r: PlayResult | null, elapsedMs: number, percent = 85): boolean {
  if (!r) return true;
  if (notStarted(r, elapsedMs)) return false;
  if (r.player === 'lumo' && r.endBy === 'error') return false;
  if (r.endBy === 'playback_completion') return true;
  if (r.player === VIMU) {
    if (r.code === 1) return true; // played to the end
    if (r.code === 4 || !r.duration) return false; // error / closed before anything played
  }
  if (!r.duration || r.duration <= 0) return r.player !== 'lumo' && elapsedMs >= SILENT_WATCH;
  const pos = r.position || 0;
  // position 0: either closed at once or finished (some players reset it) — time decides
  if (pos <= 0) return r.player !== 'lumo' && elapsedMs >= r.duration * 0.6;
  const threshold = percent >= 50 && percent <= 100 ? percent : 85;
  return pos * 100 >= r.duration * threshold;
}
