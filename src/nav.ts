// Spatial navigation for a TV remote (D-pad).
// Every element with class "f" is a focus target; the next target is picked
// geometrically: nearest "band" (row/column) first, then nearest on the cross axis.

import { tintFocus } from './tint';
import { isTouch } from './platforms/detect';

export type Dir = 'left' | 'right' | 'up' | 'down';

export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.f')).filter(
    (e) => e.offsetParent !== null && !(e as HTMLButtonElement).disabled,
  );
}

export function focusFirst(root: HTMLElement, allowLoadingMenu = false) {
  const list = focusables(root);
  // Prefer the content area over the side menu
  const pick =
    root.querySelector<HTMLElement>('[data-autofocus].f') ||
    list.find((e) => !e.classList.contains('menu-item') && !e.classList.contains('row-all')) || // a card, not the title of a row
    list.find((e) => e.classList.contains('active')) ||
    list[0];
  // Wait for contentReady rather than opening the drawer while a section loads.
  if (!allowLoadingMenu && pick?.matches('.menu-item') && root.querySelector('.catalog-skeleton, .loader')) return;
  if (pick) restEl(pick);
}

let marked: HTMLElement | null = null;
/** The remote: the card the menu was opened from, "right" goes back to it (its row is in the middle, not beside the menu item). */
let fromRows: HTMLElement | null = null;

/** A finger needs no focus frame. Keys bring it back: a keyboard, or a TV box taken for a phone. */
let keys = false;
const finger = () => !keys && isTouch();
export function usingKeys(on: boolean) {
  if (keys === on) return;
  keys = on;
  marked?.classList.toggle('focused', !finger());
}

/** Highlight via class: :focus is unreliable when the window itself lacks focus. */
export function mark(el: HTMLElement | null) {
  // focus() also fires focusin synchronously.
  if (marked && marked === el) return;
  const before = marked;
  if (marked && marked !== el) marked.classList.remove('focused');
  marked = el && el.classList.contains('f') ? el : null;
  if (marked !== before) tintFocus(marked);
  if (marked && !marked.matches('.menu-item')) fromRows = marked.matches('.m-remote .rows .row-track > .f, .m-remote .grid-in > .grid > .f') ? marked : null;
  if (!finger()) marked?.classList.add('focused');
  if (marked && before?.matches('.card-lead') && before.closest('.screen')?.contains(marked)) dropLead(before);
  if (marked && before?.parentElement !== marked.parentElement) light(marked);
  if (marked) lightGrid(marked);
  if (before?.matches('.card') && marked?.matches('.card')) return;
  if (isTouch()) return; // the menu does not open there
  document.querySelectorAll('.menu').forEach((m) => m.classList.toggle('open', !!el && m.contains(el)));
}

let lit: Element | null = null;
/** The row with the focus: the others are dimmed (styles.css). A dialog over them changes nothing, the open menu dims them all. */
function light(el: HTMLElement) {
  if (!el.closest('.rows, .menu')) return;
  const row = el.closest('.rows-in > .row');
  if (row !== lit) lit?.classList.remove('lit');
  (row || lit)?.parentElement?.classList.toggle('dim', !!row);
  row?.classList.add('lit');
  lit = row;
}

/** The posters in the row of this one and in up to `most` rows on either side. */
function around(el: HTMLElement, most: number): HTMLElement[] {
  const list = [el];
  for (const side of ['previousElementSibling', 'nextElementSibling'] as const) {
    let top = el.offsetTop;
    let away = 0;
    for (let x = el[side] as HTMLElement | null; x; x = x[side] as HTMLElement | null) {
      if (x.offsetTop !== top) {
        if (++away > most) break;
        top = x.offsetTop;
      }
      list.push(x);
    }
  }
  return list;
}

const litIn = new WeakMap<Element, HTMLElement[]>();
/** Posters of a grid that are layers of their own now. */
const nearIn = new WeakMap<Element, Set<HTMLElement>>();
let later = 0;

