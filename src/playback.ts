// Starting a file and deciding, once the player is closed, whether it was watched.
// Android answers only when the user comes back; the system may kill Lumo meanwhile
// (2 GB TVs), so what is being played is kept in localStorage until the answer comes.

import { App } from '@capacitor/app';
import { read, write, addHistory, isWatched, markWatched, setPosition, setProgress, type Card } from './store';
import { playExternal } from './player';
import { notStarted, playedEnough, type PlayResult, type Release } from './releases';
import { notePlayed, watchedChanged } from './follows';
import { afterPlay } from './resume';
import { details } from './api/title';
import { log } from './log';
import { toast } from './ui/dom';
import { isAndroid } from './platform';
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
}

/** Resolves when playback is over (Mac / browser: at once). Throws if no player opened. */
export async function play(p: Play, url: string, title: string) {
  write('playing', p);
  let result: PlayResult | null;
  try {
    result = await playExternal(url, title, p.from);
  } catch (e) {
    write('playing', null);
    throw e;
  }
  finish(p, playedEnough(result, Date.now() - p.at), result);
}

function finish(p: Play, watched: boolean, result: PlayResult | null) {
  write('playing', null);
  if (result) log('info', 'player:', p.label || p.torrent, result, watched ? '→ watched' : '→ not watched');
  if (notStarted(result, Date.now() - p.at)) return; // no tick, no history, no progress
  const place = afterPlay(result, watched, p.card.type === 'movie', p.from, Date.now());
  if (place !== undefined) setPosition(p.wkey, place);
  if (watched) markWatched(p.hash, p.file, p.wkey);
  else if (result?.duration)
    toast(t('Зупинено на {0} % — поки не позначаю як переглянуте', Math.round(((result.position || 0) / result.duration) * 100)), 4000);
  addHistory(p.card);
  saveProgress(p);
  notePlayed(p, () => details('tv', p.card.id)).catch((e) => log('warn', 'follow not started:', p.card.title, e));
  watchedChanged(p.card);
}

/**
 * Lumo was killed while the player was open: take the answer Android kept for us
 * (Capacitor's appRestoredResult), or judge by the time that has passed.
 */
export function recoverPlay(done: () => void) {
  const p = read<Play | null>('playing', null);
  if (!isAndroid || !p) return;
  let handled = false;
  const end = (watched: boolean, r: PlayResult | null) => {
    if (handled) return;
    handled = true;
    finish(p, watched, r);
    done();
  };
  App.addListener('appRestoredResult', (r) => {
    if (r.pluginId !== 'ExternalPlayer') return;
    const result = r.success ? (r.data as PlayResult) : null;
    end(result ? playedEnough(result, Date.now() - p.at) : false, result);
  });
  setTimeout(() => end(Date.now() - p.at > 20 * 60000, null), 4000);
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
