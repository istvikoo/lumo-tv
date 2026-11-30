// Quality badges on film posters (rules: quality.ts). They are made ONLY from searches that
// run anyway (a film's page, the torrents screen): no requests of their own. About 14
// searches on jac.red within a few minutes got the user's whole network blocked (403).

import { read, settings, write, type Card } from './store';
import { bestBadge, betterBadge, stillValid, type Badge, type Found } from './quality';
import { h } from './ui/dom';

const KEEP = 800;

type Saved = Record<string, [badge: Badge, at: number]>;
let saved: Saved | null = null;
const all = () => (saved = saved || read<Saved>('quality', {}));

function known(id: number): Badge {
  const x = all()[id];
  return x && stillValid(x[0], x[1], Date.now()) ? x[0] : '';
}

const suits = (c: Card) => c.type === 'movie' && !!c.id && !!c.year;

function paint(poster: Element, badge: Badge) {
  poster.querySelector('.badge-q')?.remove();
  if (badge) poster.appendChild(h('div', { class: 'badge-q q-' + badge.toLowerCase() }, badge));
}

/** Show what is known about the film; noteResults() updates this poster later. */
export function showBadge(c: Card, poster: HTMLElement) {
  if (settings().posterQuality !== '1' || !suits(c)) return;
  poster.setAttribute('data-film', String(c.id));
  paint(poster, known(c.id));
}

/**
 * Results of a search that was made for this film. `complete`: the film's usual query, and
 * every source has answered, so this replaces what was known; otherwise it can only improve it.
 */
export function noteResults(c: Card, names: string[], results: Found[], complete: boolean) {
  if (!suits(c)) return;
  const found = bestBadge(results, names, c.year);
  const badge = complete ? found : betterBadge(found, known(c.id));
  if (!badge && !complete) return; // says nothing
  const map = all();
  if (badge) map[c.id] = [badge, Date.now()];
  else delete map[c.id];
  const ids = Object.keys(map);
  if (ids.length > KEEP) {
    ids.sort((a, b) => map[a][1] - map[b][1]);
    for (const x of ids.slice(0, ids.length - KEEP)) delete map[x];
  }
  write('quality', map);
  if (settings().posterQuality === '1')
    document.querySelectorAll(`.poster[data-film="${c.id}"]`).forEach((p) => paint(p, badge));
}
