import { h, loader, errorBox, formatSize, toast } from '../ui/dom';
import { textField, chips } from '../ui/field';
import { searchTorrents, extraTags, isUkrainian, type TorrentResult } from '../api/parser';
import * as ts from '../api/torrserver';
import { img, details } from '../api/tmdb';
import { parseContents, seasonLabel, showInfo, hasSeason, type Contents, type ShowInfo } from '../seasons';
import { lastQuery, saveQuery, getProgress, wantsNextEpisode, type Card } from '../store';
import { push, contentReady, current, type Screen } from '../router';
import { focusFirst, focusEl } from '../nav';
import { openFiles } from './files';

type Quality = 'all' | '4K' | '1080p' | '720p';
/** Hungarian trackers: their releases get a flag. */
const HU_TRACKERS = ['nCore', 'HunTorrent'];
/** Flags before the tracker name. Text is ignored for Hungarian trackers, Toloka is always Ukrainian. */
function flags(r: TorrentResult): { hu: boolean; ua: boolean } {
  const hu = r.trackers.some((t) => HU_TRACKERS.includes(t));
  return { hu, ua: r.trackers.includes('Toloka') || (!hu && isUkrainian(r.title)) };
}

/** "Torrent.by, BitRu +4": keeps the line short; the filtered tracker comes first. */
function trackerLabel(r: TorrentResult, selected: string): string {
  const list = r.trackers.includes(selected) ? [selected, ...r.trackers.filter((t) => t !== selected)] : r.trackers;
  return list.slice(0, 2).join(', ') + (list.length > 2 ? ` +${list.length - 2}` : '');
}

/** Tags drawn in yellow. */
const HOT_TAGS = ['4K', 'HEVC'];

type Sort = 'seeders' | 'size' | 'date' | 'tracker';

