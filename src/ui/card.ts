import { isTouch } from '../platforms/detect';
import { isDesktop } from '../platforms';
import { installDesktopRow } from './desktopRow';
import { setPoster } from '../proxyImages';
import { h, append, toast } from './dom';
import { oneByOne } from './fly';
import { img, type Row } from '../api/tmdb';
import { filmPart, isFavorite, toggleFavorite, getProgress, history, removeHistory, type Card } from '../store';
import { openDetails } from '../screens/details';
import { current } from '../router';
import { onHold } from '../input';
import { showBadge } from '../badges';
import { t } from '../i18n';

import { askChoice } from './modal';
import { isTicked, toggleTick } from '../ticks';
import { openTorrents } from '../screens/torrents';
import { details } from '../api/title';
import { isAni } from '../api/anilist';
import { economy } from '../performance';

/** After a failed page: not again at once (scrolling fires many events). */
const RETRY = 3000;

/** Posters in a row before its tile «Всі», unless Settings say otherwise: with the remote it must not be far. */
const ROW = 20;
/** …and how many of them are there at once: a TV screen shows 7. */
const SEEN = 8;
/** A row left shorter than this without the repeats asks for more at once. */
const FULL = 10;

type Hold = (c: Card, el: HTMLElement) => void;

/** How much of a film was watched, along the bottom of its poster, wherever it is shown. */
function paintStrip(poster: HTMLElement) {
  const part = filmPart(Number(poster.dataset.strip));
  if (String(part) === poster.dataset.part) return;
  poster.dataset.part = String(part);
  poster.querySelector('.strip')?.remove();
  if (part)
    poster.appendChild(
      h('div', { class: 'strip' }, h('i', { style: `width:${Math.max(3, Math.round(part * 100))}%` })),
    );
}

// screens are not drawn anew on Back, and the film may have been watched or ticked meanwhile (or on another device)
const refreshStrips = () => current()?.el.querySelectorAll<HTMLElement>('.poster[data-strip]').forEach(paintStrip);
document.addEventListener('lumo:nav', refreshStrips);
document.addEventListener('lumo:synced', (e) => {
  const keys = (e as CustomEvent<string[]>).detail;
  if (keys.includes('watched') || keys.includes('positions')) refreshStrips();
});
document.addEventListener('lumo:played', refreshStrips); // Mac: Lumo is on the screen while the player is open

async function quickMenu(c: Card, el: HTMLElement, remove?: Hold) {
  const fav = isFavorite(c);
  const items = [];
  if (getProgress(c)) items.push({ id: 'resume', label: t('▶ Продовжити') });
  items.push({ id: 'fav', label: fav ? t('Прибрати із закладок') : t('☆ В закладки') });
  if (c.type === 'movie') items.push({ id: 'tick', label: isTicked(c, null) ? t('Зняти позначку перегляду') : t('Позначити переглянутим') });
  items.push({ id: 'find', label: t('Знайти торренти') });
  if (remove || history().some(x => x.id === c.id && x.type === c.type))
    items.push({ id: 'remove', label: t('Видалити з історії') });
  items.push({ id: 'cancel', label: t('Скасувати') });
  const action = await askChoice(c.title, items);
  if (!el.isConnected) return;
  switch (action) {
    case 'resume': return openDetails(c, true);
    case 'fav': {
      const added = toggleFavorite(c);
      toast(added ? t('Додано в закладки') : t('Прибрано з закладок'));
      const screen = current();
      if (!added && screen && el.closest('.favorites-grid')) {
        screen.onShow?.();
      }
      break;
    }
    case 'tick':
      toast(toggleTick(c, null) ? t('✓ Переглянуто') : t('Позначку знято'));
      refreshStrips();
      break;
    case 'find': return openTorrents(c);
    case 'remove':
      if (remove) return remove(c, el);
      removeHistory(c);
      toast(t('Видалено з історії: ') + c.title);
      current()?.onShow?.();
  }
}

