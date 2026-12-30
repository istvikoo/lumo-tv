import type { Position } from './resume';
import { DEFAULTS } from './defaults';
import type { Release } from './releases';
import { pad } from './core/pad';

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
  /** Desktop player id: '' (auto) | lumo | platform-specific external player */
  desktopPlayer: string;
  /** Control mode on Android: auto | remote (D-pad) | touch */
  inputMode: string;
  /** Second torrent source (Jackett API, e.g. jac.red): '1' on / '0' off */
  src2On: string;
  src2Url: string;
  src2Key: string;
  /** Best available quality on film posters: '1' / '0' */
  posterQuality: string;
  /** the background takes the color of the poster in focus; per device, not synced: a weak TV may want it off */
  posterTint: string;
  homeLayout: string;
  homeLimit: string;
  watchedPercent: string;
  performanceMode: string;
  /** Find a release by itself when a title is opened: '1' / '0' */
  autoPick: string;
  /** required: 4K | 1080p | 720p | any */
  pickQuality: string;
  /** required: uk | en | ru | hu | any */
  pickLang: string;
  /** preferred tracker, e.g. nCore; 'any' or '' = all the same */
  pickTracker: string;
  /** preferred codec: hevc | avc | any */
  pickCodec: string;
  /** URL of a JSON file with settings that override the built-in defaults */
  configUrl: string;
  /** Firebase sync (0.27.0): the web key and the project id (gist); `fbEmulator` = "authHost,firestoreHost" for tests */
  fbApiKey: string;
  fbProject: string;
  fbEmulator: string;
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
  /** a mark on the poster ("Нова серія" in «Оновлення» on Home), not persisted */
  mark?: { text: string; kind: 'ready' | 'alt' };
}

export function read<T>(key: string, def: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : def;
  } catch {
    return def;
  }
}

type WriteHook = (key: string, before: unknown, after: unknown) => void;
let hook: WriteHook | null = null;
let hooked: Set<string> = new Set();

/** sync.ts: told about every change of these keys (with the value before it). */
export function setWriteHook(fn: WriteHook, keys: string[]) {
  hook = fn;
  hooked = new Set(keys);
}

export function write(key: string, value: unknown) {
  const watch = hook && hooked.has(key);
  const before = watch ? read<unknown>(key, null) : null;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('lumo:storage-error'));
    return false;
  }
  if (watch) hook!(key, before, value);
  return true;
}

/** Settings were written behind saveSettings()' back (sync): read them again. */
export function settingsChanged() {
  cache = null;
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
    // Older Windows profiles can store the direct TMDB URL explicitly.
    // Fall back only for that endpoint without a key. Keep stored settings intact.
    if (typeof window !== 'undefined' && window.lumo?.os === 'win32' && !cache.tmdbKey.trim() &&
        /^https:\/\/api\.themoviedb\.org\/3\/?$/i.test(cache.tmdbApi.trim())) {
      cache.tmdbApi = 'https://lumo-tmdb.lumo-appapi.workers.dev/3';
    }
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

/** Forget one edit made on the TV (back to remote config / default). */
export function unsetSetting(key: keyof Settings) {
  const user = read<Partial<Settings>>('user-settings', {});
  delete (user as any)[key];
  write('user-settings', user);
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

/**
 * The built-in player became the default in 0.39.1 on Android and in 0.41.0 on the Mac.
 * A device used before keeps the system's choice («Авто» on the Mac) it had.
 */
export function keepOldPlayer() {
  keepOld('playerPkg', 'player-default');
  if (DEFAULTS.desktopPlayer && window.lumo?.os !== 'win32') keepOld('desktopPlayer', 'desktop-player-default');
}
function keepOld(setting: 'playerPkg' | 'desktopPlayer', asked: string) {
  if (read(asked, false)) return;
  const { remote, user } = layers();
  const used = ['user-settings', 'remote-settings', 'history'].some((k) => localStorage.getItem(k) !== null);
  if (used && !(setting in user) && !(setting in remote)) saveSettings({ [setting]: '' });
  write(asked, true);
}
try {
  keepOldPlayer();
} catch {
  /* no storage: nothing to keep */
}

/* ---------- bookmarks & history ---------- */

const key = (c: Pick<Card, 'id' | 'type'>) => c.type + ':' + c.id;

/** Drop UI-only fields (the episode note) before saving a card. */
export function plain(c: Card): Card {
  const { note, mark, ...rest } = c;
  void note;
  void mark;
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

interface Watched {
  raw: string | null;
  /** read only: changes go through read() + write() */
  all: Record<string, number>;
  /** "tv:1399" → ["S02E06", …] */
  episodes: Map<string, string[]>;
}
let parsed: Watched | null = null;

/**
 * The ticks, parsed once per change: following asks for them several times per show on every event.
 * Compared by the stored text, so changes made past write() (sync, sign-out) are seen too.
 */
function watchedNow(): Watched {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem('watched');
  } catch {
    /* storage unavailable */
  }
  if (parsed && parsed.raw === raw) return parsed;
  const all = read<Record<string, number>>('watched', {});
  const episodes = new Map<string, string[]>();
  for (const k of Object.keys(all)) {
    const m = /^ep:([^:]+:[^:]+):(.*)$/.exec(k); // "ep:movie:5" has no episode
    if (!m) continue;
    const list = episodes.get(m[1]);
    if (list) list.push(m[2]);
    else episodes.set(m[1], [m[2]]);
  }
  return (parsed = { raw, all, episodes });
}

/**
 * A film or an episode is watched by its key alone, so a tick removed on the title's page is
 * gone everywhere; files without a key (parts, extras) are remembered one by one.
 */
export function isWatched(hash: string, index: number, wkey?: string | null) {
  return wkey ? isKeyWatched(wkey) : !!watchedNow().all[hash + ':' + index];
}

export function isKeyWatched(wkey: string) {
  return !!watchedNow().all['ep:' + wkey];
}

export function setKeyWatched(wkey: string, on: boolean) {
  const w = read<Record<string, number>>('watched', {});
  if (on) w['ep:' + wkey] = Date.now();
  else delete w['ep:' + wkey];
  write('watched', w);
}

export function markWatched(hash: string, index: number, wkey?: string | null) {
  const w = read<Record<string, number>>('watched', {});
  w[hash + ':' + index] = Date.now();
  if (wkey) w['ep:' + wkey] = Date.now();
  write('watched', w);
}

/** Labels ("S02E06") of a show's watched episodes, whatever torrent they were in. */
export function watchedEpisodes(c: Pick<Card, 'id' | 'type'>): string[] {
  return (watchedNow().episodes.get(key(c)) || []).slice();
}

/* ---------- where it was stopped ---------- */

const MAX_POSITIONS = 300;

let places: { raw: string | null; all: Record<string, Position> } = { raw: null, all: {} };

/** Parsed once per change, like the ticks: every film's poster asks. Read only. */
function positionsNow(): Record<string, Position> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem('positions');
  } catch {
    /* storage unavailable */
  }
  if (places.raw !== raw) places = { raw, all: read<Record<string, Position>>('positions', {}) };
  return places.all;
}

