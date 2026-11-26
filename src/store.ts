import { DEFAULTS } from './defaults';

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

function read<T>(key: string, def: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : def;
  } catch {
    return def;
  }
}

function write(key: string, value: unknown) {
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
function plain(c: Card): Card {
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

export function addHistory(c: Card) {
  const list = history().filter((x) => key(x) !== key(c));
  list.unshift(plain(c));
  write('history', list.slice(0, 200));
}

/* ---------- watched files (by torrent hash + file index) ---------- */

export function isWatched(hash: string, index: number) {
  return !!read<Record<string, number>>('watched', {})[hash + ':' + index];
}

export function markWatched(hash: string, index: number) {
  const w = read<Record<string, number>>('watched', {});
  w[hash + ':' + index] = Date.now();
  write('watched', w);
}

/* ---------- last torrent query per title ---------- */

export function lastQuery(c: Card): string | null {
  return read<Record<string, string>>('queries', {})[key(c)] || null;
}

export function saveQuery(c: Card, q: string) {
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
}

export function progressList(): Progress[] {
  return read<Progress[]>('progress', []);
}

export function getProgress(c: Pick<Card, 'id' | 'type'>): Progress | undefined {
  return progressList().find((p) => key(p.card) === key(c));
}

export function setProgress(p: Progress) {
  const list = progressList().filter((x) => key(x.card) !== key(p.card));
  list.unshift({ ...p, card: plain(p.card) });
  write('progress', list.slice(0, 50));
}

export function removeProgress(c: Pick<Card, 'id' | 'type'>) {
  write('progress', progressList().filter((x) => key(x.card) !== key(c)));
}

/** Unfinished series, or anything played in the last 2 days. */
export function continueList(): Progress[] {
  const recent = Date.now() - 2 * 24 * 3600 * 1000;
  return progressList().filter((p) => p.watched < p.total || p.at > recent);
}