/** `initialQuery` (e.g. "Black Clover S02E07") overrides the remembered one. */
export function openTorrents(card: Card, initialQuery?: string, initialSeason = 0) {
  const base = card.original || card.title;
  const defaultQuery = card.type === 'movie' && card.year ? `${base} ${card.year}` : base;
  const next = wantsNextEpisode(getProgress(card));
  const nextQuery = next ? `${base} ${next}` : '';
  let query = initialQuery || lastQuery(card) || defaultQuery;
  let quality: Quality = 'all';
  let sort: Sort = 'seeders';
  let tracker = ''; // '' = all trackers
  let season = ''; // '' = all, 'full', or a season number
  let wantSeason = initialSeason; // opened from a season chip: preselect it once
  let show: ShowInfo | null = null; // null: film, anime or no TMDB data → no season labels
  let contents = new Map<TorrentResult, Contents>();
  let results: TorrentResult[] = [];
  let busy = false;
  let runId = 0; // bumps on every search; older responses are ignored

  const listEl = h('div', { class: 'tlist' });
  const countEl = h('span', { class: 'muted' });
  const seasonsEl = h('div', { class: 'fbox seasons-filter' });
  const trackersEl = h('div', { class: 'fbox trackers' });
  const queryField = textField({
    label: 'Запит',
    value: () => query,
    onChange: (v) => {
      if (v) run(v);
    },
  });

  const quick: string[] = Array.from(
    new Set([nextQuery, defaultQuery, base, card.title, card.year ? `${card.title} ${card.year}` : ''].filter(Boolean)),
  );

  const el = h(
    'div',
    { class: 'page torrents' },
    h('h1', null, card.title, ' ', h('span', { class: 'muted' }, card.year)),
    // each group sits in its own rounded frame: query · quality · sort · trackers
    h(
      'div',
      { class: 'fbox fbox-query' },
      queryField,
      h(
        'div',
        { class: 'chips' },
        quick.map((q) => h('div', { f: true, class: 'chip ghost', onclick: () => run(q) }, q)),
      ),
    ),
    h(
      'div',
      { class: 'fgroup' },
      chips<Quality>(
        [
          { id: 'all', label: 'Усі' },
          { id: '4K', label: '4K' },
          { id: '1080p', label: '1080p' },
          { id: '720p', label: '720p' },
        ],
        () => quality,
        (q) => {
          quality = q;
          render();
        },
      ),
      chips<Sort>(
        [
          { id: 'seeders', label: 'Сіди' },
          { id: 'size', label: 'Розмір' },
          { id: 'date', label: 'Дата' },
          { id: 'tracker', label: 'Трекер' },
        ],
        () => sort,
        (x) => {
          sort = x;
          render();
        },
      ),
      countEl,
    ),
    seasonsEl,
    trackersEl,
    listEl,
  );
  const s: Screen = { el };
  push(s);
  run(query);

  async function run(q: string) {
    const my = ++runId; // a newer query makes this one stale
    query = q;
    (queryField as any).refresh();
    listEl.innerHTML = '';
    listEl.appendChild(loader('Шукаю торренти…'));
    countEl.textContent = '';
    trackersEl.innerHTML = '';
    seasonsEl.innerHTML = '';
    tracker = '';
    season = '';
    try {
      // TMDB (already cached by the details screen) tells how many seasons there are
      const [out, info] = await Promise.all([
        searchTorrents(q),
        card.id && card.type === 'tv' ? details('tv', card.id).then(showInfo, () => null) : null,
      ]);
      if (my !== runId) return;
      results = out.results;
      show = info;
      contents = new Map();
      if (show)
        for (const r of results) {
          const c = parseContents(r.title);
          if (c) contents.set(r, c);
        }
      if (out.errors.length) toast('Не відповіло: ' + out.errors.join('; '), 6000);
      saveQuery(card, q);
    } catch (e) {
      if (my !== runId) return;
      listEl.innerHTML = '';
      listEl.appendChild(errorBox(e, () => run(query)));
      contentReady(s);
      return;
    }
    renderSeasons();
    renderTrackers();
    render();
    const first = listEl.querySelector<HTMLElement>('.f');
    if (first && current() === s) focusEl(first);
  }

  const isFull = (c: Contents) => !!show && seasonLabel(c, show).kind === 'full';

  /** Season filter check; packs and FULL count for every season they include. */
  function inSeason(r: TorrentResult, value: string): boolean {
    if (!value) return true;
    const c = contents.get(r);
    if (!c) return false;
    return value === 'full' ? isFull(c) : hasSeason(c, +value);
  }

  /** FULL + one chip per season that has torrents (series only). */
  function renderSeasons() {
    seasonsEl.innerHTML = '';
    if (!show) return;
    const items: { id: string; label: string }[] = [];
    const add = (id: string, label: string) => {
      const n = results.filter((r) => inSeason(r, id)).length;
      if (n) items.push({ id, label: `${label} · ${n}` });
    };
    add('full', 'FULL');
    // `last` from TMDB: other shows in the results don't add seasons of their own
    for (let n = 1; n <= show.last; n++) add(String(n), `S${n < 10 ? '0' : ''}${n}`);
    if (wantSeason && items.some((i) => i.id === String(wantSeason))) season = String(wantSeason);
    wantSeason = 0;
    if (!items.length) return;
    seasonsEl.appendChild(
      chips([{ id: '', label: 'Усі сезони' }, ...items], () => season, (id) => {
        season = id;
        render();
      }),
    );
  }

  /** In a season filter: that very season first, then its episodes, then packs. */
  function seasonRank(r: TorrentResult): number {
    const c = contents.get(r);
    if (!c || !show || !season || season === 'full') return 0;
    if (c.all || c.to > c.from) return 2;
    return seasonLabel(c, show).kind === 'episode' ? 1 : 0;
  }

  /** One chip per tracker found, with counts; OK filters the list to that tracker. */
  function renderTrackers() {
    trackersEl.innerHTML = '';
    const counts = new Map<string, number>();
    for (const r of results) for (const t of r.trackers) counts.set(t, (counts.get(t) || 0) + 1);
    if (counts.size < 2) return;
    const items = [{ id: '', label: `Усі трекери · ${results.length}` }].concat(
      Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([name, n]) => ({ id: name, label: `${name} · ${n}` })),
    );
    trackersEl.appendChild(
      chips(items, () => tracker, (id) => {
        tracker = id;
        render();
      }),
    );
  }

  function render() {
    let list = results.filter(
      (r) => (quality === 'all' || r.quality === quality) && (!tracker || r.trackers.includes(tracker)) && inSeason(r, season),
    );
    const bySort = (a: TorrentResult, b: TorrentResult) =>
      sort === 'size'
        ? b.size - a.size
        : sort === 'date'
          ? b.date - a.date
          : sort === 'tracker'
            ? (a.trackers[0] || '').localeCompare(b.trackers[0] || '') || b.seeders - a.seeders
            : b.seeders - a.seeders;
    list = list.slice().sort((a, b) => seasonRank(a) - seasonRank(b) || bySort(a, b));
    countEl.textContent = `Знайдено: ${list.length}`;
    listEl.innerHTML = '';
    if (!list.length) {
      listEl.appendChild(h('p', { class: 'muted' }, 'Нічого не знайдено. Спробуй змінити запит або фільтр.'));
      return;
    }
    for (const r of list.slice(0, 200)) listEl.appendChild(item(r));
  }

  function item(r: TorrentResult) {
    const tags = [r.quality, ...extraTags(r.title)].filter(Boolean);
    const flag = flags(r);
    const c = contents.get(r);
    const label = c && show ? seasonLabel(c, show) : null;
    return h(
      'div',
      { f: true, class: 'titem', onclick: () => select(r) },
      h('div', { class: 'ttitle' }, r.title),
      h(
        'div',
        { class: 'tinfo' },
        // left: who and what · center: size and date · right: seeders and peers
        h(
          'div',
          { class: 'tinfo-left' },
          h(
            'span',
            { class: 'twho' }, // never split the flag from its tracker
            flag.ua ? h('span', { class: 'flag flag-ua', title: 'Українська' }) : null,
            flag.hu ? h('span', { class: 'flag flag-hu', title: 'Угорський трекер' }) : null,
            h('span', { class: 'tracker', title: r.tracker }, trackerLabel(r, tracker)),
          ),
          label ? h('span', { class: 'tag season' + (label.kind === 'full' ? ' full' : '') }, label.text) : null,
          tags.map((t) => h('span', { class: 'tag' + (HOT_TAGS.includes(t) ? ' hot' : '') }, t)),
        ),
        h(
          'div',
          { class: 'tinfo-mid' },
          h('span', { class: 'tsize' }, formatSize(r.size)),
          h('span', { class: 'tdate' }, r.date ? new Date(r.date).toLocaleDateString('uk-UA') : ''),
        ),
        h(
          'div',
          { class: 'tinfo-right' },
          h('span', { class: 'seeds' + (r.seeders < 3 ? ' low' : '') }, `▲ ${r.seeders}`),
          h('span', { class: 'peers' }, `▼ ${r.peers}`),
        ),
      ),
    );
  }

  async function select(r: TorrentResult) {
    if (busy) return;
    busy = true;
    s.busy = true;
    const overlay = h('div', { class: 'overlay' }, loader('Додаю в TorrServer…'));
    el.appendChild(overlay);
    try {
      const t = await ts.add(r.link, card.title, img(card.poster, 'w342'));
      if (current() === s) openFiles(card, r.title, t.hash, r.link); // user may have pressed Back
    } catch (e: any) {
      if (current() === s) {
        toast(e?.message || String(e), 5000);
        focusFirst(listEl);
      }
    } finally {
      overlay.remove();
      busy = false;
      s.busy = false;
    }
  }
}
