import { h, loader, errorBox, formatSize, toast } from '../ui/dom';
import { chips } from '../ui/field';
import { editField } from '../ui/editfield';
import { extraTags, isUkrainian, type TorrentResult } from '../api/parser';
import { details } from '../api/title';
import { animeOf, releaseNames } from '../api/anilist';
import { search, until } from '../picks';
import {
  animeLabel, animeQueries, animeShow, hasCJK, hasEpisode, isNameOf, parseAnime, queryOf, sourceQuery,
  type Anime, type AnimeContents,
} from '../anime';
import { parseContents, seasonLabel, showInfo, hasSeason, type Contents, type ShowInfo } from '../seasons';
import { foundEnough, parseEp } from '../releases';
import { lastQuery, saveQuery, getProgress, wantsNextEpisode, type Card } from '../store';
import { push, contentReady, current, type Screen } from '../router';
import { focusFirst, focusEl } from '../nav';
import { openRelease } from './open';
import { noteResults } from '../badges';
import { t, locale } from '../i18n';
import { pad } from '../core/pad';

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

const FRESH = 10 * 60000; // ms

/** Tags drawn in yellow. */
const HOT_TAGS = ['4K', 'HEVC'];

type Sort = 'seeders' | 'size' | 'date' | 'tracker';

/** Anime AniList doesn't know: TMDB's own seasons. */
function tmdbShow(d: any): ShowInfo | null {
  return showInfo({ ...d, genres: [] });
}

export interface TorrentsOptions {
  /** what is needed: that season is preselected, for anime releases with the episode go first */
  season?: number;
  episode?: string;
}

/**
 * `initialQuery` (e.g. "Black Clover S02E07") overrides the remembered one. Anime is searched
 * by its English name alone (see animeQueries): S02, TV-2 and "2nd Season" are told apart
 * here, not by trackers.
 */