let preview = 0;
function prefetch(c: Card, el: HTMLElement) {
  clearTimeout(preview);
  // Reserve AniList's limited request budget for explicit opens and catalog rows.
  if (isAni(c) || economy() || isTouch()) return;
  preview = window.setTimeout(() => {
    if (el.isConnected && document.activeElement === el && !document.hidden && !economy())
      details(c.type, c.id).catch(() => {});
  }, 600);
}

/** On a computer light runs over the empty frames that are on the screen, never over hundreds of others. */
const light = isDesktop && typeof IntersectionObserver !== 'undefined'
  ? new IntersectionObserver((list) => list.forEach((e) => e.target.classList.toggle('light', e.isIntersecting)))
  : undefined;

/** On a computer the posters of a grid or a search that are on the screen appear one after another.
 *  `delay`, the result: see oneByOne. Nothing on a TV and a phone: not measured there. */
export const arriveCards = (cards: Iterable<HTMLElement>, delay = 0) =>
  isDesktop ? oneByOne(cards, new DOMRect(0, 0, innerWidth, innerHeight), 0.03, delay) : delay;

export function cardEl(c: Card, hold?: Hold): HTMLElement {
  const picture = c.poster ? h('img', { loading: 'lazy', decoding: 'async', alt: '' }) : null;
  const poster = h(
    'div',
    { class: 'poster' },
    picture || h('div', { class: 'noposter' }, c.title),
    c.vote ? h('div', { class: 'vote' }, c.vote.toFixed(1)) : null,
    c.type === 'tv' && !c.mark ? h('div', { class: 'badge-tv' }, t('Серіал')) : null,
    c.mark ? h('div', { class: 'badge-new ' + c.mark.kind }, c.mark.text) : null,
  );
  if (picture) {
    poster.classList.add('pending');
    light?.observe(poster);
    const arrived = () => {
      poster.classList.remove('pending');
      light?.unobserve(poster);
    };
    picture.onload = arrived;
    picture.onerror = () => {
      arrived();
      picture.replaceWith(h('div', { class: 'noposter' }, c.title));
    };
    setPoster(picture, img(c.poster, economy() ? 'w185' : 'w342'));
  }
  showBadge(c, poster);
  if (c.type === 'movie' && c.id) {
    poster.dataset.strip = String(c.id);
    paintStrip(poster);
  }
  const el = h(
    'div',
    { f: true, class: 'card', onclick: () => openDetails(c) },
    poster,
    h('div', { class: 'card-title' }, c.title),
    c.note ? h('div', { class: 'card-note' }, c.note) : h('div', { class: 'card-year' }, c.year),
  );
  if (c.poster) el.dataset.tint = img(c.poster, 'w92'); // see tint.ts
  el.addEventListener('focus', () => prefetch(c, el));
  return onHold(el, () => void quickMenu(c, el, hold));
}

/** «Всі» at the end of a row: a poster-sized tile that opens the whole list. */
function allTile(open: () => void): HTMLElement {
  return h(
    'div',
    { f: true, class: 'card card-all', onclick: open },
    h('div', { class: 'poster' }, h('div', { class: 'all-label' }, h('span', null, t('Всі')), h('span', { class: 'all-arrow' }, '›'))),
    h('div', { class: 'card-title' }, t('Показати всі')),
  );
}

/**
 * Horizontal carousel. If `row.load` is given, more pages load as focus nears the end.
 * `all`: the row's title opens it whole, and so does the tile «Всі» at its end; the row shows
 * only a few pages itself — the rest is on the screen it opens.
 * `seen`: filled with what the row shows; `taken`: shown by another row, left out here.
 */
