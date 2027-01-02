import { player } from '../player';
import { flying, gliding } from '../nav';
import { h } from './dom';
import { locale, t } from '../i18n';
import { img } from '../api/tmdb';
import { details } from '../api/title';
import { routeProxy } from '../proxy';
import { imageUrl } from '../proxyImages';
import { get, type TsTorrent } from '../api/torrserver';
import { type Card } from '../store';
import type { Screen } from '../router';
import { isTouch } from '../platforms/detect';
import { isAndroid, isDesktop, isWindows } from '../platform';

export const embeddedPlayer = player.embedded;

let playing = false;
let closedAt = -Infinity;
/** A computer's window grows and shrinks dark: macOS stretches what is in it, and the page is laid out anew on the way. */
const darkWindow = () => isDesktop && flying();
/** The page waits for the end of the video under a dark curtain. */
const curtained = () => darkWindow() || (isAndroid && flying());
const DARK = 220;
let darkAt = 0; // the window does not move before this
/** Hold the app in landscape (fullscreen on desktop) while a loading screen or the player is open.
 * Later than this task: one loading screen may take over from another. */
export function landscape(open = playing) {
  if (playing && !open) closedAt = performance.now();
  playing = open;
  return new Promise<boolean | void>((done) => setTimeout(() => {
    const on = playing || !!document.querySelector('.buffer-screen:not(.lifting)');
    if (on && player.landscape) keepScroll();
    done(player.landscape?.(on));
  }, Math.max(0, darkAt - performance.now())));
}

let kept: [Element, number][] | undefined;
/** The page is shorter in landscape and loses its place: put it back when the phone is upright again. */
function keepScroll() {
  const portrait = matchMedia('(orientation: portrait)');
  if (kept || !portrait.matches) return;
  kept = Array.from(document.querySelectorAll('.details-scroll, .page'), (el) => [el, el.scrollTop]);
  portrait.addEventListener?.('change', function back() {
    if (!portrait.matches) return;
    portrait.removeEventListener('change', back);
    const places = kept!;
    kept = undefined;
    requestAnimationFrame(() => places.forEach(([el, top]) => (el.scrollTop = top)));
  });
}

/** The phone has turned back. Held sideways it does not turn: do not wait for long. */
const upright = () => new Promise<void>((done) => {
  const portrait = matchMedia('(orientation: portrait)');
  if (!kept || portrait.matches) return done();
  portrait.addEventListener?.('change', () => done(), { once: true });
  setTimeout(done, 700);
});

/** What is on the dark: the picture and the text (its shade: .curtain in styles.css). Without `from`: from what is seen now. */
const fadeParts = (el: HTMLElement, to: number, duration: number, from?: number) =>
  Array.from(el.children, (x) =>
    x.animate([{ opacity: from ?? getComputedStyle(x).opacity }, { opacity: to }], { duration, easing: 'ease-in-out', fill: 'both' }));

