import { h, loader, errorBox } from '../ui/dom';
import { arriveCards, cardEl } from '../ui/card';
import { isDesktop } from '../platforms';
import { isAni } from '../api/anilist';
import { relight } from '../nav';
import { push, contentReady, current, type Screen } from '../router';
import type { Row } from '../api/tmdb';
import type { Card } from '../store';

const MAX_PAGES = 50;

/**
 * «Всі»: one row of a section (e.g. Фільми → «Популярні») as a grid, more pages as the focus
 * (remote) or the scroll (touch, mouse) nears the end. `first` = what the row already has, shown at once.
 */
export function openAll(row: Row, first: Card[] = []) {
  const grid = h('div', { class: 'grid' });
  const more = h('div', { class: 'all-more' });
  const content = h('div', { class: 'page all-page grid-page' },
    h('div', { class: 'grid-in' }, h('h1', null, row.title), grid, more)); // moved as one layer by nav.ts
  // screens left below: a fast trackpad flick outruns the network (not anime: few requests allowed)
  const edge = isDesktop && !first.some(isAni) ? 3 : 1;
  let closed = false;
  const s: Screen = { el: content, destroy: () => { closed = true; } };
  const seen = new Set<string>();
  let page = 0;
  let loading = false;
  let done = false;
  let next = 0; // s: when the next poster may appear, also of a page that comes meanwhile

  const add = (list: Card[]) => {
    let n = 0;
    for (const c of list) {
      const k = c.type + c.id;
      if (seen.has(k)) continue;
      seen.add(k);
      grid.appendChild(cardEl(c, row.hold));
      n++;
    }
    if (n) relight();
    return n;
  };

  /** the last n posters */
  const arrive = (n: number) => {
    const now = performance.now() / 1000;
    next = now + arriveCards((Array.from(grid.children) as HTMLElement[]).slice(-n), Math.max(0, next - now));
  };

  const loadMore = async () => {
    if (closed || loading || done) return;
    loading = true;
    more.replaceChildren(loader());
    try {
      // a page may bring only cards seen already (the row's own): go on to the next one
      let fresh = 0;
      while (!fresh && !done) {
        const list = await row.load(++page);
        if (closed) return;
        fresh = add(list);
        if (fresh) arrive(fresh);
        if (!list.length || page >= MAX_PAGES) done = true;
      }
      more.replaceChildren();
    } catch (e) {
      if (closed) return;
      page--;
      more.replaceChildren(errorBox(e, () => loadMore()));
      if (!grid.children.length) contentReady(s);
      loading = false;
      return;
    }
    loading = false;
    if (current() === s) {
      if (grid.children.length && !s.touched) contentReady(s);
      // the screen is not full yet (big TV, few cards): there is nothing to scroll, ask for more now
      if (content.scrollHeight <= content.clientHeight + 50) loadMore();
    }
  };

  // remote: the focus is on one of the last rows of the grid
  grid.addEventListener('focusin', (e) => {
    const idx = Array.prototype.indexOf.call(grid.children, e.target);
    const perRow = Math.max(1, Math.round(grid.clientWidth / ((e.target as HTMLElement).offsetWidth || 1)));
    if (idx >= grid.children.length - perRow * 2) loadMore();
  });
  // touch / mouse: scrolled near the bottom
  content.addEventListener(
    'scroll',
    () => {
      if (content.scrollTop + content.clientHeight > content.scrollHeight - content.clientHeight * edge) loadMore();
    },
    { passive: true },
  );

  const own = add(first);
  push(s);
  if (own) arrive(own);
  loadMore();
}
