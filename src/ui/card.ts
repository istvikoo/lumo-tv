import { h, append } from './dom';
import { img, type Row } from '../api/tmdb';
import type { Card } from '../store';
import { openDetails } from '../screens/details';

export function cardEl(c: Card): HTMLElement {
  return h(
    'div',
    { f: true, class: 'card', onclick: () => openDetails(c) },
    h(
      'div',
      { class: 'poster' },
      c.poster
        ? h('img', { src: img(c.poster, 'w342'), loading: 'lazy', alt: '' })
        : h('div', { class: 'noposter' }, c.title),
      c.vote ? h('div', { class: 'vote' }, c.vote.toFixed(1)) : null,
      c.type === 'tv' ? h('div', { class: 'badge-tv' }, 'Серіал') : null,
    ),
    h('div', { class: 'card-title' }, c.title),
    c.note ? h('div', { class: 'card-note' }, c.note) : h('div', { class: 'card-year' }, c.year),
  );
}

/** Horizontal carousel. If `row.load` is given, more pages load as focus nears the end. */
export function rowEl(title: string, initial: Card[], row?: Row): HTMLElement {
  const track = h('div', { class: 'row-track' });
  let page = 1;
  let loading = false;
  let done = false;
  const seen = new Set<string>();

  const add = (list: Card[]) => {
    const fresh = list.filter((c) => {
      const k = c.type + c.id;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    append(track, fresh.map(cardEl));
    return fresh.length;
  };
  add(initial);

  const scroller = h('div', { class: 'row-scroll' }, track);

  const loadMore = async () => {
    if (!row || loading || done) return;
    loading = true;
    try {
      const more = await row.load(++page);
      if (!add(more) || page >= 10) done = true;
    } catch {
      done = true;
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

  const head = h('h2', null, title);
  if (row?.action) head.appendChild(h('span', { f: true, class: 'chip ghost row-action', onclick: row.action.run }, row.action.label));
  return h('section', { class: 'row' }, head, scroller);
}

export function gridEl(list: Card[]): HTMLElement {
  return h('div', { class: 'grid' }, list.map(cardEl));
}

/**
 * Grid that loads further pages: when focus reaches the last row of cards
 * (remote) or the scroll container nears the bottom (touch / trackpad).
 */
export function pagedGridEl(
  first: Card[],
  more: boolean,
  load: (page: number) => Promise<{ list: Card[]; more: boolean }>,
  scrollRoot: HTMLElement,
): HTMLElement {
  const grid = h('div', { class: 'grid' });
  const seen = new Set<string>();
  let page = 1;
  let loading = false;
  let done = !more;
  const add = (list: Card[]) =>
    append(
      grid,
      list
        .filter((c) => {
          const k = c.type + c.id;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .map(cardEl),
    );
  add(first);

  const loadMore = async () => {
    if (loading || done || !grid.isConnected) return;
    loading = true;
    try {
      const r = await load(++page);
      add(r.list);
      done = !r.more || page >= 20;
    } catch {
      done = true;
    }
    loading = false;
  };
  grid.addEventListener('focusin', (e) => {
    const idx = Array.prototype.indexOf.call(grid.children, e.target);
    if (idx >= grid.children.length - 8) loadMore();
  });
  scrollRoot.addEventListener(
    'scroll',
    () => {
      if (scrollRoot.scrollTop + scrollRoot.clientHeight > scrollRoot.scrollHeight - scrollRoot.clientHeight) loadMore();
    },
    { passive: true },
  );
  return grid;
}
