// Episode buttons on a series page: what is in the torrent the user watches, plus seasons
// that are searched only when they are opened (see episodesBlock in screens/details.ts).
import { isTouch } from '../platforms/detect';
import { h } from './dom';
import { chips } from './field';
import { focusEl } from '../nav';
import { onHold } from '../input';
import { epName } from '../episodes';
import { epCompare, epLabel, parseEp, type Ep } from '../releases';
import { t } from '../i18n';

const GROUP = 30; // longer seasons are split, so the remote has less to scroll

export interface Loaded {
  labels: string[];
  /** by another author than the rest: dashed */
  other: string[];
  info: string;
}

/** auto = the page was just opened; open = the user chose the season; again = ⟳ */
export type LoadMode = 'auto' | 'open' | 'again';

interface Group {
  id: string;
  label: string;
  s: number;
  eps: Ep[];
  other: string[];
  info: string;
  state: 'ready' | 'idle' | 'loading' | 'failed';
  /** has to be searched for */
  lazy?: boolean;
}

const toEps = (labels: string[]) =>
  Array.from(new Set(labels))
    .map(parseEp)
    .filter((x): x is Ep => !!x)
    .sort(epCompare);

export function episodesEl(opts: {
  labels: string[];
  watched: () => string[];
  /** how much of an episode was played before it was stopped, 0…1 */
  part: (label: string) => number;
  /** holding OK: set or remove the tick, then call refresh() */
  tick: (label: string) => void;
  /** last played episode */
  last: string;
  info: string;
  play: (label: string) => void;
  /** seasons to search for; `start` = the one to open if nothing in `labels` is left to watch */
  more?: { seasons: number[]; start: number; load: (season: number, mode: LoadMode) => Loaded | Promise<Loaded> };
  /** the focused element is gone and there is no other one here */
  onFocusLost: () => void;
}): { el: HTMLElement; refresh: () => void } | null {
  const eps = toEps(opts.labels);
  const more = opts.more?.seasons.length ? opts.more : null;
  if (!more && eps.length < 2) return null; // a single episode already has its own button

  let watched = opts.watched();
  const seen = (x: Ep) => watched.includes(epLabel(x));
  const last = parseEp(opts.last);
  // the one to watch now: the last played if unfinished, else the next unwatched
  const next = (list: Ep[]) =>
    list.find((x) => !seen(x) && (x.s > 0 || last?.s === 0) && (!last || epCompare(x, last) >= 0));
  let now = next(eps);

  const groups: Group[] = [];
  for (const s of Array.from(new Set(eps.map((x) => x.s)))) {
    const all = eps.filter((x) => x.s === s);
    for (let i = 0; i < all.length; i += GROUP) {
      const part = all.slice(i, i + GROUP);
      const range = all.length > GROUP ? ` · ${part[0].e}–${part[part.length - 1].e}` : '';
      groups.push({ id: `${s}:${i}`, label: (s ? t('Сезон {0}', s) : t('OVA / спешли')) + range, s, eps: part, other: [], info: opts.info, state: 'ready' });
    }
  }
  for (const s of more?.seasons || [])
    groups.push({ id: `${s}:0`, label: t('Сезон {0}', s), s, eps: [], other: [], info: '', state: 'idle', lazy: true });
  groups.sort((a, b) => (a.s || 999) - (b.s || 999)); // extras last; // stable: parts of one season keep their order

  const open = now || (more && groups.some((g) => g.lazy && g.s === more.start) ? null : last);
  let group =
    (open && groups.find((g) => g.eps.some((x) => epCompare(x, open) === 0))) ||
    groups.find((g) => g.s === more?.start) ||
    groups[0];

  const info = h('span', { class: 'muted' });
  const grid = h('div', { class: 'eps-grid' });
  let tallest = 0;

  const note = (text: string, retry: boolean) => {
    grid.appendChild(
      h(
        'div',
        { class: 'eps-note muted' },
        text,
        retry ? h('span', { f: true, class: 'chip ghost', onclick: () => load(group, 'again') }, t('⟳ Ще раз')) : null,
      ),
    );
  };

  const fill = () => {
    const focused = grid.contains(document.activeElement);
    const label = focused ? document.activeElement!.getAttribute('data-ep') : null;
    // never lower than before: the page would jump when seasons are switched
    tallest = Math.max(tallest, grid.offsetHeight);
    grid.style.minHeight = tallest ? tallest + 'px' : '';
    grid.innerHTML = '';
    info.textContent = group.info;
    const current = now || (group.lazy && group.s === more?.start ? next(group.eps) : undefined);
    if (group.state === 'loading' || group.state === 'idle') note(t('Шукаю серії…'), false);
    else if (group.state === 'failed') note(t('Не вдалося знайти серії'), true);
    else if (!group.eps.length) note(t('Підходящої роздачі не знайдено'), true);
    for (const x of group.eps) {
      const ep = epLabel(x);
      const part = opts.part(ep);
      const btn = h(
        'div',
        {
          f: true,
          class: 'ep-btn' + (x.s ? '' : ' extra') + (seen(x) ? ' watched' : '') + (x === current ? ' now' : '') + (group.other.includes(ep) ? ' other' : ''),
          title: epName(ep),
          'data-ep': ep,
          onclick: () => opts.play(ep),
        },
        x.s ? String(x.e) : epName(ep),
        seen(x) ? h('span', { class: 'ep-tick' }, '✓') : null,
        part ? h('span', { class: 'ep-part' }, h('i', { style: `width:${Math.round(part * 100)}%` })) : null,
      );
      grid.appendChild(onHold(btn, () => opts.tick(ep)));
    }
    if (!focused) return;
    const first =
      (label && grid.querySelector<HTMLElement>(`[data-ep="${label}"]`)) || grid.querySelector<HTMLElement>('.f');
    if (first) focusEl(first);
    else opts.onFocusLost();
  };

  /** Searches for a season; the answer is drawn only if that season is still open. */
  function load(g: Group, mode: LoadMode) {
    const done = (r: Loaded) => {
      g.eps = toEps(r.labels);
      g.other = r.other;
      g.info = r.info;
      g.state = 'ready';
    };
    const r = more!.load(g.s, mode);
    if (!(r instanceof Promise)) {
      done(r);
      if (g === group) fill();
      return;
    }
    g.state = 'loading';
    g.eps = [];
    g.info = '';
    if (g === group) fill();
    const failed = (e: Error) => {
      g.state = 'failed'; // already in the journal
      g.info = e.message;
    };
    r.then(done, failed)
      .then(() => {
        if (g === group) fill();
      });
  }

  if (group.state === 'idle') load(group, 'auto');
  else fill();
  const seasons =
    groups.length > 1
      ? chips(groups, () => group.id, (id) => {
          group = groups.find((g) => g.id === id)!;
          if (group.state === 'idle') load(group, 'open');
          else fill();
        })
      : null;
  seasons?.setAttribute('data-enter-active', '');
  const el = h(
    'div',
    { class: 'eps' },
    h('div', { class: 'eps-head' }, h('b', null, t('Серії')), info, h('span', { class: 'eps-hint' }, isTouch() ? t('Утримуй серію — ✓') : t('Утримуй OK — ✓'))),
    seasons,
    grid,
  );
  return {
    el,
    /** The ticks have changed. */
    refresh: () => {
      watched = opts.watched();
      now = next(eps);
      fill();
    },
  };
}
