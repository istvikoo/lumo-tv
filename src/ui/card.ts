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

  if (row) {
    track.addEventListener('focusin', async (e) => {
      if (loading || done) return;
      const idx = Array.prototype.indexOf.call(track.children, e.target);
      if (idx < track.children.length - 5) return;
      loading = true;
      try {
        const more = await row.load(++page);
        if (!add(more) || page >= 10) done = true;
      } catch {
        done = true;
      }
      loading = false;
    });
  }

  return h('section', { class: 'row' }, h('h2', null, title), h('div', { class: 'row-scroll' }, track));
}

export function gridEl(list: Card[]): HTMLElement {
  return h('div', { class: 'grid' }, list.map(cardEl));
}