export function openTorrents(card: Card, initialQuery?: string, want: TorrentsOptions = {}) {
  let query = initialQuery || '';
  let anime: Anime | null = null;
  const wantEp = parseEp(want.episode || '');
  let quality: Quality = 'all';
  let sort: Sort = 'seeders';
  let tracker = ''; // '' = all trackers
  let season = ''; // '' = all, 'full', or a season number
  let wantSeason = want.season || wantEp?.s || 0; // opened from a season chip: preselect it once
  let show: ShowInfo | null = null; // null: film or no data → no season labels
  let contents = new Map<TorrentResult, Contents>();
  let animes = new Map<TorrentResult, AnimeContents>();
  let results: TorrentResult[] = [];
  let runId = 0; // bumps on every search; older responses are ignored

  const listEl = h('div', { class: 'tlist' });
  const countEl = h('span', { class: 'muted' });
  const seasonsEl = h('div', { class: 'fbox seasons-filter' });
  const trackersEl = h('div', { class: 'fbox trackers' });
  const queryField = editField({ label: t('Запит'), value: () => query, onSubmit: (v) => run(v) });

  const quickEl = h('div', { class: 'chips' });

  const el = h(
    'div',
    { class: 'page torrents' },
    h('h1', null, card.title, ' ', h('span', { class: 'muted' }, card.year)),
    // each group sits in its own rounded frame: query · quality · sort · trackers
    h(
      'div',
      { class: 'fbox fbox-query' },
      queryField.el,
      quickEl,
    ),
    h(
      'div',
      { class: 'fgroup' },
      chips<Quality>(
        [
          { id: 'all', label: t('Усі') },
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
          { id: 'seeders', label: t('Сіди') },
          { id: 'size', label: t('Розмір') },
          { id: 'date', label: t('Дата') },
          { id: 'tracker', label: t('Трекер') },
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
  const s: Screen = { el, onBack: () => queryField.cancel(), destroy: () => { runId++; } };
  push(s);
  start();

  async function start() {
    listEl.appendChild(loader(t('Шукаю торренти…')));
    anime = await animeOf(card); // the title's page has already asked, so usually at once
    if (current() !== s && !s.el.isConnected) return;
    const full = anime ? queryOf(anime.names[0]) : card.original || card.title;
    const year = card.type === 'movie' ? card.year : '';
    const dated = card.type === 'movie' && card.year ? `${full} ${card.year}` : full;
    let quick: string[];
    if (anime) {
      const names = animeQueries(anime, '', year);
      const n = wantSeason > 1 ? ` S${pad(wantSeason)}` : '';
      quick = [...names, ...anime.names.map(queryOf), n && names[0] + n, queryOf(card.title)];
    } else {
      const next = wantsNextEpisode(getProgress(card));
      quick = [next ? `${full} ${next}` : '', wantSeason ? `${full} S${pad(wantSeason)}` : '', dated, full, card.title, card.year ? `${card.title} ${card.year}` : ''];
    }
    for (const q of Array.from(new Set(quick.filter((x) => x && !(anime && hasCJK(x))))))
      quickEl.appendChild(h('div', { f: true, class: 'chip ghost', onclick: () => run(q) }, q));
    if (runId || queryField.editing()) return; // the user was faster
    let saved = lastQuery(card) || '';
    // before 0.18 anime was searched in Japanese; and a wanted season needs the usual query
    if (anime && (hasCJK(saved) || wantSeason || saved === full)) saved = ''; // `full`: the usual one in 0.18–0.19.0
    if (wantSeason && / S\d+(E\d+)?$/.test(saved)) saved = ''; // left from another season or episode
    run(query || saved || (anime ? quick[0] : dated), true);
  }

  /** What each source is asked for, and what it is asked for if that finds too little. */
  function ways(q: string): { texts: (src: { type: string }) => string[]; enough: (list: TorrentResult[]) => boolean } {
    const a = anime;
    const year = card.type === 'movie' ? card.year : '';
    const name = year && q.endsWith(' ' + year) ? q.slice(0, -year.length - 1) : q;
    if (a && isNameOf(a, name)) {
      const other = animeQueries(a, '', year).find((x) => x !== q) || '';
      const show = { names: releaseNames(a), anime: a };
      return {
        texts: (src) => [sourceQuery(q, src.type), other && sourceQuery(other, src.type)],
        enough: (list) => (year ? list.length > 2 : foundEnough(list, show)),
      };
    }
    // typed by hand or not anime: as it is; if nothing is found, without ":" and the like
    return { texts: () => [q, queryOf(q)], enough: (list) => list.length > 0 };
  }

  /** `opening`: opened just now, so what the title's page has found a moment ago will do. */
  async function run(q: string, opening = false) {
    const my = ++runId; // a newer query makes this one stale
    query = q;
    queryField.refresh();
    listEl.innerHTML = '';
    const box = loader(t('Шукаю торренти…'));
    listEl.appendChild(box);
    countEl.textContent = '';
    trackersEl.innerHTML = '';
    seasonsEl.innerHTML = '';
    tracker = '';
    season = '';
    const way = ways(q);
    try {
      // TMDB (already cached by the details screen) tells how many seasons there are
      const [out, info] = await Promise.all([
        search(way.texts, way.enough, opening ? FRESH : 0, (other) => {
          if (my === runId) box.lastElementChild!.textContent = t('Мало знайдено, шукаю ще: «{0}»…', other);
        }, (ready) => until(ready, () => my !== runId)),
        card.id && card.type === 'tv'
          ? (anime && animeShow(anime)) || details('tv', card.id).then((d) => (anime ? tmdbShow(d) : showInfo(d)), () => null)
          : null,
      ]);
      if (my !== runId) return;
      results = out.results;
      noteResults(card, [...(anime ? anime.names : []), card.original, card.title].filter(Boolean), results, false); // any query: it can only improve
      show = info;
      contents = new Map();
      animes = new Map();
      if (show)
        for (const r of results) {
          const x = anime ? parseAnime(r.title, anime) : null;
          if (x) animes.set(r, x);
          const c = anime ? x && x.main : parseContents(r.title);
          if (c) contents.set(r, c);
        }
      if (out.errors.length) toast(t('Не відповіло: ') + out.errors.join('; '), 6000);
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
    if (first && current() === s && !queryField.editing()) focusEl(first);
  }

  const isFull = (c: Contents) => !!show && seasonLabel(c, show).kind === 'full';

  /** Season filter check; packs and FULL count for every season they include. */
  function inSeason(r: TorrentResult, value: string): boolean {
    if (!value) return true;
    if (value === 'film') return !!animes.get(r)?.film;
    if (value === 'OVA' || value === 'ONA' || value === 'SP') return !!animes.get(r)?.extras.includes(value);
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
    for (let n = 1; n <= show.last; n++) add(String(n), `S${pad(n)}`);
    if (anime) {
      add('OVA', 'OVA');
      add('ONA', 'ONA');
      add('SP', t('Спешли'));
      add('film', t('Фільми'));
    }
    if (wantSeason && items.some((i) => i.id === String(wantSeason))) season = String(wantSeason);
    wantSeason = 0;
    if (!items.length) return;
    seasonsEl.appendChild(
      chips([{ id: '', label: t('Усі сезони') }, ...items], () => season, (id) => {
        season = id;
        render();
      }),
    );
  }

  /** In a season filter: that very season first, then its episodes, then packs. */
  function seasonRank(r: TorrentResult): number {
    const c = contents.get(r);
    if (!c || !show || !(+season > 0)) return 0;
    const a = animes.get(r);
    if (a && wantEp && +season === wantEp.s && !hasEpisode(a, wantEp)) return 3;
    if (c.all || c.to > c.from) return 2;
    return seasonLabel(c, show).kind === 'episode' ? 1 : 0;
  }

  /** One chip per tracker found, with counts; OK filters the list to that tracker. */
  function renderTrackers() {
    trackersEl.innerHTML = '';
    const counts = new Map<string, number>();
    for (const r of results) for (const t of r.trackers) counts.set(t, (counts.get(t) || 0) + 1);
    if (counts.size < 2) return;
    const items = [{ id: '', label: t('Усі трекери · {0}', results.length) }].concat(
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
    countEl.textContent = t('Знайдено: {0}', list.length);
    listEl.innerHTML = '';
    if (!list.length) {
      listEl.appendChild(h('p', { class: 'muted' }, t('Нічого не знайдено. Спробуй змінити запит або фільтр.')));
      return;
    }
    for (const r of list.slice(0, 200)) listEl.appendChild(item(r));
  }

  function item(r: TorrentResult) {
    const tags = [r.quality, ...extraTags(r.title)].filter(Boolean);
    const flag = flags(r);
    const c = contents.get(r);
    const a = animes.get(r);
    const label = !show ? null : a ? animeLabel(a, show) : c ? seasonLabel(c, show) : null;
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
            flag.ua ? h('span', { class: 'flag flag-ua', title: t('Українська') }) : null,
            flag.hu ? h('span', { class: 'flag flag-hu', title: t('Угорський трекер') }) : null,
            h('span', { class: 'tracker', title: r.tracker }, trackerLabel(r, tracker)),
          ),
          label ? h('span', { class: 'tag season' + (label.kind === 'full' ? ' full' : '') }, label.text) : null,
          tags.map((t) => h('span', { class: 'tag' + (HOT_TAGS.includes(t) ? ' hot' : '') }, t)),
        ),
        h(
          'div',
          { class: 'tinfo-mid' },
          h('span', { class: 'tsize' }, formatSize(r.size)),
          h('span', { class: 'tdate' }, r.date ? new Date(r.date).toLocaleDateString(locale()) : ''),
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
    if (!(await openRelease(s, card, r, { rebind: true })) && current() === s) focusFirst(listEl);
  }
}
