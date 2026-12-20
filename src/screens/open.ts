// Starting a torrent right where the user is: a short "please wait" over the page, then the
// player. There is no list of files — it appears (files.ts) only if Lumo can't tell which
// one is meant: several films, or episodes without numbers.

import { h, loader, toast } from '../ui/dom';
import * as ts from '../api/torrserver';
import { img } from '../api/tmdb';
import { current, type Screen } from '../router';
import { getPosition, getProgress, isWatched, updateProgress, watchedEpisodes, watchKey, type Card } from '../store';
import { episodeLabel, episodeOf, epName } from '../episodes';
import { animeEpisode, fixLabel } from '../anime';
import { animeOf } from '../api/anilist';
import { play, type Play } from '../playback';
import { startAt } from '../resume';
import { canResume } from '../platform';
import { reportMissing } from '../follows';
import { skipPick } from '../picks';
import { parseEp, trimRelease, type Release } from '../releases';
import { episodeInPack, mainFilm, withoutClips, withoutSamples } from '../pickfile';
import { chooseFile, type FileItem } from './files';
import { t } from '../i18n';

export interface OpenOptions {
  /** the search result this torrent came from */
  rel?: Release;
  /** picked in the torrent list: playing it changes who is followed */
  rebind?: boolean;
  /** start this episode ("S04E07") */
  target?: string;
  /** the release is known to have `target`: its only file is that episode even without a number */
  exact?: boolean;
  /** start this file again (a film from a torrent with several) */
  file?: number;
  /** from the beginning, even if it was stopped in the middle */
  fresh?: boolean;
}

export interface Torrent {
  title: string;
  hash: string;
  /** to add it again after a TorrServer restart */
  link: string;
}

interface Ready {
  card: Card;
  torrent: Torrent;
  items: FileItem[];
  /** null: ask */
  start: FileItem | null;
  opts: OpenOptions;
}

interface Wait {
  /** Back was pressed or the page is gone */
  gone: () => boolean;
  say: (text: string) => void;
}

/** Work under a "please wait" overlay. Back stops only the waiting; then the answer is null. */
async function waiting<T>(s: Screen, text: string, work: (w: Wait) => Promise<T | null>): Promise<T | null> {
  const box = loader(text);
  const overlay = h('div', { class: 'overlay' }, box);
  const onBack = s.onBack;
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    overlay.remove();
    s.busy = false;
    s.onBack = onBack;
  };
  s.busy = true;
  s.onBack = () => {
    end();
    return true;
  };
  s.el.appendChild(overlay);
  const gone = () => over || current() !== s;
  try {
    const r = await work({ gone, say: (t) => (box.lastElementChild!.textContent = t) });
    return gone() ? null : r;
  } finally {
    end();
  }
}

/** Add a found release to TorrServer and start it. false = this release can't be used. */
export async function openRelease(s: Screen, card: Card, r: Release, opts: OpenOptions = {}): Promise<boolean> {
  if (s.busy) return true;
  let usable = true;
  const ready = await waiting(s, t('Додаю в TorrServer…'), async (w) => {
    try {
      const added = await ts.add(r.link, card.title, img(card.poster, 'w342'));
      if (w.gone()) return null;
      w.say(t('Готую відео…'));
      return await prepare(card, { title: r.title, hash: added.hash, link: r.link }, { rel: trimRelease(r), ...opts }, w.gone);
    } catch (e: any) {
      if (w.gone()) return null;
      usable = false;
      toast(e?.message || String(e), 5000);
      return null;
    }
  });
  if (ready) await launch(s, ready);
  return usable;
}

/** Start a torrent that has been played before. */
export async function openTorrent(s: Screen, card: Card, torrent: Torrent, opts: OpenOptions = {}) {
  if (s.busy) return;
  const ready = await waiting(s, t('Готую відео…'), async (w) => {
    try {
      return await prepare(card, torrent, opts, w.gone);
    } catch (e: any) {
      if (!w.gone()) toast(e?.message || String(e), 6000);
      return null;
    }
  });
  if (ready) await launch(s, ready);
}

