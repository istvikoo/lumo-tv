// Starting a file and deciding, once the player is closed, whether it was watched.
// Android answers only when the user comes back; the system may kill Lumo meanwhile
// (2 GB TVs), so what is being played is kept in localStorage until the answer comes.
// On Mac / Windows Lumo stays in use while the player is open, and may be closed before it:
// the place is written down every few seconds and judged at the next start.

import { App } from '@capacitor/app';
import { settings, read, write, addHistory, isWatched, markWatched, setPosition, setProgress, type Card } from './store';
import { EMBEDDED_PLAYER, playExternal, type PlayerLoading } from './player';
import { notStarted, playedEnough, type PlayResult, type Release } from './releases';
import { notePlayed, watchedChanged } from './follows';
import { afterPlay } from './resume';
import { details } from './api/title';
import { log } from './log';
import { toast } from './ui/dom';
import { isAndroid, isDesktop, type Place } from './platform';
import { t } from './i18n';

export interface Play {
  card: Card;
  hash: string;
  link: string;
  torrent: string;
  label: string; // "S04E06" or ''
  file: number;
  wkey: string | null;
  /** every video in the torrent: [file id, watch key] */
  videos: [number, string | null][];
  /** episodes in the torrent */
  labels: string[];
  rel?: Release;
  rebind?: boolean;
  /** where it was started, ms: 0 = from the beginning on purpose, none = the player was not told */
  from?: number;
  at: number;
  embedded?: boolean;
  /** Last place the open player told */
  last?: Place;
}

const NOTE_EVERY = 5000;
// Only the latest launch owns the crash-recovery slot. Other titles can still finish
// independently, but reopening the same video supersedes its earlier player.
let latest = 0;
const sessions = new Map<string, number>();
/** Another video may have been started meanwhile (Mac): only this one's note is dropped. */
const forget = (p: Play) => void (read<Play | null>('playing', null)?.at === p.at && write('playing', null));

/** Resolves when playback is over (at once if the player never answers: Infuse, PotPlayer…, a browser). Throws if no player opened. */
export async function play(p: Play, url: string, title: string, loading?: PlayerLoading) {
  const session = ++latest;
  const video = p.wkey || p.hash + ':' + p.file;
  sessions.set(video, session);
  if (isAndroid && settings().playerPkg.trim() === EMBEDDED_PLAYER) p.embedded = true;
  write('playing', p);
  let noted = 0;
  const progress = (last: Place) => {
    if (session !== latest) return;
    if (!noted) {
      // it plays: the title is at hand in Lumo at once, not only when the player is closed
      addHistory(p.card);
      saveProgress(p);
    }
    if (Date.now() - noted < NOTE_EVERY) return;
    noted = Date.now();
    write('playing', { ...p, last });
  };
  try {
    const result = await playExternal(url, title, p.from, progress, loading, p.card.type === 'tv' ? p.card.id : undefined);
    if (sessions.get(video) === session) finish(p, playedEnough(result, Date.now() - p.at, Number(settings().watchedPercent)), result);
    return result;
  } finally {
    if (session === latest) forget(p);
    if (sessions.get(video) === session) sessions.delete(video);
  }
}

function finish(p: Play, watched: boolean, result: PlayResult | null) {
  if (result) log('info', 'player:', p.label || p.torrent, result, watched ? '→ watched' : '→ not watched');
  if (notStarted(result, Date.now() - p.at)) return; // no tick, no history, no progress
  const place = afterPlay(result, watched, p.from, Date.now());
  if (place !== undefined) setPosition(p.wkey, place);
  if (watched) markWatched(p.hash, p.file, p.wkey);
  else if (result?.duration)
    toast(t('Зупинено на {0} % — поки не позначаю як переглянуте', Math.round(((result.position || 0) / result.duration) * 100)), 4000);
  addHistory(p.card);
  saveProgress(p);
  notePlayed(p, () => details('tv', p.card.id)).catch((e) => log('warn', 'follow not started:', p.card.title, e));
  watchedChanged(p.card);
  document.dispatchEvent(new CustomEvent('lumo:played'));
}

/**
 * Lumo was killed while the player was open: take the answer Android kept for us
 * (Capacitor's appRestoredResult), or judge by the time that has passed.
 */
export function recoverPlay(done: () => void) {
  const p = read<Play | null>('playing', null);
  if (isDesktop && p) {
    const r: PlayResult | null = p.last ? { code: -1, ...p.last } : null;
    forget(p);
    if (r) finish(p, playedEnough(r, Date.now() - p.at, Number(settings().watchedPercent)), r);
    if (r) done();
    return;
  }
  if (!isAndroid || !p) return;
  const recoveredPlace: PlayResult | null = p.embedded
    ? { code: 0, player: EMBEDDED_PLAYER, started: !!p.last, ...p.last }
    : null;
  let handled = false;
  const end = (watched: boolean, r: PlayResult | null) => {
    if (handled) return;
    handled = true;
    forget(p);
    finish(p, watched, r);
    done();
  };
  App.addListener('appRestoredResult', (r) => {
    if (r.pluginId !== 'ExternalPlayer') return;
    const result = r.success ? (r.data as PlayResult) : null;
    const recovered = result ?? recoveredPlace;
    end(recovered ? playedEnough(recovered, Date.now() - p.at, Number(settings().watchedPercent)) : false, recovered);
  });
  setTimeout(() => {
    if (recoveredPlace) {
      end(playedEnough(recoveredPlace, Date.now() - p.at, Number(settings().watchedPercent)), recoveredPlace);
    } else {
      end(Date.now() - p.at > 20 * 60000, null);
    }
  }, 4000);
}

/** "Continue watching" needs the torrent even if the episode was not finished. */
function saveProgress(p: Play) {
  setProgress({
    card: p.card,
    hash: p.hash,
    link: p.link,
    torrent: p.torrent,
    label: p.label,
    watched: p.videos.filter(([id, wkey]) => isWatched(p.hash, id, wkey)).length,
    total: p.videos.length,
    at: p.at,
    eps: p.labels,
    file: p.file,
    ...(p.rel ? { rel: p.rel } : {}),
  });
}

export const isPlaying = () => sessions.size > 0;
