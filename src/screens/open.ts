// Starting a torrent right where the user is: a short "please wait" over the page, then the
// player. There is no list of files — it appears (files.ts) only if Lumo can't tell which
// one is meant: several films, or episodes without numbers.

import { h, loader, toast } from '../ui/dom';
import * as ts from '../api/torrserver';
import { img } from '../api/tmdb';
import { current, type Screen } from '../router';
import { getPosition, getProgress, isWatched, updateProgress, watchedEpisodes, watchKey, type Card } from '../store';
import { episodeLabel, episodeOf, epName } from '../episodes';
import { episodeLine, episodeTitle } from '../episodeTitle';
import { animeEpisode, fixLabel } from '../anime';
import { animeOf } from '../api/anilist';
import { play, type Play } from '../playback';
import { startAt } from '../resume';
import { canResume, isDesktop, platform } from '../platform';
import { reportBroken, reportMissing } from '../follows';
import { forgetSiblings } from '../siblings';
import { skipPick } from '../picks';
import { parseEp, trimRelease, type Offer, type Release } from '../releases';
import { playerSeasons } from '../playerSeasons';
import { episodeInPack, mainFilm, withoutClips, withoutSamples } from '../pickfile';
import { chooseFile, type FileItem } from './files';
import { t } from '../i18n';
import { buffering, embeddedPlayer, landscape } from '../ui/buffering';
import { flying } from '../nav';
import { openTorrents } from './torrents';
import { askChoice } from '../ui/modal';
import { player, type PlayerLoading } from '../player';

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
  /** go on from here, ms: a retry after the player failed */
  from?: number;
}

export interface Torrent {
  title: string;
  hash: string;
  /** to add it again after a TorrServer restart */
  link: string;
}

interface Ready {
  preview?: ReturnType<typeof buffering>;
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
  status?: (tor: ts.TsTorrent) => void;
}

/** Work under a "please wait" overlay. Back stops only the waiting; then the answer is null. */
async function waiting(s: Screen, card: Card, text: string, work: (w: Wait) => Promise<Ready | null>): Promise<Ready | null> {
  const box = loader(text);
  const preview = embeddedPlayer() ? buffering(s, card, text, () => s.onBack?.()) : undefined;
  const overlay = preview?.el || h('div', { class: 'overlay' }, box);
  const onBack = s.onBack;
  let over = false;
  let started = false; // the player takes the loading screen over
  const end = () => {
    if (over) return;
    over = true;
    if (preview && isDesktop && !started) preview.lift();
    else {
      overlay.remove();
      preview?.remove();
    }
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
    const r = await work({
      gone, say: preview?.say || ((label) => (box.lastElementChild!.textContent = label)),
      status: preview && ((tor) => {
        preview.showStats(tor);
        preview.say(tor.active_peers === 0 ? t('Шукаю пірів…') : t('Отримую метадані…'));
      }),
    });
    if (gone()) return null;
    if (r?.start) r.preview = preview;
    started = !!r?.start;
    return r;
  } finally {
    end();
  }
}

async function retryPlayback(s: Screen, card: Card, episode: string | undefined, message: string) {
  const choice = await askChoice(message, [
    { id: 'retry', label: t('Повторити') },
    { id: 'other', label: t('Вибрати іншу роздачу') },
  ]);
  if (current() !== s) return false;
  if (choice === 'other' && !s.el.querySelector('.tlist')) openTorrents(card, undefined, { episode });
  return choice === 'retry';
}

/** Start the found release; it never changes who is followed. */
export async function playOffer(s: Screen, card: Card, ep: string, offer: Offer, fresh = false) {
  if (await openRelease(s, card, offer, { target: ep, exact: offer.sure, fresh })) return;
  reportBroken(card, offer.link);
  forgetSiblings(card);
  skipPick(offer.link);
}

