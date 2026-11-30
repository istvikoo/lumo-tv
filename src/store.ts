import { DEFAULTS } from './defaults';
import type { Release } from './releases';

export type ParserType = 'jackett' | 'prowlarr';

export interface Settings {
  tmdbKey: string;
  tmdbApi: string;
  tmdbImg: string;
  lang: string;
  parserType: ParserType;
  parserUrl: string;
  parserKey: string;
  tsUrl: string;
  tsUser: string;
  tsPass: string;
  /** 'remote' = tsUrl above; 'local' = TorrServer built into Lumo (macOS for now) */
  tsMode: string;
  /** cache of the built-in TorrServer, MB */
  tsCacheMB: string;
  playerPkg: string;
  /** macOS player id: '' (auto) | iina | vlc | infuse | mpv */
  desktopPlayer: string;
  /** Control mode on Android: auto | remote (D-pad) | touch */
  inputMode: string;
  /** Second torrent source (Jackett API, e.g. jac.red): '1' on / '0' off */
  src2On: string;
  src2Url: string;
  src2Key: string;
  /** Best available quality on film posters: '1' / '0' */
  posterQuality: string;
  /** Find a release by itself when a title is opened: '1' / '0' */
  autoPick: string;
  /** required: 4K | 1080p | 720p | any */
  pickQuality: string;
  /** preferred tracker, e.g. nCore; 'any' or '' = all the same */
  pickTracker: string;
  /** preferred codec: hevc | avc | any */
  pickCodec: string;
  /** URL of a JSON file with settings that override the built-in defaults */
  configUrl: string;
}

export interface Card {
  id: number;
  type: 'movie' | 'tv';
  title: string;
  original: string;
  year: string;
  poster: string | null;
  vote: number;
  /** shown under the title instead of the year (e.g. "S01E05 · 5/8"), not persisted */
  note?: string;
}

export function read<T>(key: string, def: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : def;
  } catch {
    return def;
  }
}

export function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full / unavailable */
  }
}

let cache: Settings | null = null;

export type Source = 'user' | 'remote' | 'default';

function layers() {
  return {
    remote: read<Partial<Settings>>('remote-settings', {}),
    user: read<Partial<Settings>>('user-settings', {}),
  };
}

export function settings(): Settings {
  if (!cache) {
    const { remote, user } = layers();
    cache = { ...DEFAULTS, ...clean(remote), ...clean(user) };
  }
  return cache;
}

/** Where the current value of a setting comes from. */
export function sourceOf(key: keyof Settings): Source {
  const { remote, user } = layers();
  if (key in user) return 'user';
  if (key in remote) return 'remote';
  return 'default';
}

/** Explicit edit on the TV: wins over remote config and defaults. */
export function saveSettings(patch: Partial<Settings>) {
  const user = read<Partial<Settings>>('user-settings', {});
  write('user-settings', { ...user, ...patch });
  cache = null;
}

/** Forget all edits made on the TV (back to remote config / defaults). */
export function resetUserSettings() {
  write('user-settings', {});
  cache = null;
}

export function setRemote(remote: Partial<Settings>, force: boolean): string[] {
  const before = settings();
  write('remote-settings', clean(remote));
  if (force) {
    const user = read<Partial<Settings>>('user-settings', {});
    for (const k in remote) delete (user as any)[k];
    write('user-settings', user);
  }
  cache = null;
  const after = settings();
  return (Object.keys(after) as (keyof Settings)[]).filter((k) => after[k] !== before[k]);
}

/** Keep only known keys with string values. */
function clean(p: Partial<Settings>): Partial<Settings> {
  const out: Record<string, string> = {};
  if (!p || typeof p !== 'object') return out;
  for (const k in DEFAULTS) {
    const v = (p as any)[k];
    if (typeof v === 'string') out[k] = v;
  }
  return out as Partial<Settings>;
}

// Old versions stored the full merged settings under "settings": drop it so
// built-in / remote values take effect.
try {
  localStorage.removeItem('settings');
} catch {
  /* ignore */
}

/* ---------- bookmarks & history ---------- */

const key = (c: Pick<Card, 'id' | 'type'>) => c.type + ':' + c.id;

/** Drop UI-only fields (the episode note) before saving a card. */
export function plain(c: Card): Card {
  const { note, ...rest } = c;
  void note;
  return rest;
}

export function favorites(): Card[] {
  return read<Card[]>('favorites', []).map(plain); // map: cleans notes saved by v0.6–0.7
}

export function isFavorite(c: Card) {
  return favorites().some((x) => key(x) === key(c));
}