async function prepare(card: Card, torrent: Torrent, opts: OpenOptions, gone: () => boolean): Promise<Ready | null> {
  const { link, title } = torrent;
  const readd = link ? async () => (await ts.add(link, card.title, img(card.poster, 'w342'))).hash : undefined;
  const [r, anime] = await Promise.all([ts.waitFiles(torrent.hash, gone, readd), animeOf(card)]);
  if (gone()) return null;
  const hash = r.hash;
  // re-added after a TorrServer restart: remember the new hash
  if (hash !== torrent.hash && getProgress(card)?.hash === torrent.hash) updateProgress(card, { hash });

  const isFilm = card.type === 'movie' && !!card.id;
  let videos = withoutSamples(r.files.filter((f) => ts.VIDEO_EXT.test(f.path)));
  if (anime) videos = withoutClips(videos);
  const film = isFilm ? mainFilm(videos) : null;
  if (film) videos = [film]; // the rest are extras
  const shown = videos.length ? videos : r.files;
  // bare numbers ("- 05", "05.mkv") count as episodes only for a series-like torrent
  const ctx = { series: card.type === 'tv' || shown.length > 1, torrentTitle: title };
  const items = shown.map((file): FileItem => {
    const ep = film || (anime && isFilm) ? null : anime ? animeEpisode(file.path, title, anime) : episodeOf(file.path, ctx);
    return { file, label: ep ? episodeLabel(ep) : '' };
  });
  const target = opts.target && fixLabel(anime, opts.target);
  if (target && opts.exact && videos.length === 1 && !items[0].label && parseEp(target)) items[0].label = target;

  // the series page shows buttons for these (also fills in torrents started before v0.13)
  const eps = items.map((x) => x.label).filter(Boolean);
  const prog = getProgress(card);
  if (prog && prog.hash === hash && eps.length && JSON.stringify(prog.eps) !== JSON.stringify(eps)) updateProgress(card, { eps });

  const done = (start: FileItem | null): Ready => ({ card, torrent: { title, hash, link }, items, start, opts });
  if (target) {
    const found = items.find((x) => x.label === target);
    if (found) return done(found);
    toast(t('У цій роздачі ще немає {0}', epName(target)), 5000);
    skipPick(link, target);
    reportMissing(card, target, link);
    return null;
  }
  if (videos.length === 1) return done(items[0]);
  const again = opts.file === undefined ? undefined : items.find((x) => x.file.id === opts.file);
  if (again) return done(again);
  if (card.type === 'tv' && card.id) {
    const label = episodeInPack(eps, watchedEpisodes(card), prog?.label || '');
    if (label) return done(items.find((x) => x.label === label)!);
  }
  return done(null);
}

async function launch(s: Screen, r: Ready) {
  if (r.start) return playItem(s, r, r.start);
  const { card, torrent, items } = r;
  chooseFile(card, torrent.title, items, (x) => isWatched(torrent.hash, x.file.id, keyOf(r, x)), (x) => playItem(s, r, x));
}

/** null: a part of a film or an extra, it is remembered per file only. */
function keyOf({ card, items }: Ready, x: FileItem): string | null {
  if (!x.label && items.length > 1) return null;
  return watchKey(card, x.label || null);
}

async function playItem(s: Screen, r: Ready, x: FileItem) {
  const { card, torrent, items, opts } = r;
  const wkey = keyOf(r, x);
  const place = getPosition(wkey);
  const fresh = opts.fresh || (card.type === 'movie' && isWatched(torrent.hash, x.file.id, wkey));
  const from = canResume() ? startAt(place, fresh) : undefined;
  const p: Play = {
    card,
    hash: torrent.hash,
    link: torrent.link,
    torrent: torrent.title,
    label: x.label,
    file: x.file.id,
    wkey,
    videos: items.map((i): [number, string | null] => [i.file.id, keyOf(r, i)]),
    labels: items.map((i) => i.label).filter(Boolean),
    ...(opts.rel ? { rel: opts.rel } : {}),
    ...(opts.rebind ? { rebind: true } : {}),
    ...(from === undefined ? {} : { from }),
    at: Date.now(),
  };
  try {
    await play(p, ts.streamUrl(torrent.hash, x.file), x.label ? `${card.title} — ${epName(x.label)}` : card.title);
  } catch {
    return; // no player: already told
  }
  // the player is closed and the page is still here: new ticks, the next episode
  if (current() === s) s.onShow?.();
}