/** Add a found release to TorrServer and start it. false = this release can't be used (TorrServer itself works). */
export async function openRelease(s: Screen, card: Card, r: Release, opts: OpenOptions = {}): Promise<boolean> {
  if (s.busy) return true;
  let usable = true;
  let failure = '';
  const ready = await waiting(s, card, t('Додаю в TorrServer…'), async (w) => {
    try {
      const added = await ts.add(r.link, card.title, img(card.poster, 'w342'));
      if (w.gone()) return null;
      w.say(t('Готую відео…'));
      return await prepare(card, { title: r.title, hash: added.hash, link: r.link }, { rel: trimRelease(r), ...opts }, w.gone, w.status);
    } catch (e: any) {
      if (w.gone()) return null;
      const fault = await ts.releaseFault(e);
      if (w.gone()) return null;
      usable = !fault;
      if (embeddedPlayer()) failure = e?.message || String(e);
      else toast(e?.message || String(e), 5000);
      return null;
    }
  });
  if (ready) await launch(s, ready);
  if (failure && current() === s && await retryPlayback(s, card, opts.target, failure)) return openRelease(s, card, r, opts);
  return usable;
}

/** Start a torrent that has been played before. */
export async function openTorrent(s: Screen, card: Card, torrent: Torrent, opts: OpenOptions = {}) {
  if (s.busy) return;
  let failure = '';
  const ready = await waiting(s, card, t('Готую відео…'), async (w) => {
    try {
      return await prepare(card, torrent, opts, w.gone, w.status);
    } catch (e: any) {
      if (w.gone()) return null;
      if (embeddedPlayer()) failure = e?.message || String(e);
      else toast(e?.message || String(e), 6000);
      return null;
    }
  });
  if (ready) await launch(s, ready);
  if (failure && current() === s && await retryPlayback(s, card, opts.target, failure)) await openTorrent(s, card, torrent, opts);
}

