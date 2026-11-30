// Episode buttons on a series page: what is in the torrent the user watches or, when every
// episode is its own torrent, what was found next to it (see siblings.ts).
import { h } from './dom';
import { chips } from './field';
import { epCompare, epLabel, parseEp, type Ep } from '../releases';

const GROUP = 30; // longer seasons are split, so the remote has less to scroll

export function episodesEl(opts: {
  labels: string[];
  watched: string[];
  /** found, but by another author: dashed */
  other?: string[];
  /** last played episode */
  last: string;
  info: string;
  play: (label: string) => void;
}): HTMLElement | null {
  const eps = Array.from(new Set(opts.labels))
    .map(parseEp)
    .filter((x): x is Ep => !!x)
    .sort(epCompare);
  if (eps.length < 2) return null; // a single episode already has its own button

  const seen = (x: Ep) => opts.watched.includes(epLabel(x));
  const last = parseEp(opts.last);
  // the one to watch now: the last played if unfinished, else the next unwatched
  const now = eps.find((x) => !seen(x) && (!last || epCompare(x, last) >= 0));

  const groups: { id: string; label: string; eps: Ep[] }[] = [];
  for (const s of Array.from(new Set(eps.map((x) => x.s)))) {
    const all = eps.filter((x) => x.s === s);
    for (let i = 0; i < all.length; i += GROUP) {
      const part = all.slice(i, i + GROUP);
      const range = all.length > GROUP ? ` · ${part[0].e}–${part[part.length - 1].e}` : '';
      groups.push({ id: `${s}:${i}`, label: `Сезон ${s}${range}`, eps: part });
    }
  }
  const open = now || last;
  let group = groups.find((g) => open && g.eps.some((x) => epCompare(x, open) === 0)) || groups[0];

  const grid = h('div', { class: 'eps-grid' });
  const fill = () => {
    grid.innerHTML = '';
    for (const x of group.eps) {
      const label = epLabel(x);
      grid.appendChild(
        h(
          'div',
          {
            f: true,
            class: 'ep-btn' + (seen(x) ? ' watched' : '') + (x === now ? ' now' : '') + (opts.other?.includes(label) ? ' other' : ''),
            title: label,
            'data-ep': label,
            onclick: () => opts.play(label),
          },
          String(x.e),
          seen(x) ? h('span', { class: 'ep-tick' }, '✓') : null,
        ),
      );
    }
  };
  fill();
  return h(
    'div',
    { class: 'eps' },
    h('div', { class: 'eps-head' }, h('b', null, 'Серії'), h('span', { class: 'muted' }, opts.info)),
    groups.length > 1
      ? chips(groups, () => group.id, (id) => {
          group = groups.find((g) => g.id === id)!;
          fill();
        })
      : null,
    grid,
  );
}
