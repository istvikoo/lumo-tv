import { h, loader, errorBox } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { askText } from '../ui/modal';
import { keyboardEl } from '../ui/keyboard';
import { gridEl, pagedGridEl } from '../ui/card';
import { homeRows, search } from '../api/tmdb';
import { read, settings, write, type Card } from '../store';
import { openTorrents } from './torrents';
import { contentReady, current, type Screen } from '../router';
import { noKeyBox } from './sections';
import { isAndroid, isDesktop } from '../platform';
import { focusEl } from '../nav';

const WAIT = 350; // ms after the last letter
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
  if (!settings().tmdbKey.trim()) {
    content.appendChild(noKeyBox());
    return s;
  }

  let runId = 0; // bumps on every search; older responses are ignored
  let timer = 0;
  let idleShown = false;
  const PLACEHOLDER = 'Фільм, серіал або мультфільм';

  const text = h('span', { class: 'search-text' });
  const input = h('input', { class: 'search-input', type: 'text', placeholder: PLACEHOLDER, spellcheck: false, autocomplete: 'off' });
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
    text.classList.toggle('empty', !lastQuery);
    if (input.value !== lastQuery) input.value = lastQuery;
  };

  /** `jump`: the query is complete, so go on to what was found. */
  const setQuery = (q: string, jump = false) => {
    lastQuery = q.replace(/^\s+/, '').replace(/\s{2,}/g, ' ').slice(0, 80);
    paint();
    clearTimeout(timer);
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
    if (el && current() === s) focusEl(el);
  };

  /** Replace what is on the right; the focus must not get lost with it. */
  const draw = (fill: () => void, jump = false) => {
    const inside = right.contains(document.activeElement);
    hints.innerHTML = '';
    results.innerHTML = '';
    right.scrollTop = 0;
    fill();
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
            h('span', { class: 'hints-label' }, 'Нещодавні'),
            past.map((q) => chip(q, () => choose(q))),
            chip(
              'Очистити',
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
      results.appendChild(gridEl(list));
      contentReady(s);
    } catch {
      /* only a suggestion */
    }
  }

  async function run(jump: boolean) {
    const my = ++runId;
    const q = lastQuery.trim();
    bar.classList.add('busy');
    if (!results.firstChild) results.appendChild(loader('Шукаю…'));
    try {
      const first = await search(q);
      if (my !== runId) return; // a newer search is running
      const names: string[] = [];
      for (const c of first.list) if (!same(c.title, q) && !names.some((x) => same(x, c.title))) names.push(c.title);
      draw(() => {
        if (names.length) hints.appendChild(h('div', { class: 'chips' }, names.slice(0, HINTS).map((x) => chip(x, () => choose(x)))));
        results.appendChild(
          first.list.length
            ? pagedGridEl(first.list, first.more, (page) => search(q, page), remote ? right : content)
            : h('p', { class: 'muted' }, 'У каталозі нічого не знайдено. Спробуй інакше або пошукай торренти.'),
        );
        // for releases TMDB doesn't know (or a precise query like "Show S02E07 1080p")
        hints.appendChild(
          chip(
            `🔍 Шукати торренти: «${q}»`,
            () => {
              remember(q);
              openTorrents(freeCard(q), q);
            },
            'ghost search-torrents',
          ),
        );
      }, jump);
    } catch (e) {
      if (my !== runId) return;
      draw(() => results.appendChild(errorBox(e, () => run(true))));
    }
    if (my === runId) bar.classList.remove('busy');
  }

  // opened from the results → the query was useful (before the card opens its page)
  results.addEventListener(
    'click',
    (e) => {
      if ((e.target as HTMLElement).closest('.card')) remember(lastQuery);
    },
    true,
  );

  content.appendChild(bar);
  if (remote) {
    const keyboard = keyboardEl({
      type: (x) => setQuery(lastQuery + x),
      erase: () => setQuery(lastQuery.slice(0, -1)),
      clear: () => setQuery(''),
      system: async () => {
        // Android's own dialog: system keyboard and voice
        const label = 'Назва фільму чи серіалу';
        const v = isAndroid ? window.prompt(label, lastQuery) : await askText(label, lastQuery);
        if (v !== null) setQuery(v, true);
      },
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
    runId++;
  };
  paint();
  if (lastQuery.trim().length >= 2) run(false);
  else idle();
  return s;
}
