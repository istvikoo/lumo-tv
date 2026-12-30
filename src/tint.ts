import { isTouch } from './platforms/detect';
import { imageUrl } from './proxyImages';
// The background takes the color of the poster the user stops on (as in Lampa). Not on touch
// phones: nothing is focused there. The pure part is `pickColor`. Tests: npm run test:tint

import { economy } from './performance';
import { settings } from './store';

/** Nothing happens while the user goes through a row: loading and painting wait for a stop. */
const DELAY = 2000;
const FADE = 1500; // not over DELAY: the next color never comes before this one is there

/**
 * The most striking color of a picture (RGBA pixels), dark enough for white text: [hue, saturation %, lightness %].
 * Not the average: that one is nearly always greyish brown. null = a grey picture.
 */
export function pickColor(px: ArrayLike<number>): [number, number, number] | null {
  // pixels are put into 12 groups by hue, vivid ones count more; the heaviest group wins
  const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const { h, d } = hue(r, g, b);
    if (d < 25) continue; // grey, black, white
    const bin = bins[Math.floor(h / 30) % 12];
    bin.w += d;
    bin.r += r * d;
    bin.g += g * d;
    bin.b += b * d;
  }
  const top = bins.reduce((a, b) => (b.w > a.w ? b : a));
  // under about 2 % of the picture: a small logo, not its color
  if (top.w <= (px.length / 4) * 5) return null;
  const { h, d, max } = hue(top.r / top.w, top.g / top.w, top.b / top.w);
  return [Math.round(h), Math.min(60, Math.round((d / max) * 100)), 22];
}

function hue(r: number, g: number, b: number) {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, d, max };
}

/** poster address → CSS color, '' = a grey one */
const known = new Map<string, string>();

function colorOf(src: string): Promise<string> {
  const had = known.get(src);
  if (had !== undefined) return Promise.resolve(had);
  return new Promise((done, fail) => {
    const im = new Image();
    im.crossOrigin = 'anonymous'; // or the pixels can't be read
    im.onerror = fail;
    im.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 24;
        const g = c.getContext('2d')!;
        g.drawImage(im, 0, 0, 16, 24);
        const p = pickColor(g.getImageData(0, 0, 16, 24).data);
        const css = p ? `hsl(${p[0]}, ${p[1]}%, ${p[2]}%)` : '';
        known.set(src, css);
        done(css);
      } catch (e) {
        fail(e);
      }
    };
    imageUrl(src).then(url => im.src = url, fail);
  });
}

let box: HTMLElement;
let shown = '';
let fade: Animation | null = null;

/** '' = the usual background. Only opacity is animated, and only one layer stays afterwards. */
function paint(color: string, smooth: boolean) {
  // Scope inherited style changes to the menu, not hundreds of catalog cards.
  const background = color ? `linear-gradient(to bottom, ${color}, var(--bg) 90%)` : '';
  document.querySelectorAll<HTMLElement>('.menu').forEach(menu => {
    menu.style.setProperty('--menu-backdrop', background);
  });
  if (color === shown) return;
  fade?.finish();
  shown = color;
  const old = Array.from(box.children);
  const layer = document.createElement('div');
  // the layer is opaque, so the old one can go without a jump
  // one plain color, nothing to draw: a gradient of its own cost 2-5 late frames a time on a Mi TV
  layer.style.background = color || 'var(--bg)';
  box.appendChild(layer);
  const clean = () => {
    old.forEach((e) => e.remove());
    if (!color) layer.remove();
  };
  if (!smooth) return clean();
  const a = (fade = layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE, easing: 'ease-in-out' }));
  a.onfinish = () => {
    clean();
    if (fade === a) fade = null;
  };
}

/** The poster in focus ('' = something else). */
let src = '';
let timer = 0;
const on = () => !economy() && settings().posterTint === '1' && !isTouch();

/** Called by nav.ts for every move: `focusin` events don't come while the window itself is unfocused. */
export function tintFocus(el: HTMLElement | null) {
  clearTimeout(timer);
  // a title's own page has its picture behind it
  const now = (src = el && !el.closest('.details') ? el.dataset.tint || '' : '');
  if (!now) return; // menu, buttons: the color stays
  timer = window.setTimeout(() => {
    if (on()) colorOf(now).then((c) => src === now && paint(c, true), () => {});
  }, DELAY);
}

export function installTint() {
  box = document.createElement('div');
  box.className = 'tint';
  document.body.insertBefore(box, document.body.firstChild);
  // another section starts without a color; Back finds the one it had
  document.addEventListener('lumo:nav', () => {
    // a title's page covers it whole: the color waits there for Back
    if (document.querySelector('#app > .screen:last-child')?.matches('.details')) return;
    paint((on() && known.get(src)) || '', false);
  });
}