export function buffering(s: Screen, card: Card, text: string, cancel: () => void) {
  const art = h('div', { class: 'buffer-pic' });
  const back = h('div', { class: 'buffer-art' }, art); // fades with the whole screen, the picture in it also by itself
  const existing = s.el.querySelector<HTMLElement>('.backdrop')?.style.backgroundImage;
  // The Android player continues with this picture: have it there in time.
  const artwork = () => art.style.backgroundImage.match(/^url\(["']?(.+?)["']?\)$/)?.[1] || '';
  let ready = Promise.resolve();
  if (existing) {
    art.style.backgroundImage = existing;
    ready = Promise.resolve(player.prepareArtwork?.(artwork()));
  } else {
    const load = async () => {
      let path = null;
      if (card.id) path = (await details(card.type, card.id).catch(() => null))?.backdrop_path;
      const url = img(path || card.poster, path ? 'w1280' : 'w500');
      if (url && art.isConnected) {
        const src = await imageUrl(url);
        if (isDesktop && flying()) { // it comes late: not at once. On Android the player goes on with it
          const fade = art.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, easing: 'ease-in-out', fill: 'backwards' });
          fade.pause();
          const picture = new Image();
          picture.src = src;
          void picture.decode().catch(() => {}).then(() => fade.play());
        }
        art.style.backgroundImage = 'url(' + JSON.stringify(src) + ')';
      }
      if (artwork()) await player.prepareArtwork?.(artwork());
    };
    // After the caller has put the screen on the page.
    ready = Promise.resolve().then(load).catch(() => {});
  }
  const status = h('div', { role: 'status', class: 'buffer-status' }, text);
  // An episode line comes later: keep its place, so the title does not jump.
  const line = h('div', { class: 'buffer-line' }, card.type === 'tv' ? '\u00a0' : '');
  const fill = h('i', null);
  // The bar takes its phase from the clock, like LoadingBar.java.
  const sync = () => void (fill.style.animationDelay = -(Date.now() % 2700) + 'ms');
  sync();
  const stats = h('div', { class: 'buffer-stats' });
  const copy = h('div', { class: 'buffer-copy' },
    h('div', { class: 'buffer-title' }, card.title), line,
    h('div', { class: 'buffer-track' }, fill), status, stats);
  const el = h('div', { class: 'overlay buffer-screen' }, back,
    h('button', { class: 'buffer-back', title: t('Назад (Esc)'), onclick: cancel }, '←'), copy);
  let shown = Promise.resolve();
  if (gliding() && performance.now() - closedAt > 1000) { // not between two episodes: the page is not to be seen there
    // The remote: the page goes dark slowly, then the picture comes out of the dark. Not CSS animations: they
    // would start again when the screen is handed over to playItem (open.ts).
    const appear = (x: HTMLElement, delay: number, duration: number) =>
      x.animate([{ opacity: 0 }, { opacity: 1 }], { delay, duration, easing: 'ease-in-out', fill: 'backwards' });
    appear(el, 0, 600);
    for (const x of [back, copy]) appear(x, 500, 500);
    shown = new Promise((r) => setTimeout(r, 1000));
  }
  if (darkWindow() && performance.now() - closedAt > 1000) {
    darkAt = performance.now() + DARK;
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DARK, easing: 'ease-in-out' });
    const parts = fadeParts(el, 1, 400, 0);
    for (const part of parts) part.pause();
    el.classList.add('curtain');
    landscape().then(() => {
      if (el.matches('.lifting') || !el.firstChild) return;
      el.classList.remove('curtain');
      parts.forEach((part) => part.play());
    });
  } else landscape();
  let timer: number | undefined;
  let generation = 0;
  let played = false;
  function showStats(tor: TsTorrent) {
    const speed = tor.download_speed;
    const peers = tor.active_peers;
    stats.textContent = [
      typeof speed === 'number' && speed >= 0 ? t('↓ {0} МБ/с', (speed / 1048576).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })) : '',
      typeof peers === 'number' && peers >= 0 ? t('Пірів · {0}', peers) : '',
    ].filter(Boolean).join('     ');
  }
  return {
    el, showStats, ready,
    /** it is there whole: the player opens on the same picture, earlier there would be a jump */
    shown,
    stats: () => stats.textContent || '',
    artwork() {
      // A quick resume can reach the player before the title details arrive.
      return artwork() || (routeProxy('catalog') ? '' : img(card.poster, 'w500'));
    },
    /** under the title: which episode it is */
    subtitle(label: string) { line.textContent = label; },
    say(label: string) { status.textContent = label; },
    watch(hash: string) {
      const current = ++generation;
      const refresh = async () => {
        if (!el.isConnected) return;
        const tor = await get(hash).catch(() => null);
        if (generation !== current || !el.isConnected) return;
        if (tor) showStats(tor);
        else stats.textContent = '';
        timer = window.setTimeout(refresh, 2000);
      };
      timer = window.setTimeout(refresh, 1000);
    },
    percent(n: number) {
      const known = n >= 0 && n < 100;
      fill.style.width = known ? n + '%' : '';
      if (!known) sync();
      fill.classList.toggle('measured', known);
      status.textContent = known ? t('Буферизація · {0}%', n) : t('Буферизація…');
    },
    /** Windows: the video comes out of the dark (win-player.cjs), which another window cannot do over this picture. */
    dim() {
      if (!isWindows || !darkWindow()) return;
      el.classList.add('curtain');
      fadeParts(el, 0, 150);
    },
    /** The player is on the screen: this one becomes a dark curtain over the page for the way back. false = remove it. */
    curtain() {
      if (!curtained()) return false;
      played = true;
      generation++;
      clearTimeout(timer);
      el.replaceChildren();
      el.classList.add('curtain');
      return true;
    },
    /** The player is closed: the page comes out of the dark. It is drawn anew under the curtain first. */
    lift() {
      if (!curtained()) return this.remove();
      generation++;
      clearTimeout(timer);
      document.body.appendChild(el); // the page may be built again meanwhile
      const end = () => {
        el.remove();
        landscape();
      };
      if (darkWindow()) {
        void getComputedStyle(el, '::after').opacity; // it was moved: without a style to go from the shade was gone at once, before the picture
        el.classList.add('lifting', 'curtain'); // holds the window no more
        if (el.firstChild) { // stopped while loading
          darkAt = performance.now() + DARK;
          fadeParts(el, 0, DARK);
        }
        landscape(false).then((moved) => (moved || played ? emerge() : fade(0, 200)));
      } else if (isTouch()) {
        el.classList.add('lifting'); // the phone turns under it
        landscape(false).then(upright).then(emerge);
      } else emerge();
      function emerge() {
        // a title's page comes in steps, as when it was opened (styles.css): the poster, the text, the row below
        const steps = s.el.matches('.details');
        if (steps) {
          s.el.classList.add('emerging');
          setTimeout(() => s.el.classList.remove('emerging'), 2400);
        }
        fade(250, steps ? 150 : 700);
      }
      function fade(delay: number, duration: number) {
        el.animate([{ opacity: 1 }, { opacity: 0 }], { delay, duration, easing: 'ease-in-out', fill: 'both' }).onfinish = end;
        setTimeout(end, 1500); // whatever happens to the animation, the page must not stay covered
      }
    },
    remove() { generation++; clearTimeout(timer); el.remove(); landscape(); },
  };
}
