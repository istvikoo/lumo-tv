import { details } from './api/title';
import { isAni } from './api/anilist';
import { showInfo } from './seasons';
import { epName } from './episodes';
import { loadShow } from './follows';
import { episodeQueue, seasonsToSearch } from './pickfile';
import { autoPickOn, findShowSeason } from './picks';
import type { EpisodeMenu, PlayerLoading } from './player';
import { parseEp, type Offer, type Release, type ShowState } from './releases';
import type { FileItem } from './screens/files';
import { getProgress, type Card } from './store';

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

  function menu(searching: boolean): EpisodeMenu {
    const queue = episodeQueue<Entry>([...entries.values()], current, true, show)!;
    return {
      labels: queue.list.map(x => epName(x.label)),
      seasons: queue.list.map(x => parseEp(x.label)!.s),
      index: queue.index, autoNext: queue.autoNext, searching,
    };
  }

  // Native progress ticks begin after the first frame. Run at most one lookup at a
  // time and defer earlier seasons until the viewer opens the menu.
  const scan: NonNullable<PlayerLoading['scanEpisodes']> = async (menuOpened, playingNow, send) => {
    if (busy || signal.aborted || !discover) return;
    const justOpened = menuOpened && !opened;
    opened ||= menuOpened;
    const searching = () => !!pending?.length && (opened || pending[0] >= here.s);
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
    episodes: menu(discover),
    scanEpisodes: discover ? scan : undefined,
    select(name: string | undefined, index: number | undefined) {
      // Another season may have arrived between the click and the activity result.
      return name ? Array.from(entries.values()).find(item => epName(item.label) === name)
        : index === undefined ? undefined : initial.list[index];
    },
  };
}
