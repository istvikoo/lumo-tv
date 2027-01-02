// Episode buttons on a series page: what is in the torrent the user watches, plus seasons
// that are searched only when they are opened (see episodesBlock in screens/details.ts).
import { isDesktop } from '../platforms';
import { isRemote, isTouch } from '../platforms/detect';
import { h } from './dom';
import { installDesktopRow } from './desktopRow';
import { chips } from './field';
import { askChoice } from './modal';
import { focusEl, scrollRowTo } from '../nav';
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
  /** the episodes that were searched for when the page opened are there */
  onFound: () => void;
}): {
  el: HTMLElement;
  /** all the seasons there are buttons for */
  seasons: number[];
  /** the open one */
  season: () => number;
  /** Bring the open season and the episode to watch into view */
  reveal: () => void;
  refresh: () => void;
} | null {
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

  const info = h('span', { class: 'muted eps-info' });
  const grid = h('div', { class: 'eps-grid' });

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
          class: 'ep-btn' + (x.s ? '' : ' extra') + (seen(x) ? ' watched' : '') + (x === current ? ' now active' : '') + (group.other.includes(ep) ? ' other' : ''),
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

  const reveal = (...rows: (HTMLElement | null)[]) => {
    for (const row of rows) {
      const x = row?.querySelector<HTMLElement>('.active') || (row?.firstElementChild as HTMLElement | null);
      if (row?.parentElement && x) scrollRowTo(row.parentElement, x.offsetLeft - row.offsetLeft - row.clientWidth / 2, false);
    }
  };

  /** The episodes that were found appear one after another, only those on the screen: a season may have hundreds. */
  const arrive = () => {
    const strip = grid.parentElement?.getBoundingClientRect();
    if (!strip) return;
    let delay = 0;
    for (const x of Array.from(grid.querySelectorAll<HTMLElement>('.ep-btn'))) {
      const r = x.getBoundingClientRect();
      if (r.right <= strip.left || r.left >= strip.right) continue;
      x.classList.add('found');
      x.style.animationDelay = delay + 's';
      delay += 0.05;
      // a page that was hidden would play it again
      x.addEventListener('animationend', () => x.classList.remove('found'), { once: true });
    }
  };

  /** A TV has the seasons beside the episodes: a season that was chosen leads to them, not past all the other seasons. */
  const enter = () => {
    const x = grid.querySelector<HTMLElement>('.ep-btn.active') || grid.querySelector<HTMLElement>('.ep-btn');
    if (x && isRemote() && document.activeElement?.matches('.chip.active') && seasons?.contains(document.activeElement)) focusEl(x, true);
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
      reveal(grid);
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
        if (g !== group) return;
        const inside = grid.contains(document.activeElement);
        fill();
        if (!inside) reveal(grid);
        arrive();
        if (mode === 'open') enter();
        if (mode === 'auto') opts.onFound();
      });
  }

  const select = (id: string) => {
    group = groups.find((g) => g.id === id)!;
    if (group.state === 'idle') load(group, 'open');
    else {
      fill();
      reveal(grid);
    }
    Promise.resolve().then(enter); // the chosen season gets the focus first
  };
  // two seasons are shown, the open one among them; all of them are in a list behind «>»
  const few = !isTouch() && groups.length > 2;
  // a phone has room for the open one: it opens the list itself
  const seasonChips = () => {
    if (isTouch()) return h('div', { class: 'chips' }, h('div', { f: true, class: 'chip active', onclick: () => choose() }, group.label + ' ▾'));
    const i = Math.min(groups.indexOf(group), groups.length - 2);
    const row = chips(few ? groups.slice(i, i + 2) : groups, () => group.id, select);
    row.setAttribute('data-enter-active', '');
    return row;
  };
  let seasons = groups.length > 1 ? seasonChips() : null;
  const choose = async () => {
    const id = await askChoice(t('Усі сезони'), groups, group.id);
    if (!id) return;
    select(id);
    const row = seasonChips();
    seasons!.replaceWith(row);
    seasons = row;
    focusEl(row.querySelector<HTMLElement>('.active')!);
  };
  if (group.state === 'idle') load(group, 'auto');
  else fill();
  // a computer: arrows, dragging and Shift+wheel, as in a row of posters
  const strip = h('div', { class: 'eps-strip' + (isDesktop ? ' row-scroll' : '') }, grid);
  const el = h(
    'div',
    { class: 'eps' },
    info, // shown behind the button «i»
    h('div', { class: 'eps-strip eps-seasons' }, seasons || h('div', { class: 'chips' }, h('div', { class: 'chip active' }, group.label))),
    few && h('div', { class: 'eps-strip eps-all' }, h('div', { class: 'chips' }, h('div', { f: true, class: 'chip', 'aria-label': t('Усі сезони'), title: isDesktop ? t('Усі сезони') : null, onclick: choose }, '>'))),
    strip,
  );
  if (isDesktop) installDesktopRow(el, strip, grid);
  return {
    el,
    seasons: groups.map((g) => g.s),
    season: () => group.s,
    reveal: () => reveal(seasons, grid),
    /** The ticks have changed. */
    refresh: () => {
      watched = opts.watched();
      now = next(eps);
      fill();
    },
  };
}