/** The same for a page of posters («Всі», Закладки, Історія). Its rows are not elements, so by the place of each poster. */
function lightGrid(el: HTMLElement) {
  if (!document.documentElement.matches('.m-remote:not(.economy)')) return;
  const page = el.closest('.grid-page') || el.closest('.menu')?.parentElement?.querySelector('.grid-page');
  const grid = page?.querySelector('.grid-in > .grid');
  if (!grid) return;
  const inside = el.parentElement === grid; // otherwise the menu or a button below: no row has the focus, the layers stay
  const row = inside ? around(el, 0) : [];
  litIn.get(grid)?.forEach((x) => { if (!row.includes(x)) x.classList.remove('lit'); });
  row.forEach((x) => x.classList.add('lit'));
  litIn.set(grid, row);
  grid.classList.add('dim');
  if (!inside) return;
  // Layers made in the middle of a movement cost frames on a Mi TV. So then only what is missing
  // right beside the focus, and when nothing moves a reserve for quick presses, row by row; those far away are dropped last.
  clearTimeout(later);
  const has = nearIn.get(grid) || new Set<HTMLElement>();
  nearIn.set(grid, has);
  const make = (most: number) => around(el, most).forEach((x) => {
    if (has.has(x)) return;
    has.add(x);
    x.classList.add('near');
  });
  make(2);
  let most = 3;
  const more = () => {
    if (marked !== el) return;
    if (most <= 5) {
      make(most++);
      later = window.setTimeout(more, 60);
      return;
    }
    const keep = new Set(around(el, 7));
    has.forEach((x) => {
      if (keep.has(x)) return;
      has.delete(x);
      x.classList.remove('near');
    });
  };
  later = window.setTimeout(more, 500);
}

/** Inside a grid the next poster is among the neighbours: no need to measure all of them (there may be a thousand). */
function besideInGrid(cur: HTMLElement, dir: Dir): HTMLElement | null {
  const side = dir === 'left' || dir === 'up' ? 'previousElementSibling' : 'nextElementSibling';
  const top = cur.offsetTop;
  let x = cur[side] as HTMLElement | null;
  if (dir === 'left' || dir === 'right') return x && x.offsetTop === top ? x : null;
  while (x && x.offsetTop === top) x = x[side] as HTMLElement | null;
  if (!x) return null;
  const away = (c: HTMLElement) => Math.abs(c.offsetLeft - cur.offsetLeft);
  let best = x;
  for (const at = x.offsetTop; x && x.offsetTop === at; x = x[side] as HTMLElement | null) if (away(x) < away(best)) best = x;
  return best;
}

/** Posters came to the grid or left it, or it was drawn anew: the row with the focus may have others now. */
export function relight() {
  if (marked) lightGrid(marked);
}

/** `smooth`: glide to the element (moving with the remote); otherwise it is there at once. */
export function focusEl(el: HTMLElement, smooth = false) {
  ensureVisible(el, smooth); // first: measuring after the changes below would cost a second layout
  el.focus({ preventScroll: true });
  mark(el);
}

/** Focus that comes by itself (a new screen, Back): under a finger the page must not move. */
export function restEl(el: HTMLElement) {
  if (!finger()) ensureVisible(el, false, true);
  el.focus({ preventScroll: true });
  mark(el);
}

/** Keys come faster than a row takes to move: the movement must not fall behind the focus. */
let quick = false;
let lastMove = -Infinity;

