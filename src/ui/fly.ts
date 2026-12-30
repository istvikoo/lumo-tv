// Opening a title with the remote: its poster flies from the card to its place on the title's page while the page
// under it goes dark; the rest of the page is built only when the poster is there, so nothing disturbs the flight.
import { push, type Screen } from '../router';
import { gliding } from '../nav';
import { h } from './dom';

const FLIGHT = 400;

/** push(), with the flight if there is a poster to fly. Resolves to its address when it has landed, '' = there was none. */
export function pushFlying(s: Screen): Promise<string> {
  const card = document.activeElement;
  const img = gliding() && card ? card.querySelector<HTMLImageElement>('.poster img, .upd-poster img') : null;
  const from = img?.getBoundingClientRect();
  if (!img || !from || !from.width || !img.complete || !img.naturalWidth) {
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
      { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})` },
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
