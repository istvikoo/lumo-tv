// Opening a title with the remote or on a Mac: its poster flies from the card to its place on the title's page while the page
// under it goes dark; the rest of the page is built only when the poster is there, so nothing disturbs the flight.
import { push, type Screen } from '../router';
import { flying } from '../nav';
import { h } from './dom';

const FLIGHT = 400;
const START = 60; // the same in styles.css (.returning)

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
  s.el.classList.add('returning');
  s.el.prepend(h('div', { class: 'veil' }));
  s.el.append(fly);
  const at = fly.getBoundingClientRect();
  fly.animate([{ transform: placed(from, at) }, { transform: placed(to, at) }], {
    // the screen under it has just been shown and is drawn first
    duration: FLIGHT, delay: START, fill: 'both', easing: 'cubic-bezier(.35,0,.1,1)',
  });
  img.style.visibility = 'hidden';
  setTimeout(() => {
    img.style.visibility = '';
    s.el.remove();
  }, START + FLIGHT);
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
