import { details } from './api/title';
import { isAni } from './api/anilist';
import { showInfo } from './seasons';
import { epName } from './episodes';
import { seasonNames } from './episodeTitle';
import { loadShow } from './follows';
import { episodeQueue, seasonsToSearch } from './pickfile';
import { autoPickOn, findShowSeason } from './picks';
import type { EpisodeMenu, PlayerLoading } from './player';
import { parseEp, type Offer, type Release, type ShowState } from './releases';
import type { FileItem } from './screens/files';
import { getProgress, watchedEpisodes, type Card } from './store';

type Entry = FileItem | { label: string; offer: Offer };

/** Only labels cross the Android bridge. Keep torrent links in this playback session. */
export function playerSeasons(card: Card, items: FileItem[], current: FileItem, link: string,
  release: Release | undefined, signal: AbortSignal) {
  const here = parseEp(current.label);
  if (!here || card.type !== 'tv') return;
  const discover = !!card.id && here.s > 0;
  const initial = episodeQueue(items, current, discover);
  if (!initial) return;
  const entries = new Map<string, Entry>(initial.list.map(item => [item.label, item]));
  const progress = getProgress(card);
  const playing = release ?? (progress?.link === link ? progress.rel : undefined);
  let show: ShowState | undefined;
  let pending: number[] | undefined;
  let busy = false;
  let opened = false;
  let earliest = 0;
  const names = new Map<number, Map<number, string>>();

  async function loadNames(season: number, done?: () => void) {
    if (names.has(season)) return;
    names.set(season, new Map());
    const found = await seasonNames(card, season);
    names.set(season, found);
    if (found.size && !signal.aborted) done?.();
  }
  void loadNames(here.s);

  function menu(searching: boolean): EpisodeMenu {
    const queue = episodeQueue<Entry>([...entries.values()], current, true, show)!;
    const seen = new Set(watchedEpisodes(card));
    const eps = queue.list.map(x => parseEp(x.label)!);
    return {
      labels: queue.list.map(x => epName(x.label)),
      seasons: eps.map(x => x.s),
      names: eps.map(x => names.get(x.s)?.get(x.e) || ''),
      watched: queue.list.map(x => seen.has(x.label)),
      index: queue.index, autoNext: queue.autoNext, previous: queue.previous, searching,
    };
  }

  // Native progress ticks begin after the first frame. Run at most one lookup at a
  // time and defer earlier seasons until the viewer opens the menu.
  const scan: NonNullable<PlayerLoading['scanEpisodes']> = async (menuOpened, playingNow, send) => {
    if (busy || signal.aborted || !discover) return;
    const justOpened = menuOpened && !opened;
    opened ||= menuOpened;
    const searching = () => !!pending?.length && (opened || pending[0] >= here.s);
    // The list shows names of any season it has. Ask only once it is open.
    if (opened) for (const label of entries.keys()) void loadNames(parseEp(label)!.s, () => send(menu(!pending || searching())));
    if (pending && !searching()) return;
    if (justOpened && pending) send(menu(true));
    if ((!playingNow && !opened) || Date.now() < earliest) return;
    busy = true;
    try {
      if (!pending) {
        const d = await details('tv', card.id);
        if (signal.aborted) return;
        if (!isAni(card) && !showInfo(d)) {
          pending = [];
          return;
        }
        show = await loadShow(card, d);
        pending = autoPickOn() ? seasonsToSearch(show, here, Array.from(entries.keys())) : [];
      } else {
        const season = pending.shift()!;
        const result = await findShowSeason(show!, season, false, playing);
        for (const [label, { offer }] of result.found) {
          if (!entries.has(label) && offer.link !== link) entries.set(label, { label, offer });
        }
        earliest = Date.now() + 6000;
      }
    } catch {
      // A failed source must leave the current torrent playable.
      pending ??= [];
      earliest = Date.now() + 6000;
    } finally {
      busy = false;
      if (!signal.aborted) send(menu(searching()));
    }
  };

  return {
    /** read right before the player opens: names may have arrived by then */
    get episodes() { return menu(discover); },
    scanEpisodes: discover ? scan : undefined,
    /** what the player offers after this episode */
    next(): Entry | undefined {
      const q = episodeQueue<Entry>([...entries.values()], current, true, show);
      return q?.autoNext ? q.list[q.index + 1] : undefined;
    },
    select(name: string | undefined, index: number | undefined) {
      // Another season may have arrived between the click and the activity result.
      return name ? Array.from(entries.values()).find(item => epName(item.label) === name)
        : index === undefined ? undefined : initial.list[index];
    },
  };
}