export function move(root: HTMLElement, dir: Dir, repeat = false): boolean {
  const now = performance.now();
  quick = now - lastMove < 300;
  lastMove = now;
  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !root.contains(cur) || !cur.classList.contains('f')) {
    focusFirst(root, dir === 'left' && !repeat);
    return true;
  }
  if (dir === 'up' && looked?.el === cur && looked.p.scrollTop > looked.top) {
    scrollTo(looked.p, 'scrollTop', looked.top, true); // back to where "down" scrolled from
    looked = null;
    return true;
  }
  if (cur.matches('.grid-in > .grid > .card')) {
    const next = besideInGrid(cur, dir);
    if (next) {
      focusEl(next, true);
      return true;
    }
  }
  // The track is a single flex row. A neighbour needs no screen-wide geometry scan.
  if ((dir === 'left' || dir === 'right') && cur.matches('.row-track > .card')) {
    const beside = (el: Element) => (dir === 'left' ? el.previousElementSibling : el.nextElementSibling);
    let next = beside(cur);
    if (next?.matches('.row-split')) next = beside(next);
    if (next instanceof HTMLElement && next.matches('.card.f:not(:disabled)') && next.offsetParent !== null) {
      // Horizontal moves in catalog rows cannot change the vertical target.
      const scroller = next.closest<HTMLElement>('.rows .row > .row-scroll');
      if (scroller) {
        revealHorizontal(scroller, next, next.getBoundingClientRect(), scroller.getBoundingClientRect(), true);
        next.focus({ preventScroll: true });
        mark(next);
      } else focusEl(next, true);
      return true;
    }
  }
  if (dir === 'down' && cur.matches('.rows .row .row-track > .card')) {
    const next = cur.closest('.row')?.nextElementSibling;
    // Leave retry buttons and non-catalog layouts to spatial navigation.
    if (next?.matches('.row:not(.row-failed)')) {
      const target = nearestCard(next, cur);
      if (target) {
        focusEl(target, true);
        return true;
      }
    }
  }
  // a title's page with its posters raised (ensureVisible): they cover what is still laid out around them
  const raised = cur.closest('.in-rows > .details-rows');
  if (raised) {
    const head = root.querySelector<HTMLElement>('.details-head');
    if (dir !== 'up' || !head) return false;
    const to = leftHead?.isConnected && head.contains(leftHead) ? leftHead : focusables(head).pop();
    if (to) focusEl(to, true);
    return !!to;
  }
  // At the start of a carousel only a new press can enter the menu.
  if (dir === 'left' && cur.matches('.row-track > .card:first-child')) {
    const all = cur.matches('.m-remote .rows .card:not(.card-lead)') && cur.parentElement!.querySelector<HTMLElement>(':scope > .card-all');
    if (all) {
      if (!repeat) showLead(cur, all);
      return true;
    }
    const menu = root.querySelector<HTMLElement>('.menu-item.active');
    if (menu && menu.offsetParent !== null) {
      if (!repeat) focusEl(menu, true);
      return true;
    }
  }
  const horizontal = dir === 'left' || dir === 'right';

  // a TV: seasons | episodes, two strips side by side. What is scrolled away in one lies under the other, so by order, not by place
  const strip = horizontal && cur.closest('.wide .eps-strip');
  if (strip) {
    const beside = (x: Element) => (dir === 'left' ? x.previousElementSibling : x.nextElementSibling);
    const next = beside(cur);
    const other = beside(strip);
    const to = next?.matches('.f') ? (next as HTMLElement) : other?.querySelector<HTMLElement>('.f.active') || other?.querySelector<HTMLElement>('.f');
    if (to) focusEl(to, true);
    return !!to;
  }

  const all = rowAll(cur, dir);
  if (all) {
    focusEl(all, true);
    return true;
  }
  const list = focusables(root);
  const a = cur.getBoundingClientRect();
  if (dir === 'right' && cur.classList.contains('menu-item')) {
    const to = fromRows?.isConnected && root.contains(fromRows) ? fromRows : besideMenu(cur, list);
    if (to) focusEl(to, true);
    return !!to;
  }

  // from one column to a neighbour that asks for it (`data-enter-active="all"`): its active item, whatever
  // the height (Settings: "left" from any row → the open section, never the side menu below it)
  const ownColumn = horizontal ? cur.closest<HTMLElement>('[data-nav-column]') : null;
  if (ownColumn?.parentElement) {
    for (const sib of Array.from(ownColumn.parentElement.children) as HTMLElement[]) {
      if (sib === ownColumn || !sib.matches('[data-nav-column][data-enter-active="all"]')) continue;
      const r = sib.getBoundingClientRect();
      if ((dir === 'left' && r.right <= a.left) || (dir === 'right' && r.left >= a.right)) {
        const t = sib.querySelector<HTMLElement>('.f.active') || sib.querySelector<HTMLElement>('.f');
        if (t) {
          focusEl(t, true);
          return true;
        }
      }
    }
  }

  type Cand = { el: HTMLElement; main: number; cross: number; overlap: boolean };
  const cands: Cand[] = [];
  const inMenu = cur.classList.contains('menu-item');
  // a column that keeps up / down inside itself (`data-nav-column`: the two panes of Settings)
  const column = horizontal ? null : cur.closest<HTMLElement>('[data-nav-column]');
  for (const el of list) {
    if (el === cur) continue;
    if (column && !column.contains(el)) continue;
    // up/down never cross between the side menu and the content: at the last
    // row "down" must stop, not jump into the menu (the menu is entered with "left")
    const candidateMenu = el.classList.contains('menu-item');
    if (!horizontal && candidateMenu !== inMenu) continue;
    if (!inMenu && candidateMenu && (dir !== 'left' || repeat)) continue;
    const b = el.getBoundingClientRect();
    // a row's title: only its own row gets there (see rowAll)
    if (!horizontal && el.classList.contains('row-all')) continue;
    let main: number;
    switch (dir) {
      case 'right':
        if (b.left + b.width / 2 <= a.left + a.width / 2 + 1 || b.left < a.right - a.width / 2) continue;
        main = Math.max(0, b.left - a.right);
        break;
      case 'left':
        if (b.left + b.width / 2 >= a.left + a.width / 2 - 1 || b.right > a.left + a.width / 2) continue;
        main = Math.max(0, a.left - b.right);
        break;
      case 'down':
        if (b.top + b.height / 2 <= a.top + a.height / 2 + 1 || b.top < a.bottom - a.height / 2) continue;
        main = Math.max(0, b.top - a.bottom);
        break;
      default:
        if (b.top + b.height / 2 >= a.top + a.height / 2 - 1 || b.bottom > a.top + a.height / 2) continue;
        main = Math.max(0, a.top - b.bottom);
    }
    const cross = horizontal
      ? Math.abs(b.top + b.height / 2 - (a.top + a.height / 2))
      : Math.abs(b.left + b.width / 2 - (a.left + a.width / 2));
    const overlap = horizontal ? b.top < a.bottom && b.bottom > a.top : b.left < a.right && b.right > a.left;
    cands.push({ el, main, cross, overlap });
  }
  if (!cands.length) {
    // the posters of a title's page may still be on their way down
    const row = dir === 'down' && cur.closest('.details-head') && root.querySelector('.details-rows > .row');
    const card = row && nearestCard(row, cur);
    if (card) {
      focusEl(card, true);
      return true;
    }
    // nothing to focus there, but there may be something to see
    if (dir === 'up') scrollUp(cur);
    if (dir === 'down') scrollDown(cur);
    return false;
  }

  let pool = cands;
  if (horizontal) {
    // stay in the same row; only the side menu may be at another height. At the end of a row
    // stop: the nearest thing elsewhere can be far down the page (seasons → recommendations)
    const same = cands.filter((c) => c.overlap);
    pool = same.length ? same : cands.filter((c) => c.el.classList.contains('menu-item') !== inMenu);
    if (!pool.length) return false;
  }
  // nearest band, then nearest on cross axis
  const minMain = Math.min(...pool.map((c) => c.main));
  const tol = (horizontal ? a.width : a.height) * 0.6;
  const band = pool.filter((c) => c.main <= minMain + tol);
  band.sort((x, y) => x.cross - y.cross || x.main - y.main);
  let target = band[0].el;
  // entering the side menu → land on the active section
  if (target.classList.contains('menu-item') && !cur.classList.contains('menu-item')) {
    target = root.querySelector<HTMLElement>('.menu-item.active') || target;
  }
  // up / down into a group that asks for it (seasons) → its active chip, not the nearest one;
  // `data-enter-active="all"`: from the side as well (the sections of Settings)
  const group = target.closest<HTMLElement>('[data-enter-active]');
  if (group && !group.contains(cur) && (!horizontal || group.dataset.enterActive === 'all'))
    target = group.querySelector<HTMLElement>('.f.active') || target;
  // from above or below: the episode to watch, the seasons are on its left
  const eps = target.closest('.wide .eps');
  if (eps && !eps.contains(cur)) target = eps.querySelector<HTMLElement>('.ep-btn.active') || eps.querySelector<HTMLElement>('.ep-btn') || target;
  focusEl(target, true);
  return true;
}

