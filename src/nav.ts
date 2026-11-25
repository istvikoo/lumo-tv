// Spatial navigation for a TV remote (D-pad).
// Every element with class "f" is a focus target; the next target is picked
// geometrically: nearest "band" (row/column) first, then nearest on the cross axis.

export type Dir = 'left' | 'right' | 'up' | 'down';

export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.f')).filter(
    (e) => e.offsetParent !== null && !(e as HTMLButtonElement).disabled,
  );
}

export function focusFirst(root: HTMLElement) {
  const list = focusables(root);
  // Prefer the content area over the side menu
  const pick =
    root.querySelector<HTMLElement>('[data-autofocus].f') ||
    list.find((e) => !e.classList.contains('menu-item')) ||
    list[0];
  if (pick) focusEl(pick);
}

let marked: HTMLElement | null = null;

/** Highlight via class: :focus is unreliable when the window itself lacks focus. */
export function mark(el: HTMLElement | null) {
  if (marked && marked !== el) marked.classList.remove('focused');
  marked = el && el.classList.contains('f') ? el : null;
  marked?.classList.add('focused');
  document.querySelectorAll('.menu').forEach((m) => m.classList.toggle('open', !!el && m.contains(el)));
}

export function focusEl(el: HTMLElement) {
  el.focus({ preventScroll: true });
  mark(el);
  ensureVisible(el);
}

export function move(root: HTMLElement, dir: Dir): boolean {
  const cur = document.activeElement as HTMLElement | null;
  const list = focusables(root);
  if (!cur || !root.contains(cur) || !cur.classList.contains('f')) {
    if (list[0]) focusFirst(root);
    return true;
  }
  const a = cur.getBoundingClientRect();
  const horizontal = dir === 'left' || dir === 'right';

  type Cand = { el: HTMLElement; main: number; cross: number; overlap: boolean };
  const cands: Cand[] = [];
  const inMenu = cur.classList.contains('menu-item');
  for (const el of list) {
    if (el === cur) continue;
    // up/down never cross between the side menu and the content: at the last
    // row "down" must stop, not jump into the menu (the menu is entered with "left")
    if (!horizontal && el.classList.contains('menu-item') !== inMenu) continue;
    const b = el.getBoundingClientRect();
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
  if (!cands.length) return false;

  let pool = cands;
  if (horizontal) {
    // stay in the same row if possible
    const same = cands.filter((c) => c.overlap);
    if (same.length) pool = same;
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
  focusEl(target);
  return true;
}

/** Scroll every scrollable ancestor so the element is fully visible (with margin). */
export function ensureVisible(el: HTMLElement) {
  let p = el.parentElement;
  while (p && p !== document.body) {
    const st = getComputedStyle(p);
    const r = el.getBoundingClientRect();
    const pr = p.getBoundingClientRect();
    if (/(auto|scroll|hidden)/.test(st.overflowX) && p.scrollWidth > p.clientWidth) {
      const m = Math.min(pr.width * 0.08, 80);
      if (r.left < pr.left + m) p.scrollLeft -= pr.left + m - r.left;
      else if (r.right > pr.right - m) p.scrollLeft += r.right - (pr.right - m);
    }
    if (/(auto|scroll|hidden)/.test(st.overflowY) && p.scrollHeight > p.clientHeight) {
      const m = Math.min(pr.height * 0.15, 140);
      if (r.top < pr.top + m) p.scrollTop -= pr.top + m - r.top;
      else if (r.bottom > pr.bottom - m) p.scrollTop += r.bottom - (pr.bottom - m);
    }
    p = p.parentElement;
  }
}