export function rowEl(
  title: string, initial: Card[], row?: Row, all?: () => void, limit = 0,
  seen = new Set<string>(), taken: (key: string) => boolean = () => false,
): HTMLElement {
  const track = h('div', { class: 'row-track' });
  const tile = all ? allTile(all) : null;
  const maxPage = 10;
  if (all && !limit) limit = ROW;
  let page = 1;
  let loading = false;
  let done = false;
  let failedAt = 0;
  const full = () => limit > 0 && seen.size >= limit;

  /** At once for the whole list, before its posters are drawn: the next row must know what is taken. */
  const pick = (list: Card[]) =>
    list.filter((c) => {
      const k = c.type + c.id;
      if (full() || seen.has(k) || taken(k)) return false;
      seen.add(k);
      return true;
    });
  const add = (list: Card[]) => {
    const els = list.map((c) => cardEl(c, row?.hold));
    if (tile) els.forEach((el) => track.insertBefore(el, tile));
    else append(track, els);
  };
  // a whole row at once held up the movement on the TV (67–117 ms): a few per frame
  const drip = (list: Card[]) => {
    loading = list.length > 0; // no next page before these
    if (!loading) return;
    add(list.slice(0, 3));
    requestAnimationFrame(() => drip(list.slice(3)));
  };
  if (tile) track.appendChild(tile);
  const first = pick(initial);
  const repeats = initial.some((c) => taken(c.type + c.id));

  const scroller = h('div', { class: 'row-scroll' }, track);

  const loadMore = async () => {
    if (full() || !row || loading || done || Date.now() - failedAt < RETRY) return;
    loading = true;
    const fresh: Card[] = [];
    try {
      // a page may bring only what other rows show: go on to the next one, but not for long
      for (let n = 0; n < 3 && !done && !full() && (!fresh.length || (repeats && seen.size < FULL)); n++) {
        const more = await row.load(++page);
        fresh.push(...pick(more));
        if (!more.length || page >= maxPage) done = true;
      }
      if (!fresh.length) done = true;
    } catch {
      // one lost request must not end the row: the next move or scroll near its end asks again
      page--;
      failedAt = Date.now();
    }
    drip(fresh);
  };

  const short = repeats && seen.size < FULL && !full();
  const now = all && !short ? SEEN : first.length;
  add(first.slice(0, now));
  if (first.length > now) {
    loading = true;
    requestAnimationFrame(() => drip(first.slice(now)));
  }
  if (short) loadMore();

  if (row) {
    let pendingPage = 0;
    const schedulePage = () => {
      if (loading || done || pendingPage) return;
      pendingPage = window.setTimeout(() => {
        pendingPage = 0;
        if (track.isConnected) loadMore();
      }, 100);
    };
    // remote / keyboard: focus reached one of the last 5 cards
    track.addEventListener('focusin', (e) => {
      const idx = Array.prototype.indexOf.call(track.children, e.target);
      if (idx >= track.children.length - 5) schedulePage();
    });
    // touch / trackpad: scrolled close to the end of the row
    scroller.addEventListener(
      'scroll',
      () => {
        if (scroller.scrollLeft + scroller.clientWidth > scroller.scrollWidth - scroller.clientWidth) schedulePage();
      },
      { passive: true },
    );
  }

  // the title is a button, also for the remote: "left" from the row's first card gets there,
  // up / down never stop on it (nav.ts), so it costs no extra press between rows
  const head = all
    ? h(
        'div',
        { class: 'row-head' },
        h('h2', null, h('button', { f: true, class: 'row-all', onclick: all }, title + ' ›')),
      )
    : h('h2', null, title);
  const section = h('section', { class: 'row' }, head, scroller);
  if (isDesktop) installDesktopRow(section, scroller, track);
  return section;
}

/** A row of colored tiles without posters. Not .poster inside: on Windows that is always 2:3. */
export function tilesEl(title: string, tiles: Row[], open: (row: Row) => void): HTMLElement {
  const track = h('div', { class: 'row-track' }, tiles.map((r, i) =>
    h('div', { f: true, class: 'card card-genre', style: `--hue:${(i * 47 + 210) % 360}`, onclick: () => open(r) },
      h('div', { class: 'genre' }, r.title))));
  const scroller = h('div', { class: 'row-scroll' }, track);
  const section = h('section', { class: 'row' }, h('h2', null, title), scroller);
  if (isDesktop) installDesktopRow(section, scroller, track);
  return section;
}

export function gridEl(list: Card[], hold?: Hold): HTMLElement {
  return h('div', { class: 'grid' }, list.map((c) => cardEl(c, hold)));
}