/** The remote, "left" from a row's first card: the tile «Всі» comes in before it, one more "left" opens the menu. */
function showLead(first: HTMLElement, all: HTMLElement) {
  const lead = all.cloneNode(true) as HTMLElement;
  lead.classList.add('card-lead');
  lead.onclick = () => all.click();
  first.before(lead);
  focusEl(lead, true);
  slide(first.parentElement!, lead.offsetLeft - first.offsetLeft);
}

/** The focus went elsewhere on the same screen (a list opened from the tile comes back to it). */
function dropLead(lead: HTMLElement) {
  const first = lead.nextElementSibling as HTMLElement;
  const width = first.offsetLeft - lead.offsetLeft;
  if (fromRows === lead) fromRows = first;
  lead.remove();
  slide(first.parentElement!, width);
}

/** The card "up" came from, to go back there with "down". */
let cameFrom: HTMLElement | null = null;

/**
 * "Up" from a card: the card above, one press per row, the same as "down" (the user asked). Only the
 * topmost row, with nothing above, goes to its title, which opens the whole row; "down" goes back to
 * the card it came from, "right" to the first card. Other rows are opened with the tile at their end.
 */
function rowAll(cur: HTMLElement, dir: Dir): HTMLElement | null {
  const row = cur.closest('.row');
  const first = row?.querySelector<HTMLElement>('.row-track > .f');
  if (!row || !first) return null;
  if (cur.classList.contains('row-all')) {
    if (dir === 'right') return first;
    const from = cameFrom && cameFrom.isConnected && row.contains(cameFrom) ? cameFrom : first;
    if (dir === 'down') return from;
    if (dir === 'up') return sameColumn(row, from);
    return null;
  }
  const button = row.querySelector<HTMLElement>('.row-all');
  if (!button || !cur.closest('.row-track') || button.offsetParent === null) return null;
  if (dir === 'up') {
    const above = row.previousElementSibling;
    if (above?.matches('.row-failed')) return null; // its retry button
    const card = above?.matches('.row') ? nearestCard(above, cur) : null;
    if (card) return card;
    cameFrom = cur;
    return button;
  }
  return null;
}

