import { h, append } from './dom';
import { img, type Row } from '../api/tmdb';
import { filmPart, type Card } from '../store';
import { openDetails } from '../screens/details';
import { current } from '../router';
import { onHold } from '../input';
import { showBadge } from '../badges';
import { t } from '../i18n';

/** After a failed page: not again at once (scrolling fires many events). */
const RETRY = 3000;

type Hold = (c: Card, el: HTMLElement) => void;

/** How much of a film was watched, along the bottom of its poster, wherever it is shown. */
function paintStrip(poster: HTMLElement) {
  const part = filmPart(Number(poster.dataset.strip));
  if (String(part) === poster.dataset.part) return;
  poster.dataset.part = String(part);
  poster.querySelector('.strip')?.remove();
  if (part)
    poster.appendChild(
      h('div', { class: 'strip' + (part === 1 ? ' full' : '') }, h('i', { style: `width:${Math.max(3, Math.round(part * 100))}%` })),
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

export function cardEl(c: Card, hold?: Hold): HTMLElement {
  const poster = h(
    'div',
    { class: 'poster' },
    c.poster
      ? h('img', { src: img(c.poster, 'w342'), loading: 'lazy', alt: '' })
      : h('div', { class: 'noposter' }, c.title),
    c.vote ? h('div', { class: 'vote' }, c.vote.toFixed(1)) : null,
    c.type === 'tv' && !c.mark ? h('div', { class: 'badge-tv' }, t('Серіал')) : null,
    c.mark ? h('div', { class: 'badge-new ' + c.mark.kind }, c.mark.text) : null,
  );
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
  return hold ? onHold(el, () => hold(c, el)) : el;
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
 * `all`: the row gets «Всі» (beside the title and a tile at its end) and shows
 * only a few pages itself — the rest is on the screen it opens.
 */
export function rowEl(title: string, initial: Card[], row?: Row, all?: () => void): HTMLElement {
  const track = h('div', { class: 'row-track' });
  const tile = all ? allTile(all) : null;
  const maxPage = all ? 3 : 10;
  let page = 1;
  let loading = false;
  let done = false;
  let failedAt = 0;
  const seen = new Set<string>();

  const add = (list: Card[]) => {
    const fresh = list.filter((c) => {
      const k = c.type + c.id;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const els = fresh.map((c) => cardEl(c, row?.hold));
    if (tile) els.forEach((el) => track.insertBefore(el, tile));
    else append(track, els);
    return fresh.length;
  };
  if (tile) track.appendChild(tile);
  add(initial);

  const scroller = h('div', { class: 'row-scroll' }, track);

  const loadMore = async () => {
    if (!row || loading || done || Date.now() - failedAt < RETRY) return;
    loading = true;
    try {
      const more = await row.load(++page);
      if (!add(more) || page >= maxPage) done = true;
    } catch {
      // one lost request must not end the row: the next move or scroll near its end asks again
      page--;
      failedAt = Date.now();
    }
    loading = false;
  };

  if (row) {
    // remote / keyboard: focus reached one of the last 5 cards
    track.addEventListener('focusin', (e) => {
      const idx = Array.prototype.indexOf.call(track.children, e.target);
      if (idx >= track.children.length - 5) loadMore();
    });
    // touch / trackpad: scrolled close to the end of the row
    scroller.addEventListener(
      'scroll',
      () => {
        if (scroller.scrollLeft + scroller.clientWidth > scroller.scrollWidth - scroller.clientWidth) loadMore();
      },
      { passive: true },
    );
  }

  // the button beside the title, also for the remote: "left" from the row's first card gets there,
  // up / down never stop on it (nav.ts), so it costs no extra press between rows
  const head = all
    ? h(
        'div',
        { class: 'row-head' },
        h('h2', null, title),
        h('button', { f: true, class: 'row-all', onclick: all }, t('Всі ›')),
      )
    : h('h2', null, title);
  return h('section', { class: 'row' }, head, scroller);
}

export function gridEl(list: Card[], hold?: Hold): HTMLElement {
  return h('div', { class: 'grid' }, list.map((c) => cardEl(c, hold)));
}