export function toggleFavorite(c: Card): boolean {
  const list = favorites();
  const i = list.findIndex((x) => key(x) === key(c));
  if (i >= 0) list.splice(i, 1);
  else list.unshift(plain(c));
  write('favorites', list);
  return i < 0;
}

export function history(): Card[] {
  return read<Card[]>('history', []).map(plain);
}

/** Only for what was really played (playback.ts): opening a page is not history. */
export function addHistory(c: Card) {
  if (!c.id) return; // free torrent search, no title
  const list = history().filter((x) => key(x) !== key(c));
  list.unshift(plain(c));
  write('history', list.slice(0, 200));
}

/** Only the entry: progress and ticks stay. */
export function removeHistory(c: Pick<Card, 'id' | 'type'>) {
  write('history', history().filter((x) => key(x) !== key(c)));
}

/* ---------- watched files (by torrent hash + file index) ---------- */

/**
 * Key of "what" was watched, independent of the torrent: a series episode
 * ("tv:1399:S02E06") or a film ("movie:27205"). Same episode from another
 * release then counts as watched too.
 */
export function watchKey(c: Pick<Card, 'id' | 'type'>, episode: string | null): string | null {
  if (!c.id) return null; // free torrent search, no title
  if (episode) return `${c.type}:${c.id}:${episode}`;
  return c.type === 'movie' ? `movie:${c.id}` : null;
}

export function isWatched(hash: string, index: number, wkey?: string | null) {
  const w = read<Record<string, number>>('watched', {});
  return !!w[hash + ':' + index] || (!!wkey && !!w['ep:' + wkey]);
}

export function markWatched(hash: string, index: number, wkey?: string | null) {
  const w = read<Record<string, number>>('watched', {});
  w[hash + ':' + index] = Date.now();
  if (wkey) w['ep:' + wkey] = Date.now();
  write('watched', w);
}

/** Remove the tick (a player may have answered wrong, or the file was opened by mistake). */
export function unmarkWatched(hash: string, index: number, wkey?: string | null) {
  const w = read<Record<string, number>>('watched', {});
  delete w[hash + ':' + index];
  if (wkey) delete w['ep:' + wkey];
  write('watched', w);
}

/** Labels ("S02E06") of a show's watched episodes, whatever torrent they were in. */
export function watchedEpisodes(c: Pick<Card, 'id' | 'type'>): string[] {
  const prefix = `ep:${key(c)}:`;
  return Object.keys(read<Record<string, number>>('watched', {}))
    .filter((k) => k.startsWith(prefix))
    .map((k) => k.slice(prefix.length));
}

/* ---------- last torrent query per title ---------- */

export function lastQuery(c: Card): string | null {
  return read<Record<string, string>>('queries', {})[key(c)] || null;
}

export function saveQuery(c: Card, q: string) {
  if (!c.id) return;
  const all = read<Record<string, string>>('queries', {});
  all[key(c)] = q;
  write('queries', all);
}

/* ---------- "continue watching" ---------- */

export interface Progress {
  card: Card;
  hash: string; // TorrServer infohash of the torrent being watched
  link?: string; // magnet / .torrent URL, to re-add after a TorrServer restart
  torrent: string; // torrent title
  label: string; // last played, e.g. "S01E05"
  watched: number; // video files watched in this torrent
  total: number; // video files in this torrent
  at: number;
  eps?: string[]; // episodes in this torrent
  rel?: Release; // the search result it came from (who to follow)
}

export function progressList(): Progress[] {
  return read<Progress[]>('progress', []);
}

export function getProgress(c: Pick<Card, 'id' | 'type'>): Progress | undefined {
  return progressList().find((p) => key(p.card) === key(c));
}

export function setProgress(p: Progress) {
  if (!p.card.id) return; // free torrent search, no title
  const list = progressList().filter((x) => key(x.card) !== key(p.card));
  list.unshift({ ...p, card: plain(p.card) });
  write('progress', list.slice(0, 50));
}

/** "S02E06" → "S02E07" (null if the label is not an episode). */
export function nextEpisodeLabel(label: string): string | null {
  const m = /^S(\d+)E(\d+)$/i.exec(label || '');
  if (!m) return null;
  const pad = (n: number) => (n < 10 ? '0' + n : String(n));
  return `S${pad(+m[1])}E${pad(+m[2] + 1)}`;
}

/**
 * Series watched one torrent per episode (common for anime): the saved torrent holds
 * only the episode already seen, so "continue" must look for the next one instead.
 */
export function wantsNextEpisode(p: Progress | undefined): string | null {
  if (!p || p.card.type !== 'tv' || p.total !== 1 || p.watched < 1) return null;
  return nextEpisodeLabel(p.label);
}