/** "Up" from the title: the row above, in the column the user came from (not its first card). */
function sameColumn(row: Element, from: HTMLElement): HTMLElement | null {
  let above = row.previousElementSibling;
  while (above && !above.querySelector('.row-track > .f')) above = above.previousElementSibling;
  return above ? nearestCard(above, from) : null;
}

/** A horizontal track is ordered by center X even during a centered zoom. */
function nearestCard(row: Element, from: HTMLElement): HTMLElement | null {
  const track = row.querySelector<HTMLElement>('.row-track');
  if (!track?.children.length || track.offsetParent === null) return null;
  const cards = track.children;
  const center = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.left + r.width / 2;
  };
  const x = center(from);
  let lo = 0, hi = cards.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (center(cards[mid]) < x) lo = mid + 1;
    else hi = mid;
  }
  if (lo && Math.abs(center(cards[lo - 1]) - x) <= Math.abs(center(cards[lo]) - x)) lo--;
  return cards[lo] as HTMLElement;
}

/**
 * From the menu into the content: what is straight to the right or nearest to that height, and
 * only of what is on the screen now; in a row, the first one from the left. The usual rules
 * don't fit: the open menu covers the first cards.
 */
function besideMenu(cur: HTMLElement, list: HTMLElement[]): HTMLElement | null {
  // a column of sections (Settings): its open one, wherever the menu item is
  const sections = list.find((el) => el.closest('[data-nav-column][data-enter-active="all"]') && el.classList.contains('active'));
  if (sections) return sections;
  const a = cur.getBoundingClientRect();
  const y = a.top + a.height / 2;
  const all = list
    .filter((el) => !el.classList.contains('menu-item'))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { el, r, away: Math.max(0, r.top - y, y - r.bottom) };
    });
  if (!all.length) return null;
  const edge = all[0].el.closest('.content')?.getBoundingClientRect().left ?? 0;
  const middle = (r: DOMRect) => r.top + r.height / 2;
  // not scrolled away to the left, above or below
  const inside = all.filter((x) => x.r.left >= edge - 1 && x.r.left < innerWidth);
  const shown = inside.filter((x) => middle(x.r) > 0 && middle(x.r) < innerHeight);
  const pool = shown.length ? shown : inside.length ? inside : all;
  const best = pool.reduce((x, z) => (z.away < x.away ? z : x));
  return pool
    .filter((x) => x.r.top < best.r.bottom && x.r.bottom > best.r.top)
    .reduce((x, z) => (z.r.left < x.r.left - 1 || (Math.abs(z.r.left - x.r.left) <= 1 && z.away < x.away) ? z : x)).el;
}

/** "Up" on the topmost element: scroll the page itself. */
function scrollUp(el: HTMLElement) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p.scrollTop > 0 && /(auto|scroll|hidden)/.test(getComputedStyle(p).overflowY)) {
      scrollTo(p, 'scrollTop', goal(p, 'scrollTop') - p.clientHeight * 0.6, true);
      return;
    }
  }
}

let looked: { el: HTMLElement; p: HTMLElement; top: number } | null = null;

/** "Down" on the last element: the text below it (Settings → Про Lumo has nothing to focus at all). */
function scrollDown(el: HTMLElement) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const top = goal(p, 'scrollTop');
    // a few pixels are only the margin of an enlarged card
    if (p.scrollHeight - p.clientHeight - top > 24 && /(auto|scroll|hidden)/.test(getComputedStyle(p).overflowY)) {
      if (looked?.el !== el || looked.p !== p) looked = { el, p, top };
      scrollTo(p, 'scrollTop', top + p.clientHeight * 0.6, true);
      return;
    }
  }
}

/* ---------- scrolling ---------- */

type Axis = 'scrollTop' | 'scrollLeft';
interface Glide {
  to: number;
  pos: number; // exact: the browser may round what is set
  seen: number; // what the browser made of it
}
const glides: Record<Axis, Map<HTMLElement, Glide>> = { scrollTop: new Map(), scrollLeft: new Map() };
const GLIDE_MS = 75; // time constant: about 95 % of the way in 3 × this
let frame = 0;
let lastFrame = 0;

