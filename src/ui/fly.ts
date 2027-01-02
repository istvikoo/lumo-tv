// Opening a title: its poster flies from the card to its place on the title's page while the page
// under it goes dark; the rest of the page is built only when the poster is there, so nothing disturbs the flight.
import { push, type Screen } from '../router';
import { flying } from '../nav';
import { h } from './dom';

const FLIGHT = 400;

const posterOf = (el: Element | null) => el?.querySelector<HTMLImageElement>('.poster img, .upd-poster img') || null;
const ready = (img: HTMLImageElement | null | undefined): img is HTMLImageElement => !!img?.complete && !!img.naturalWidth;
const seen = (r: DOMRect) => r.width > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
/** `r` as a transform of an element that is laid out at `at`. */
const placed = (r: DOMRect, at: DOMRect) =>
  `translate(${r.left - at.left}px, ${r.top - at.top}px) scale(${r.width / at.width}, ${r.height / at.height})`;

/** Back: the poster returns to its card while the page fades. false = it or the card is not on the screen. */
function flyBack(s: Screen): boolean {
  const img = posterOf(document.activeElement);
  const poster = s.el.querySelector<HTMLImageElement>('.details-poster img');
  if (!flying() || !ready(img) || !ready(poster) || s.el.querySelector('.in-rows')) return false;
  const [from, to] = [poster.getBoundingClientRect(), img.getBoundingClientRect()];
  if (!seen(from) || !seen(to)) return false;
  const fly = h('img', { class: 'fly', alt: '', src: poster.currentSrc || poster.src });
  s.el.classList.add('returning', 'held');
  s.el.prepend(h('div', { class: 'veil' }));
  s.el.append(fly);
  const at = fly.getBoundingClientRect();
  const flight = fly.animate([{ transform: placed(from, at) }, { transform: placed(to, at) }], {
    duration: FLIGHT, fill: 'both', easing: 'cubic-bezier(.35,0,.1,1)',
  });
  flight.pause();
  img.style.visibility = 'hidden';
  const end = () => {
    clearTimeout(late);
    img.style.visibility = '';
    s.el.remove();
  };
  // The screen under it has just been shown: nothing moves until it is drawn. The browser
  // gives the third frame only when the first one is ready.
  let frames = 3;
  const wait = () => {
    if (--frames) return void requestAnimationFrame(wait);
    s.el.classList.remove('held');
    flight.onfinish = end;
    flight.play();
  };
  requestAnimationFrame(wait);
  const late = setTimeout(end, FLIGHT + 1500); // no frames come in a hidden window
  return true;
}

/** push(), with the flight if there is a poster to fly. Resolves to its address when it has landed, '' = there was none. */
export function pushFlying(s: Screen): Promise<string> {
  s.leave = () => flyBack(s);
  const img = flying() ? posterOf(document.activeElement) : null;
  const from = img?.getBoundingClientRect();
  if (!from || !ready(img) || !seen(from)) {
    push(s);
    return Promise.resolve('');
  }
  const src = img.currentSrc || img.src;
  const poster = h('img', { class: 'fly', alt: '', src });
  s.el.classList.add('flown', 'opening');
  s.el.append(h('div', { class: 'veil' }), poster);
  push(s, FLIGHT + 500); // the page under it stays until it is dark, and is not taken apart during the flight
  const to = poster.getBoundingClientRect();
  poster.animate(
    [
      { transform: placed(from, to) },
      { transform: 'none' },
    ],
    { duration: FLIGHT, easing: 'cubic-bezier(.35,0,.1,1)' },
  );
  img.style.visibility = 'hidden'; // it has left the card
  return new Promise((done) =>
    setTimeout(() => {
      img.style.visibility = '';
      s.el.classList.remove('opening');
      done(src);
    }, FLIGHT),
  );
}

/** Those of `items` seen in `box` appear one after another, there may be hundreds of others.
 *  Seconds: the first one begins after `delay`, returns when the next one would.
 *  Not CSS: a page hidden meanwhile would play it again when it is back. */
export function oneByOne(items: Iterable<HTMLElement>, box: DOMRect, step: number, delay = 0) {
  if (!flying()) return delay;
  const seen = Array.from(items).filter((x) => {
    const r = x.getBoundingClientRect();
    return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
  });
  for (const x of seen) {
    x.animate([{ opacity: 0 }, { opacity: 1 }], { delay: delay * 1000, duration: 600, easing: 'ease', fill: 'backwards' });
    delay += step;
  }
  return delay;
}