async function prepare(card: Card, torrent: Torrent, opts: OpenOptions, gone: () => boolean, status?: Wait['status']): Promise<Ready | null> {
  const { link, title } = torrent;
  const expected = opts.target || getProgress(card)?.label;
  if (embeddedPlayer() && expected) void episodeTitle(card, expected);
  const readd = link ? async () => (await ts.add(link, card.title, img(card.poster, 'w342'))).hash : undefined;
  const [r, anime] = await Promise.all([ts.waitFiles(torrent.hash, gone, readd, undefined, status), animeOf(card)]);
  if (gone()) return null;
  const hash = r.hash;
  // re-added after a TorrServer restart: remember the new hash
  if (hash !== torrent.hash && getProgress(card)?.hash === torrent.hash) updateProgress(card, { hash });

  const { videos, items, target } = listFiles(card, title, r.files, anime, opts);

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

async function playItem(s: Screen, r: Ready, x: FileItem): Promise<void> {
  const { card, torrent, items, opts } = r;
  const wkey = keyOf(r, x);
  const place = getPosition(wkey);
  const fresh = opts.fresh || (card.type === 'movie' && isWatched(torrent.hash, x.file.id, wkey));
  const from = canResume() ? opts.from ?? startAt(place, fresh) : undefined;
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
  const preview = embeddedPlayer() ? r.preview || buffering(s, card, '', () => s.onBack?.()) : undefined;
  const previous = s.onBack;
  let closed = false;
  function dismiss(next = false) {
    if (!preview || closed) return;
    closed = true;
    if (next) preview.remove(); // its own loading screen is about to take the place
    else preview.lift();
    s.busy = false;
    s.onBack = previous;
  }
  const controller = new AbortController();
  let fade: number | undefined;
  let pendingStats = false;
  const queue = preview
    ? playerSeasons(card, items, x, torrent.link, opts.rel, controller.signal) : undefined;
  const loading: PlayerLoading = {
    scanEpisodes: queue?.scanEpisodes,
    artwork: preview?.artwork,
    stats: preview?.stats,
    fileBytes: x.file.length,
    heading: card.title,
    async requestStats(id) {
      if (pendingStats) return;
      pendingStats = true;
      const tor = await ts.playing(torrent.hash).catch(() => null);
      pendingStats = false;
      player.sendPlayerStats?.(id, tor?.download_speed, tor?.active_peers,
        tor?.upload_speed, tor?.connected_seeders, tor?.loaded_size, tor?.torrent_size,
        tor?.ahead, tor?.bytes_read_useful_data);
    },
    async prepareNext() {
      const next = queue?.next();
      if (!next) return;
      try {
        let hash = torrent.hash;
        let file: ts.TsFile | undefined;
        if ('offer' in next) {
          const { offer, label } = next;
          const gone = () => controller.signal.aborted;
          const added = await ts.add(offer.link, card.title, img(card.poster, 'w342'));
          const [r, anime] = await Promise.all([ts.waitFiles(added.hash, gone), animeOf(card)]);
          hash = r.hash;
          const { items, target } = listFiles(card, offer.title, r.files, anime, { target: label, exact: offer.sure });
          file = items.find((i) => i.label === target)?.file;
        } else file = next.file;
        if (file && !controller.signal.aborted) void player.warmIndex?.(ts.streamUrl(hash, file), file.length, true);
      } catch {
        // Only a head start: opening the episode reports its own errors.
      }
    },
    signal: controller.signal,
    smooth: flying(),
    update(ready, percent, other) {
      if (closed) return;
      if (ready) {
        if (!other) preview?.dim();
        fade = window.setTimeout(() => (!other && preview?.curtain()) || dismiss(), 400);
      } else preview?.percent(percent);
    },
  };
  const url = ts.streamUrl(torrent.hash, x.file);
  if (preview) {
    void player.warmIndex?.(url, x.file.length);
    preview.percent(-1);
    s.el.appendChild(preview.el);
    if (platform !== 'android') preview.watch(torrent.hash);
    s.busy = true;
    s.onBack = () => {
      controller.abort();
      dismiss();
      return true;
    };
  }
  let selected: ReturnType<NonNullable<typeof queue>['select']>;
  let failed = false;
  let stopped = opts.from;
  try {
    if (preview) {
      if (x.label) preview.subtitle(episodeLine(x.label, ''));
      // Both were asked for while the torrent was being prepared. Never hold the video for them.
      let name = '';
      await Promise.race([
        Promise.all([x.label && episodeTitle(card, x.label).then((found) => (name = found)), preview.ready]),
        new Promise((done) => setTimeout(done, 400)),
      ]);
      await preview.shown;
      if (x.label) preview.subtitle(loading.subtitle = episodeLine(x.label, name));
    }
    const title = x.label ? `${card.title} — ${epName(x.label)}` : card.title;
    loading.episodes = queue?.episodes;
    if (preview) landscape(true);
    const result = await play(p, url, title, preview ? loading : undefined);
    failed = result?.endBy === 'error';
    stopped = result?.position || stopped;
    if (!failed) selected = queue?.select(result?.episodeName, result?.episodeIndex);
  } catch {
    return; // no player: already told
  } finally {
    controller.abort();
    clearTimeout(fade);
    dismiss(!!selected && selected !== x);
    if (preview) landscape(false);
  }
  if (selected && selected !== x && current() === s) {
    if ('offer' in selected) {
      const { offer, label } = selected;
      await playOffer(s, card, label, offer);
      if (current() === s) s.onShow?.();
      return;
    }
    return playItem(s, { ...r, preview: undefined, opts: { ...opts, fresh: false, from: undefined } }, selected);
  }
  if (failed && current() === s && await retryPlayback(s, card, x.label, t('Не вдалося відтворити відео'))) {
    return playItem(s, { ...r, preview: undefined, opts: { ...opts, from: stopped } }, x);
  }
  // the player is closed and the page is still here: new ticks, the next episode
  if (current() === s) s.onShow?.();
}

/** The videos of a torrent with their episodes. */
function listFiles(card: Card, title: string, files: ts.TsFile[], anime: Awaited<ReturnType<typeof animeOf>>, opts: OpenOptions) {
  const isFilm = card.type === 'movie' && !!card.id;
  let videos = withoutSamples(files.filter((f) => ts.VIDEO_EXT.test(f.path)));
  if (anime) videos = withoutClips(videos);
  const film = isFilm ? mainFilm(videos) : null;
  if (film) videos = [film]; // the rest are extras
  const shown = videos.length ? videos : files;
  // bare numbers ("- 05", "05.mkv") count as episodes only for a series-like torrent
  const ctx = { series: card.type === 'tv' || shown.length > 1, torrentTitle: title };
  const items = shown.map((file): FileItem => {
    const ep = film || (anime && isFilm) ? null : anime ? animeEpisode(file.path, title, anime) : episodeOf(file.path, ctx);
    return { file, label: ep ? episodeLabel(ep) : '' };
  });
  const target = opts.target && fixLabel(anime, opts.target);
  if (target && opts.exact && videos.length === 1 && !items[0].label && parseEp(target)) items[0].label = target;
  return { videos, items, target };
}