/** Where the element is going to be scrolled to (or is, if it stands still). */
const goal = (p: HTMLElement, axis: Axis) => glides[axis].get(p)?.to ?? p[axis];

const noMotion = () =>
  document.documentElement.classList.contains('economy') ||
  (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
const still = () => isTouch() || noMotion();

/** Screens and rows move for the eye: the remote, not the economy mode. */
export const gliding = () => document.documentElement.classList.contains('m-remote') && !still();
/** Opening a title and Back (ui/fly.ts): on a computer too, with a mouse as well, and on a phone. */
export const flying = () => document.documentElement.matches('.m-remote, .m-touch, .p-desktop') && !noMotion();

function scrollTo(p: HTMLElement, axis: Axis, to: number, smooth: boolean) {
  const max = axis === 'scrollTop' ? p.scrollHeight - p.clientHeight : p.scrollWidth - p.clientWidth;
  to = Math.max(0, Math.min(max, to));
  const map = glides[axis];
  if (!smooth || still()) {
    map.delete(p);
    p[axis] = to;
    return;
  }
  const g = map.get(p);
  // a new target while moving: just turn there, so holding a key gives one even movement
  if (g) g.to = to;
  else map.set(p, { to, pos: p[axis], seen: p[axis] });
  if (frame) return;
  lastFrame = performance.now();
  frame = requestAnimationFrame(step);
}

function step(now: number) {
  const dt = Math.max(0, Math.min(50, now - lastFrame));
  lastFrame = now;
  let moving = false;
  for (const axis of ['scrollTop', 'scrollLeft'] as Axis[]) {
    glides[axis].forEach((g, p) => {
      // gone, or scrolled by somebody else (wheel, a redraw): leave it alone
      if (!p.isConnected || Math.abs(p[axis] - g.seen) > 2) return void glides[axis].delete(p);
      g.pos += (g.to - g.pos) * (1 - Math.exp(-dt / GLIDE_MS));
      if (Math.abs(g.to - g.pos) < 0.5) {
        p[axis] = g.to;
        glides[axis].delete(p);
        return;
      }
      p[axis] = g.pos;
      g.seen = p[axis];
      moving = true;
    });
  }
  frame = moving ? requestAnimationFrame(step) : 0;
}

/* Rows and pages of posters with the remote: the scroller is at its new place at once, and what is inside it, a ready layer, catches up.
   Everything that reads scrollTop / scrollLeft sees where it is going to be. */
const lifts = new WeakMap<HTMLElement, Animation>();

/** How far the layer still is from its place. */
function liftOff(inner: HTMLElement | null, axis: Axis): number {
  if (!inner || lifts.get(inner)?.playState !== 'running') return 0;
  const m = /matrix\(([^)]*)\)/.exec(getComputedStyle(inner).transform);
  return m ? parseFloat(m[1].split(',')[axis === 'scrollTop' ? 5 : 4]) : 0;
}

function lift(p: HTMLElement, inner: HTMLElement, axis: Axis, to: number, off: number) {
  const from = p[axis];
  glides[axis].delete(p);
  if (Math.abs(to - from) < 1) return;
  const run = lifts.get(inner);
  if (off && run) {
    // where it is going to be seen when the new movement starts; what is on the screen is ahead of this thread
    run.currentTime = performance.now() - Number(run.startTime ?? performance.now()) + 30;
    off = liftOff(inner, axis);
  }
  run?.cancel(); // before the scroll: a shifted layer would make the scroller longer
  p[axis] = to;
  let shift = off + p[axis] - from;
  if (quick) {
    const most = (axis === 'scrollTop' ? p.clientHeight : p.clientWidth) * 0.6; // the focus stays on the screen
    shift = Math.max(-most, Math.min(most, shift));
  }
  const at = (px: number) => ({ transform: axis === 'scrollTop' ? `translateY(${px}px)` : `translateX(${px}px)` });
  lifts.set(
    inner,
    inner.animate(
      [at(shift), at(0)],
      // in a hurry: at once and shorter, without a gentle start for every row
      quick ? { duration: 240, easing: 'cubic-bezier(.33,1,.68,1)' }
        : { duration: 450, easing: off ? 'cubic-bezier(.15,.6,.2,1)' : 'cubic-bezier(.35,0,.1,1)' },
    ),
  );
}