/** By watchKey, like the ticks: "tv:1399:S02E06", "movie:27205". */
export function getPosition(wkey: string | null): Position | null {
  if (!wkey) return null;
  const x = positionsNow()[wkey];
  return x && x.p > 0 && !isKeyWatched(wkey) ? x : null;
}

export function setPosition(wkey: string | null, x: Position | null) {
  if (!wkey) return;
  const all = read<Record<string, Position>>('positions', {});
  if (!x && !all[wkey]) return;
  if (x) all[wkey] = x;
  else delete all[wkey];
  const keys = Object.keys(all);
  if (keys.length > MAX_POSITIONS)
    for (const k of keys.sort((a, b) => all[a].t - all[b].t).slice(0, keys.length - MAX_POSITIONS)) delete all[k];
  write('positions', all);
}

/** Poster progress for unfinished films only. */
export function filmPart(id: number): number {
  const wkey = `movie:${id}`;
  const x = getPosition(wkey);
  if (x && x.d) return Math.min(1, x.p / x.d);
  return 0;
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
  file?: number; // last played file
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

/** Change some fields; the title keeps its place in the list. */
export function updateProgress(c: Pick<Card, 'id' | 'type'>, patch: Partial<Progress>) {
  write('progress', progressList().map((p) => (key(p.card) === key(c) ? { ...p, ...patch } : p)));
}

/**
 * A title has got another id (an anime from TMDB → AniList): bookmarks, history, progress and
 * ticks go with it. The old ticks stay and the old progress is kept in `moved`, so nothing is lost.
 */
export function moveTitle(from: Card, to: Card, fix: (label: string) => string) {
  const a = key(from);
  const b = key(to);
  if (a === b || !from.id || !to.id) return;
  const card = plain(to);
  for (const name of ['favorites', 'history']) {
    const list = read<Card[]>(name, []);
    if (!list.some((x) => key(x) === a)) continue;
    const has = list.some((x) => key(x) === b);
    write(name, has ? list.filter((x) => key(x) !== a) : list.map((x) => (key(x) === a ? card : x)));
  }
  const moved = read<Record<string, { to: string; progress?: Progress }>>('moved', {});
  const p = getProgress(from);
  if (p) {
    const now = getProgress(to);
    const keep = now && now.at >= p.at ? now : { ...p, card, label: fix(p.label), ...(p.eps ? { eps: p.eps.map(fix) } : {}) };
    const rest = progressList().filter((x) => key(x.card) !== b);
    write('progress', rest.map((x) => (key(x.card) === a ? keep : x)));
  }
  const w = read<Record<string, number>>('watched', {});
  if (!moved[a]) {
    const film = `ep:${a}`;
    for (const k of Object.keys(w)) {
      const label = k.startsWith(film + ':') ? k.slice(film.length + 1) : null;
      const next = label !== null ? `ep:${b}:${fix(label)}` : k === film ? `ep:${b}` : '';
      if (next) w[next] = Math.max(w[next] || 0, w[k]);
    }
    write('watched', w);
    const pos = read<Record<string, Position>>('positions', {});
    let any = false;
    for (const k of Object.keys(pos)) {
      const next = k === a ? b : k.startsWith(a + ':') ? `${b}:${fix(k.slice(a.length + 1))}` : '';
      if (!next) continue;
      any = true;
      if (!pos[next] || pos[next].t < pos[k].t) pos[next] = pos[k];
      delete pos[k];
    }
    if (any) write('positions', pos);
  }
  if (p || !moved[a]) write('moved', { ...moved, [a]: { to: b, ...(p ? { progress: p } : moved[a]?.progress ? { progress: moved[a].progress } : {}) } });
}

/** "S02E06" → "S02E07" (null if the label is not an episode). */
export function nextEpisodeLabel(label: string): string | null {
  const m = /^S(\d+)E(\d+)$/i.exec(label || '');
  if (!m) return null;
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
