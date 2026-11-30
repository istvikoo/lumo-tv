// Things beyond "press a focused element": holding OK, and taking over the keys for a while
// (a dialog, moving a menu item). main.ts feeds it with key events.

import type { Dir } from './nav';

/* ---------- holding OK (touch: long press, mouse: right button) ---------- */

const HOLD_MS = 600;
const holds = new WeakMap<Element, () => void>();

/** Holding OK on `el` runs `fn`. A short press still clicks, but when the key is released. */
export function onHold<T extends HTMLElement>(el: T, fn: () => void): T {
  holds.set(el, fn);
  return el;
}

let pressed: HTMLElement | null = null;
let timer = 0;
let firedAt = 0;

function fire(el: HTMLElement) {
  cancelHold();
  if (!el.isConnected || Date.now() - firedAt < 300) return; // some devices report one hold twice
  firedAt = Date.now();
  holds.get(el)!();
}

let down = false;
let downAt = 0;

/**
 * Was OK already down? Android WebView says `repeat: false` for every event of a held key
 * (seen on the XGIMI), so this is worked out from the key not having been released. Its "up" may get
 * lost (a player or a system dialog has opened): after a pause it is a new press anyway —
 * a held key repeats after 0.4–0.5 s, then every 50 ms.
 */
export function okRepeats(e: KeyboardEvent): boolean {
  const now = Date.now();
  const held = e.repeat || (down && now - downAt < 800);
  down = true;
  downAt = now;
  return held;
}

/** OK went down on a focused element. `repeat`: it was already down. */
export function okDown(el: HTMLElement, repeat: boolean) {
  if (repeat) {
    if (pressed) fire(pressed); // the system itself says it is being held
    return;
  }
  if (!holds.has(el)) return el.click();
  cancelHold();
  pressed = el;
  timer = window.setTimeout(() => fire(el), HOLD_MS);
}

export function okUp() {
  down = false;
  const el = pressed;
  cancelHold();
  if (el && el.isConnected && el === document.activeElement) el.click();
}

export function cancelHold() {
  clearTimeout(timer);
  pressed = null;
}

/** The window is gone or covered: whatever was pressed is over. */
function letGo() {
  down = false;
  cancelHold();
}
window.addEventListener('blur', letGo);
document.addEventListener('visibilitychange', letGo);
document.addEventListener('contextmenu', (e) => {
  let el = e.target as HTMLElement | null;
  while (el && !holds.has(el)) el = el.parentElement;
  if (!el) return;
  e.preventDefault();
  if (!grab) fire(el);
});

/* ---------- taking over the keys ---------- */

export type Key = Dir | 'ok' | 'back';
let grab: ((k: Key) => void) | null = null;

/** Every key goes to `fn` until this is called with null. */
export function grabKeys(fn: ((k: Key) => void) | null) {
  cancelHold();
  grab = fn;
}

/** true = somebody has taken the keys over and got this one. */
export function grabbed(k: Key): boolean {
  if (!grab) return false;
  grab(k);
  return true;
}
