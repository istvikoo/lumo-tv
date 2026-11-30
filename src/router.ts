import { focusFirst, focusEl } from './nav';

export interface Screen {
  el: HTMLElement;
  lastFocus?: HTMLElement | null;
  /** user already moved focus here: async content must not steal it back */
  touched?: boolean;
  /** a blocking action is running (e.g. adding to TorrServer): only Back works */
  busy?: boolean;
  onShow?(): void;
  /** Back pressed: true = handled here (e.g. an open list was closed) */
  onBack?(): boolean;
  destroy?(): void;
}

const stack: Screen[] = [];
const app = () => document.getElementById('app')!;

export function current(): Screen | undefined {
  return stack[stack.length - 1];
}

export function depth() {
  return stack.length;
}

export function push(s: Screen) {
  const cur = current();
  if (cur) {
    cur.lastFocus = document.activeElement as HTMLElement;
    cur.el.style.display = 'none';
  }
  s.el.classList.add('screen');
  stack.push(s);
  app().appendChild(s.el);
  focusFirst(s.el);
  notify();
}

/** Replace the whole stack (used by the side menu). */
export function reset(s: Screen) {
  while (stack.length) {
    const old = stack.pop()!;
    old.destroy?.();
    old.el.remove();
  }
  push(s);
}

export function back(): boolean {
  if (stack.length <= 1) return false;
  const s = stack.pop()!;
  s.destroy?.();
  s.el.remove();
  const c = current()!;
  c.el.style.display = '';
  c.onShow?.();
  if (c.lastFocus && c.el.contains(c.lastFocus)) focusEl(c.lastFocus);
  else focusFirst(c.el);
  notify();
  return true;
}

/** Call after async content is rendered into a screen. */
export function contentReady(s: Screen) {
  if (current() !== s) return;
  const a = document.activeElement;
  const nothing = !a || a === document.body || !s.el.contains(a);
  // initial focus parks on the menu while content loads; move it into the
  // content unless the user went to the menu on purpose
  if (nothing || (a!.classList.contains('menu-item') && !s.touched)) focusFirst(s.el);
}

function notify() {
  document.dispatchEvent(new CustomEvent('lumo:nav', { detail: stack.length }));
}