/** The cards of a row have just moved by `-px`: let them be seen moving. */
function slide(track: HTMLElement, px: number) {
  const from = px + liftOff(track, 'scrollLeft');
  lifts.get(track)?.cancel();
  if (gliding())
    lifts.set(track, track.animate([{ transform: `translateX(${from}px)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.33,1,.68,1)' }));
}

/** Is there anything to focus above? Usually the very first element answers that. */
function anyAbove(p: HTMLElement, el: HTMLElement, top: number): boolean {
  const list = p.getElementsByClassName('f');
  for (let i = 0; i < list.length; i++) {
    const x = list[i] as HTMLElement;
    if (x !== el && x.offsetParent !== null && x.getBoundingClientRect().bottom <= top) return true;
  }
  return false;
}

export function scrollRowTo(row: HTMLElement, left: number, smooth: boolean) {
  scrollTo(row, 'scrollLeft', left, smooth);
}

/** Native scrolling takes over: a glide would pull small trackpad steps back. */
export function stopRowGlide(row: HTMLElement) {
  glides.scrollLeft.delete(row);
}

type Span = Pick<DOMRect, 'left' | 'width'>;

/** The remote: a row (of episodes too) stands still while the card is on the screen, then a whole screen of cards comes in one go. */
function turnPage(p: HTMLElement, el: HTMLElement, r: Span, pr: Span, smooth: boolean) {
  const track = el.parentElement!;
  const off = liftOff(track, 'scrollLeft');
  const left = r.left - pr.left - off; // on the screen, when the row stands still
  if (left >= -1 && left + r.width <= pr.width + 1) return;
  const edge = parseFloat(getComputedStyle(p).paddingLeft);
  let first = el; // the card that will be the first one from the left
  if (left < 0) {
    for (let x = el.previousElementSibling as HTMLElement | null; x; x = x.previousElementSibling as HTMLElement | null) {
      if (edge + el.offsetLeft + el.offsetWidth - x.offsetLeft > pr.width) break;
      if (x.matches('.f')) first = x;
    }
  }
  const to = Math.max(0, p.scrollLeft + left - (el.offsetLeft - first.offsetLeft) - edge);
  if (smooth && !still()) lift(p, track, 'scrollLeft', to, off);
  else {
    lifts.get(track)?.cancel();
    p.scrollLeft = to;
  }
}

function revealHorizontal(p: HTMLElement, el: HTMLElement, r: Span, pr: Span, smooth: boolean) {
  if (el.matches('.m-remote .row-track > *, .m-remote .wide .eps-strip > * > .f')) return turnPage(p, el, r, pr, smooth);
  const m = Math.min(pr.width * 0.08, 80);
  const left = r.left - pr.left + p.scrollLeft;
  const from = goal(p, 'scrollLeft');
  let to = from;
  if (left - to < m) to = left - m;
  else if (left + r.width - to > pr.width - m) to = left + r.width - (pr.width - m);
  if (to !== from) scrollRowTo(p, to, smooth);
}

/** What was in focus on a title's page before its posters: "up" goes back there. */
let leftHead: HTMLElement | null = null;

/** Where the mouse has moved a raised row to keep the poster under it, and from where. */
let nudged: { row: HTMLElement; from: number; to: number } | null = null;

/** A title's page: its posters rise to the middle and grow, the rest fades out. Only a class and an offset
    change here, the movement is the compositor's (styles.css); the page itself is not scrolled.
    With the mouse the poster under it stays under it: otherwise the row would run away from the pointer. */
export function raiseRows(page: HTMLElement, rows: HTMLElement, mouse?: { card: HTMLElement; x: number; y: number }) {
  const top = goal(page, 'scrollTop');
  let y = top + (page.clientHeight - rows.offsetHeight) / 2 - rows.offsetTop;
  if (mouse) {
    const box = page.getBoundingClientRect();
    const now = rows.getBoundingClientRect();
    const card = mouse.card.getBoundingClientRect();
    const scale = now.width / rows.offsetWidth; // it may be moving right now
    const full = (px: number) => px / scale;
    // vertically: as near to the middle as the pointer on the poster allows, with room to move on without leaving it
    const at = mouse.y - box.top + top - rows.offsetTop;
    const room = (px: number) => Math.min(full(px), full(card.height) / 4);
    y = Math.max(at - full(card.bottom - now.top) + room(card.bottom - mouse.y), Math.min(at - full(card.top - now.top) - room(mouse.y - card.top), y));
    // sideways the row itself is scrolled, so that its beginning can still be reached
    const row = mouse.card.closest<HTMLElement>('.row-scroll');
    if (row) {
      const shift = box.left + full(mouse.x - now.left) - mouse.x;
      const from = goal(row, 'scrollLeft');
      scrollRowTo(row, row.scrollLeft + shift / (full(row.getBoundingClientRect().width) / row.offsetWidth), true);
      nudged = { row, from, to: goal(row, 'scrollLeft') };
    }
  }
  rows.style.setProperty('--rise', y + 'px');
  const active = document.activeElement as HTMLElement | null;
  if (!page.classList.contains('in-rows') && !rows.contains(active)) leftHead = active;
  page.classList.add('in-rows');
}

/** …and back down. A row that has not been scrolled since then returns to where it was. */
export function lowerRows(page: HTMLElement) {
  if (!page.classList.contains('in-rows')) return;
  page.classList.remove('in-rows');
  if (nudged && page.contains(nudged.row) && Math.abs(goal(nudged.row, 'scrollLeft') - nudged.to) < 2) scrollRowTo(nudged.row, nudged.from, true);
  nudged = null;
}

/** Scroll every scrollable ancestor so the element is fully visible (with margin). */
export function ensureVisible(el: HTMLElement, smooth = false, restoring = false) {
  const r = el.getBoundingClientRect();
  const rows = isTouch() ? null : el.closest<HTMLElement>('.details-scroll > .details-rows');
  if (restoring && el.closest('.p-desktop .in-rows > .details-rows')) return; // Back: the posters are where the mouse left them
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p.matches('.details-scroll') && !isTouch()) {
      if (rows) {
        raiseRows(p, rows);
        continue;
      }
      lowerRows(p);
    }
    const overflowX = p.scrollWidth > p.clientWidth;
    const overflowY = p.scrollHeight > p.clientHeight;
    if (!overflowX && !overflowY) continue;
    const st = getComputedStyle(p);
    const pr = p.getBoundingClientRect();
    // positions inside the scrolled content, so it doesn't matter if it is moving right now
    if (overflowX && /(auto|scroll|hidden)/.test(st.overflowX)) {
      if (rows) {
        // in the row's own pixels, it may be growing right now; a part of it is beyond the edge of the screen
        const s = pr.width / p.offsetWidth || 1;
        const pad = parseFloat(getComputedStyle(rows).paddingLeft);
        const seen = (rows.parentElement!.clientWidth - pad) / (rows.offsetWidth - pad);
        revealHorizontal(p, el, { left: (r.left - pr.left) / s, width: r.width / s }, { left: 0, width: p.offsetWidth * seen }, smooth);
      } else if (!p.matches('.details-scroll, .menu')) revealHorizontal(p, el, r, pr, smooth);
    }
    if (overflowY && /(auto|scroll|hidden)/.test(st.overflowY)) {
      // On Back keep the grid where the viewer left it, even if the poster
      // now falls inside the extra margin used for directional navigation.
      if (restoring && el.matches('.p-desktop .grid > .card') && r.top >= pr.top && r.bottom <= pr.bottom) continue;
      const inner = p.matches('.m-remote .rows, .m-remote .grid-page') ? p.querySelector<HTMLElement>(':scope > .rows-in, :scope > .grid-in') : null;
      const off = liftOff(inner, 'scrollTop');
      const row = inner && smooth && !still() ? el.closest('.rows-in > .row, .grid-in > .grid > .f') : null; // in a grid any poster stands for its row
      if (row) {
        const box = row.getBoundingClientRect();
        const end = inner!.getBoundingClientRect().bottom + parseFloat(st.paddingBottom) - pr.bottom; // how far it is to the end
        const at = p.scrollTop - off;
        lift(p, inner!, 'scrollTop', Math.max(0, Math.min(at + end, at + box.top - pr.top - (pr.height - box.height) / 2)), off);
        continue;
      }
      // a TV has all the episodes of a season on the first screen: no need to move it for a wide margin
      const m = el.closest('.wide > .details-more') ? pr.height * 0.03 : Math.min(pr.height * 0.15, 140);
      const top = r.top - off - pr.top + p.scrollTop;
      const from = goal(p, 'scrollTop');
      let to = from;
      if (top - to < m) to = top - m;
      else if (top + r.height - to > pr.height - m) to = top + r.height - (pr.height - m);
      // the topmost element: also show what is above it (title, poster), as far as it stays visible
      if (to > 0 && !anyAbove(p, el, r.top + 1))
        to = Math.min(to, Math.max(0, top + r.height - (pr.height - m)));
      if (to !== from) scrollTo(p, 'scrollTop', to, smooth);
    }
  }
}
