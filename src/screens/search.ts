import { h, loader, errorBox } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { promptText } from '../ui/modal';
import { keyboardEl } from '../ui/keyboard';
import { arriveCards, gridEl, rowEl } from '../ui/card';
import { homeRows, searchRow, tmdbReady } from '../api/tmdb';
import { aniSearch } from '../api/anilist';
import { read, settings, write, type Card } from '../store';
import { openTorrents } from './torrents';
import { contentReady, current, type Screen } from '../router';
import { noKeyBox } from './sections';
import { isDesktop } from '../platform';
import { focusEl, restEl } from '../nav';
import { t } from '../i18n';

const WAIT = 350; // ms after the last letter
const ANIME_WAIT = 900; // …for AniList: it allows about 30 requests a minute
const HINTS = 6;
const RECENT = 8;

let lastQuery = '';

/** A stand-in "title" for a plain torrent search (id 0: nothing is remembered for it). */
function freeCard(q: string): Card {
  return { id: 0, type: 'movie', title: q, original: q, year: '', poster: null, vote: 0 };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const recent = () => read<string[]>('searches', []);
function remember(q: string) {
  q = q.trim();
  if (q.length >= 2) write('searches', [q, ...recent().filter((x) => !same(x, q))].slice(0, RECENT));
}

const SEARCH_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M16 16l5 5"/></svg>';

/**
 * Remote: our own keyboard on the left, hints and results on the right, updated while typing.
 * Mac / phone: an ordinary input above the results.
 */
export function searchScreen(): Screen {
  const remote = document.documentElement.classList.contains('m-remote');
  const content = h('div', { class: 'page search ' + (remote ? 'search-tv' : 'search-wide') });
  const s: Screen = { el: withMenu('search', content) };
  if (!tmdbReady()) {
    content.appendChild(noKeyBox());
    return s;
  }

  let typing = false; // the results on the screen took the place of others
  let runId = 0; // bumps on every search; older responses are ignored
  let timer = 0;
  let search: AbortController | undefined;
  let idleShown = false;
  const PLACEHOLDER = t('Фільм, серіал, мультфільм або аніме');

  const text = h('span', { class: 'search-text' });
  const input = h('input', { class: 'search-input', type: 'search', placeholder: PLACEHOLDER, spellcheck: false, autocomplete: 'off' });
  const bar = h(
    'div',
    { class: 'search-bar' },
    h('span', { class: 'search-icon', html: SEARCH_ICON }),
    remote ? text : input,
    h('span', { class: 'search-busy' }),
  );
  const hints = h('div', { class: 'search-hints' });
  const results = h('div', { class: 'search-results' });
  const right = h('div', { class: 'search-right' }, hints, results);

  const paint = () => {
    text.textContent = lastQuery || PLACEHOLDER;
    text.classList.toggle('blank', !lastQuery);
    if (input.value !== lastQuery) input.value = lastQuery;
  };

  /** `jump`: the query is complete, so go on to what was found. */
  const setQuery = (q: string, jump = false) => {
    lastQuery = q.replace(/^\s+/, '').replace(/\s{2,}/g, ' ').slice(0, 80);
    paint();
    clearTimeout(timer);
    search?.abort();
    if (lastQuery.trim().length < 2) {
      if (!idleShown) idle();
      return;
    }
    idleShown = false;
    runId++; // whatever is on its way is out of date
    bar.classList.add('busy');
    if (jump) run(true);
    else timer = window.setTimeout(() => run(false), WAIT);
  };

  const focusResult = () => {
    const el = results.querySelector<HTMLElement>('.card') || right.querySelector<HTMLElement>('.f');
    if (el && current() === s) restEl(el);
  };

  /** Replace what is on the right; the focus must not get lost with it. */
  const draw = (fill: () => void, jump = false) => {
    const inside = right.contains(document.activeElement);
    typing = !jump && !!results.querySelector('.row .card'); // found posters give way to others: no blinking at every letter
    hints.innerHTML = '';
    results.innerHTML = '';
    right.scrollTop = 0;
    fill();
    if (!typing) arriveCards(results.querySelectorAll<HTMLElement>('.card'));
    if (jump || inside) focusResult();
    contentReady(s);
  };

  const chip = (label: string, run: () => void, cls = '') => h('div', { f: true, class: 'chip ' + cls, onclick: run }, label);
  const choose = (q: string) => {
    remember(q);
    setQuery(q, true);
  };

  /** Nothing typed yet: earlier searches and what is popular now. */
  async function idle() {
    const my = ++runId;
    idleShown = true;
    bar.classList.remove('busy');
    const past = recent();
    draw(() => {
      if (past.length)
        hints.appendChild(
          h(
            'div',
            { class: 'chips' },
            h('span', { class: 'hints-label' }, t('Нещодавні')),
            past.map((q) => chip(q, () => choose(q))),
            chip(
              t('Очистити'),
              () => {
                write('searches', []);
                idle();
              },
              'ghost',
            ),
          ),
        );
    });
    try {
      const list = await homeRows[0].load(1);
      if (my !== runId) return;
      results.innerHTML = '';
      results.appendChild(h('h2', null, homeRows[0].title));
      const grid = gridEl(list);
      results.appendChild(grid);
      arriveCards(grid.querySelectorAll<HTMLElement>('.card'));
      contentReady(s);
    } catch {
      /* only a suggestion */
    }
  }

  async function run(jump: boolean) {
    const my = ++runId;
    const q = lastQuery.trim();
    bar.classList.add('busy');
    if (!results.firstChild) results.appendChild(loader(t('Шукаю…')));
    try {
      search?.abort();
      search = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
      const rows = [searchRow('movie', q, search?.signal), searchRow('tv', q, search?.signal)];
      const errors = new Map<number, unknown>();
      const groups = await Promise.all(rows.map((r, i) => r.load(1).catch((error) => {
        errors.set(i, error);
        return [];
      })));
      if (my !== runId) return; // a newer search is running
      const tmdbUnavailable = errors.size === rows.length;
      // hints from both groups in turn: the best film, the best series, the next film…
      const names: string[] = [];
      for (let i = 0; i < HINTS * 2; i++)
        for (const g of groups)
          if (g[i] && !same(g[i].title, q) && !names.some((x) => same(x, g[i].title))) names.push(g[i].title);
      draw(() => {
        if (names.length) hints.appendChild(h('div', { class: 'chips' }, names.slice(0, HINTS).map((x) => chip(x, () => choose(x)))));
        groups.forEach((g, i) => {
          if (errors.has(i) && (!tmdbUnavailable || i === 0))
            results.appendChild(errorBox(errors.get(i), () => run(true)));
          if (g.length) results.appendChild(rowEl(rows[i].title, g, rows[i]));
        });
        if (!results.firstChild) results.appendChild(loader(t('Шукаю серед аніме…')));
        // for releases TMDB doesn't know (or a precise query like "Show S02E07 1080p")
        hints.appendChild(
          chip(
            t('🔍 Шукати торренти: «{0}»', q),
            () => {
              remember(q);
              openTorrents(freeCard(q), q);
            },
            'ghost search-torrents',
          ),
        );
      }, jump);
      anime(my, q, jump, errors.size > 0 || groups.some((g) => g.length), tmdbUnavailable);
    } catch (e) {
      if (my !== runId) return;
      draw(() => results.appendChild(errorBox(e, () => run(true))));
    }
    if (my === runId) bar.classList.remove('busy');
  }

  /** «Аніме» comes last and a little later, below what is already there. */
  async function anime(my: number, q: string, jump: boolean, other: boolean, tmdbUnavailable: boolean) {
    if (!jump) await new Promise((r) => setTimeout(r, ANIME_WAIT - WAIT));
    if (my !== runId) return;
    let list: Card[] = [];
    let text = t('У каталозі нічого не знайдено. Спробуй інакше або пошукай торренти.');
    try {
      list = await aniSearch(q, tmdbUnavailable);
    } catch (e: any) {
      text = e?.message || String(e);
    }
    if (my !== runId) return;
    if (!other) results.innerHTML = '';
    if (list.length) {
      const row = rowEl(t('Аніме'), list);
      results.appendChild(row);
      if (!typing) arriveCards(row.querySelectorAll<HTMLElement>('.card'));
    } else if (!other) results.appendChild(h('p', { class: 'muted' }, text));
    if (jump && !other && list.length) focusResult();
    contentReady(s);
  }

  // opened from the results → the query was useful (before the card opens its page)
  results.addEventListener(
    'click',
    (e) => {
      if ((e.target as HTMLElement).closest('.card')) remember(lastQuery);
    },
    true,
  );

  /** Android's own dialog: system keyboard and voice. */
  const system = async () => {
    const label = t('Назва фільму чи серіалу');
    const v = await promptText(label, lastQuery);
    if (v !== null) setQuery(v, true);
  };

  content.appendChild(bar);
  if (remote) {
    const keyboard = keyboardEl({
      type: (x) => setQuery(lastQuery + x),
      erase: () => setQuery(lastQuery.slice(0, -1)),
      more: [
        { label: t('Очистити'), run: () => setQuery(''), span: 3 },
        { label: t('Голос / клавіатура'), run: system, span: 4 },
      ],
    });
    let lastKey: HTMLElement | null = null;
    keyboard.addEventListener('focusin', (e) => (lastKey = e.target as HTMLElement));
    content.appendChild(h('div', { class: 'search-body' }, keyboard, right));
    // Back from the results → back to the keyboard first
    s.onBack = () => {
      if (!right.contains(document.activeElement)) return false;
      focusEl(lastKey?.isConnected ? lastKey : keyboard.querySelector<HTMLElement>('.f')!);
      return true;
    };
  } else {
    content.appendChild(right);
    input.addEventListener('input', () => setQuery(input.value));
    // looking through the results: the keyboard gives its place to them
    right.addEventListener('touchmove', () => input.blur(), { passive: true });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        remember(input.value);
        setQuery(input.value, true);
        input.blur();
      } else if (e.key === 'ArrowDown') focusResult();
      else if (e.key === 'Escape') {
        if (lastQuery) setQuery('');
        else input.blur();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    // on Mac type right away (⌘F / menu); on a phone the keyboard would cover the screen
    if (isDesktop) setTimeout(() => input.focus(), 50);
  }

  s.destroy = () => {
    clearTimeout(timer);
    search?.abort();
    runId++;
  };
  paint();
  if (lastQuery.trim().length >= 2) run(false);
  else idle();
  return s;
}
