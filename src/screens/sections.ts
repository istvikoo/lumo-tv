import { isDesktop } from '../platforms';
import { isTouch } from '../platforms/detect';
import { h, append, loader, errorBox } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { rowEl, gridEl, tilesEl } from '../ui/card';
import { homeRows, movieRows, filmPicks, tvRows, seriesPicks, cartoonRows, tmdbReady, type Row } from '../api/tmdb';
import { animeRows, isAni } from '../api/anilist';
import { forYou, recommendations } from '../api/title';
import { settings, favorites, history, removeHistory, progressList, type Card } from '../store';
import { reset, contentReady, current, type Screen } from '../router';
import { epName } from '../episodes';
import { searchScreen } from './search';
import { updatesScreen } from './updates';
import { sortedFollows, type Status } from '../follows';
import { layout, catalogIds } from '../homeconfig';
import { toast } from '../ui/dom';
import { ensureVisible, focusEl, focusFirst, relight } from '../nav';
import { settingsScreen, settingsAt } from './settings';
import { isLocal, echo } from '../api/torrserver';
import { openAll } from './all';
import { keepRow, keptRow, sameCards } from '../homerows';
import { fetchTitles, localized } from '../titles';
import { t } from '../i18n';

export type Section = 'home' | 'movies' | 'tv' | 'cartoons' | 'anime' | 'search' | 'updates' | 'favorites' | 'history' | 'settings';

const SLOW_ROW = 3000; // ms

let shown: Section = 'home';

/** Root section currently on screen (bottom of the screen stack). */
export function currentSection(): Section {
  return shown;
}

export function openSection(id: Section) {
  shown = id;
  reset(make(id));
}

function make(id: Section): Screen {
  switch (id) {
    case 'home': {
      const { ids, off } = layout(settings().homeLayout);
      const rows: Row[] = [];
      for (const key of ids) {
        if (off.has(key)) continue;
        if (key === 'similar') rows.push(...similarRows(false));
        else {
          const row = key === 'updates' ? updatesRow() : key === 'history' ? historyRow() : key === 'forYou' ? forYouRow() : homeRows[catalogIds.indexOf(key)];
          if (row) rows.push(row);
        }
      }
      return rowsScreen(id, rows);
    }
    case 'movies':
      return rowsScreen(id, [...movieRows, ...filmPicks()]);
    case 'tv':
      return rowsScreen(id, [...tvRows(), ...seriesPicks()]);
    case 'cartoons':
      return rowsScreen(id, cartoonRows());
    case 'anime':
      return rowsScreen(id, [...animeRows(), ...similarRows(true)]);
    case 'search':
      return searchScreen();
    case 'updates':
      return updatesScreen();
    case 'favorites':
      return libraryScreen(id, t('Закладки'), () => localized(favorites()), t('Тут з’являться фільми, які ти додаси в закладки.'));
    case 'history':
      return libraryScreen(id, t('Історія'), historyCards, t('Тут з’являться фільми й серіали, які ти вмикав.'), true);
    case 'settings':
      return settingsScreen();
  }
}

/** «Оновлення»: every followed show and what is new there, the ones that can be started first. */
function updatesRow(): Row | null {
  const list = sortedFollows().filter(({ st }) => st.kind !== 'done');
  if (!list.length) return null;
  const kept = list.map(({ f, st }) => ({ ...f.card, note: updateNote(st), ...newMark(st) }));
  return {
    title: t('Оновлення'),
    own: true,
    kept,
    all: () => openSection('updates'),
    load: async (page = 1) => (page > 1 ? [] : fetchTitles(kept).then(() => localized(kept))),
  };
}

/** «Нова серія» on the poster: green = by the followed author, yellow = only another release has it. */
function newMark(st: Status): Pick<Card, 'mark'> {
  if (st.kind === 'ready') return { mark: { text: t('Нова серія'), kind: 'ready' } };
  if (st.kind === 'alt') return { mark: { text: t('Нова серія'), kind: 'alt' } };
  return {};
}

function updateNote(st: Status): string {
  switch (st.kind) {
    case 'ready':
      return ['▶ ' + st.ep, st.offer.quality].filter(Boolean).join(' · ');
    case 'alt':
      return st.ep + t(' · інша роздача');
    case 'own':
      return st.ep + t(' · можна дивитися');
    case 'choose':
    case 'wait':
      return st.ep + t(' · вийшла');
    case 'soon':
      return `${st.ep} · ${st.date.slice(8, 10)}.${st.date.slice(5, 7)}`;
    default:
      return t('Чекаю на нові серії');
  }
}

/** «Історія» on Home (back at the user's request, 0.19.2): holding OK removes a title. */
function historyRow(): Row | null {
  const kept = historyCards().slice(0, 40);
  if (!kept.length) return null;
  return {
    title: t('Історія'),
    own: true,
    kept,
    all: () => openSection('history'),
    hold: (c, el) => askRemove(c, el, () => el.closest('.row')?.remove()),
    load: async (page = 1) => (page > 1 ? [] : fetchTitles(kept).then(() => historyCards().slice(0, 40))), // read again: a title may have been removed meanwhile
  };
}

/** Recently played titles, series with the last episode. */
function historyCards(): Card[] {
  const prog = new Map(progressList().map((p) => [p.card.type + p.card.id, p]));
  return localized(history()).map((c) => {
    const p = c.type === 'tv' ? prog.get(c.type + c.id) : undefined;
    const note = p ? [epName(p.label), p.total > 1 ? `${p.watched}/${p.total}` : ''].filter(Boolean).join(' · ') : '';
    return note ? { ...c, note } : c;
  });
}

/** «Для вас» — what the latest watched titles and bookmarks lead to together; nothing already known. */
function forYouRow(): Row | null {
  const films = (list: Card[]) => list.filter((c) => !isAni(c)); // AniList allows few requests
  const key = (c: Card) => c.type + c.id;
  const watched = [...progressList().map((p) => p.card), ...history()];
  const known = new Set([...watched, ...favorites()].map(key));
  const seeds = new Map(films(watched).map((c) => [key(c), c]));
  const marked = films(favorites()).filter((c) => !seeds.has(key(c)));
  const from = [...[...seeds.values()].slice(0, 6), ...marked.slice(0, 4)];
  if (from.length < 2) return null; // for one title there is «Схожі на: …»
  return { title: t('Для вас'), load: (page = 1) => forYou(from, known, page) };
}

/** «Схожі на: …» — recommendations for the 2 latest played titles; anime has its own in its section. */
function similarRows(anime: boolean): Row[] {
  const seen = new Set<string>();
  const seeds: Card[] = [];
  for (const c of [...progressList().map((p) => p.card), ...history()]) {
    const k = c.type + c.id;
    if (seen.has(k) || isAni(c) !== anime) continue;
    seen.add(k);
    seeds.push(c);
  }
  const watched = new Set(progressList().map((p) => p.card.type + p.card.id));
  return localized(seeds.slice(0, 2)).map((seed) => {
    const row: Row = {
      title: t('Схожі на: {0}', seed.title),
      own: true,
      load: async (page = 1) => {
        // the name must not hold the row for long
        const name = Promise.race([fetchTitles([seed]), new Promise((r) => setTimeout(r, 4000))]);
        const [list] = await Promise.all([recommendations(seed, page), name]);
        row.title = t('Схожі на: {0}', localized([seed])[0].title);
        return list.filter((c) => !watched.has(c.type + c.id));
      },
    };
    return row;
  });
}

export function noKeyBox() {
  return h(
    'div',
    { class: 'empty' },
    h('h1', null, t('Вітаю!')),
    h('p', null, t('Щоб бачити каталог фільмів, додай безкоштовний ключ TMDB (themoviedb.org → Settings → API).')),
    h('button', { f: true, class: 'btn primary', 'data-autofocus': '', onclick: () => openSection('settings') }, t('Відкрити налаштування')),
  );
}

function noTsBox() {
  return h(
    'div',
    { class: 'no-ts' },
    h('div', { class: 'no-ts-text' },
      h('b', null, t('Щоб дивитися, потрібен TorrServer')),
      h('span', null, t('Каталог уже працює. Lumo грає торренти через TorrServer — встанови його на комп’ютер, NAS чи сервер і впиши адресу.')),
    ),
    h('button', { f: true, class: 'btn small', onclick: () => { settingsAt('servers'); openSection('settings'); } }, t('Вказати TorrServer')),
  );
}

function rowsScreen(active: Section, rows: Row[]): Screen {
  const inner = h('div', { class: 'rows-in' }); // moved as one layer by nav.ts
  const content = h('div', { class: 'rows' }, inner);
  const s: Screen = { el: withMenu(active, content) };
  if (active === 'home') {
    // rebuild personal rows when coming back after watching something
    const sig = () =>
      JSON.stringify([
        settings().homeLayout, settings().homeLimit,
        progressList().map((p) => [p.card.id, p.label, p.watched]).slice(0, 10),
        history().slice(0, 40).map((c) => c.id),
        sortedFollows().map(({ f, st }) => [f.card.id, st.kind, st.ep]),
      ]);
    const built = sig();
    s.onShow = () => {
      if (sig() !== built) setTimeout(() => openSection('home'), 0);
    };
  }
  if (!tmdbReady() && active !== 'anime') {
    inner.appendChild(noKeyBox());
    return s;
  }
  // the public build has no TorrServer: say what is needed to watch (the catalog works anyway)
  // no TorrServer answers (the public build's default 127.0.0.1:8090 with nothing there): say what is needed to watch
  if (active === 'home' && !isLocal()) {
    const slot = h('div');
    inner.appendChild(slot);
    const answers = settings().tsUrl.trim()
      ? Promise.race([echo().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 4000))]).catch(() => false)
      : Promise.resolve(false);
    answers.then((ok) => {
      if (!ok && slot.isConnected) slot.replaceWith(noTsBox());
    });
  }
  const spin = h('div', { class: 'catalog-skeleton', role: 'status', 'aria-label': t('Завантаження…') },
    ...[0, 1].map(() => h('div', { class: 'row' }, h('div', { class: 'skeleton-title' }),
      h('div', { class: 'row-track' }, ...Array.from({ length: 9 }, () =>
        h('div', { class: 'card' }, h('div', { class: 'poster pending' })))))));
  const tail = h('div', { class: 'all-more' }); // the rows below are still loading
  const slots: HTMLElement[] = rows.map(() => h('div')); // what stands in each row's place
  append(inner, [spin, ...slots, tail]);

  // AniList answers up to 6 rows in one request and allows few requests: take whole batches there
  const [FIRST, STEP, AHEAD, BUSY] = active === 'anime' ? [6, 6, 2, 0] : [2, 1, 3, 2]; // one by one: two rows in one frame are a hitch on the TV
  // screens left below: a fast trackpad flick outruns the network (not anime: few requests allowed)
  const EDGE = isDesktop && active !== 'anime' ? 2.5 : 0.75;
  const catalog = active === 'home' ? [t('Для вас'), ...homeRows.map((r) => r.title)] : [];
  let started = 0;
  let pending = 0;
  let shown = 0;
  let nextRise = 0; // s: when the next row may begin to rise on a computer

  // Rows load at the same time but appear from top to bottom: the focus goes to the first one
  // that is there, and it must not be «Містика» at the very end. undefined = still loading.
  const lists: (Card[] | undefined)[] = rows.map(() => undefined);
  const errors: unknown[] = rows.map(() => undefined);
  const placed = rows.map(() => false);
  // A title stands in one row of a section. Not anime: filling the rows up again costs AniList requests.
  const claims = rows.map(() => new Set<string>());
  const unique = (i: number) => active !== 'anime' && !rows[i].own;
  let settled = false;
  let wait = true; // …but one slow row doesn't hold back the others for long
  let timer = 0;

  const draw = (i: number, list: Card[]) => {
    const r = rows[i];
    const limit = active === 'home' ? Number(settings().homeLimit) : 0;
    claims[i] = new Set(); // drawn again: not against its own old posters
    const taken = (k: string) => unique(i) && claims.some((has, j) => j !== i && unique(j) && has.has(k));
    const el = r.tiles ? tilesEl(r.title, r.tiles, openAll) : rowEl(r.title, list, r, r.all === false ? undefined : r.all || (() => openAll(r, list)), limit, claims[i], taken);
    slots[i].replaceWith(el);
    slots[i] = el;
    return el;
  };
  const place = () => {
    const ready = lists.indexOf(undefined) < 0 ? rows.length : lists.indexOf(undefined);
    const may = (i: number) => !wait || i <= ready;
    // nothing at all came: one message for the whole section (below), not one per row
    const any = shown > 0 || lists.some((l, i) => !!l && l.length > 0 && may(i));
    let added = -1; // the topmost row that came now
    // s: rows that come together rise one after another (on a computer also those that come one by one),
    // and all that gathered under the logo start together
    const now = performance.now() / 1000;
    let after = document.documentElement.classList.contains('starting') ? 0.1 + shown * 0.25 : Math.max(0.1, nextRise - now);
    rows.forEach((_, i) => {
      const list = lists[i];
      if (placed[i] || !list || !may(i)) return;
      if (list.length || (rows[i].tiles && any)) { // tiles alone are not a catalog: the error has to be seen
        spin.remove();
        const el = draw(i, list);
        // on a computer one below the window must be there already when a quick flick gets to it
        if (!isDesktop || el.getBoundingClientRect().top < innerHeight) {
          el.classList.add('arriving');
          el.style.animationDelay = after + 's';
          after += 0.25;
          if (isDesktop) nextRise = now + after;
          // a screen that was hidden would play it again
          el.addEventListener('animationend', (e) => e.target === el && el.classList.remove('arriving'));
        }
        shown++;
      } else if (errors[i] && any) {
        const el = failedRow(rows[i].title, () => retry(i));
        slots[i].replaceWith(el);
        slots[i] = el;
      } else return;
      placed[i] = true;
      if (added < 0) added = i;
    });
    tail.replaceChildren(...(shown && pending ? [loader()] : []));
    if (added < 0 && pending) return;
    // a row came in above the focus; one below must not move the page (touch: it is scrolled away from the focus)
    const focused = document.activeElement as HTMLElement | null;
    if (added >= 0 && focused && added < slots.findIndex((el) => el.contains(focused))) ensureVisible(focused);
    const first = placed.indexOf(true);
    if (!settled && first >= 0 && first < ready) {
      contentReady(s); // nothing more will appear above it
      settled = current() === s; // once: rows loaded later must not take the focus back to the top
    }
  };

  const start = async (i: number) => {
    const r = rows[i];
    const kept = r.kept || (catalog.includes(r.title) ? keptRow(r.title) : null);
    if (kept) lists[i] = kept; // last time's list until the fresh one comes
    pending++;
    try {
      const list = await r.load(1);
      if (catalog.includes(r.title)) keepRow(r.title, list, catalog);
      if (!kept) lists[i] = list;
      else if (list.length && !sameCards(kept, list)) refresh(i, list);
    } catch (e) {
      if (!kept) {
        lists[i] = [];
        errors[i] = e;
      }
    }
    pending--;
    if (!s.el.isConnected) return;
    place();
    if (!pending && !shown) {
      // A failed row can be retried alongside a later row that succeeds.
      if (started < rows.length) return more(FIRST);
      const error = errors.find((e) => e !== undefined);
      spin.replaceWith(errorBox(error || t('Нічого не знайдено'), () => openSection(active)));
      contentReady(s);
      return;
    }
    near();
  };

  /** Load the next rows. The ones far below wait until the user gets near them. */
  function more(n: number) {
    const to = Math.min(rows.length, started + n);
    if (started >= to) return;
    wait = true;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      wait = false;
      if (pending) place();
    }, SLOW_ROW);
    while (started < to) start(started++);
    place(); // what is kept from last time
  }

  function near() {
    if (started >= rows.length || pending > BUSY) return; // BUSY: a slow row or two don't hold it up
    const left = content.scrollHeight - content.scrollTop - content.clientHeight;
    const at = slots.findIndex((el) => el.contains(document.activeElement));
    if (left < content.clientHeight * EDGE || (at >= 0 && at + AHEAD >= started)) more(STEP);
  }

  /** The fresh list came after last time's one is on the screen. Never under the user's hands. */
  function refresh(i: number, list: Card[]) {
    if (!placed[i]) {
      lists[i] = list;
      return;
    }
    const old = slots[i];
    const focused = document.activeElement;
    const has = old.contains(focused);
    const scroller = old.querySelector<HTMLElement>('.row-scroll');
    if (current() !== s || (has && s.touched) || (scroller && scroller.scrollLeft > 0)) return; // next time
    lists[i] = list;
    draw(i, list);
    const first = has && slots[i].querySelector<HTMLElement>('.row-track > .f');
    if (first) focusEl(first);
  }

  /** «Спробувати ще» in a row that did not load: the others that failed are asked again too. */
  let retrying = false;
  async function retry(pressed: number) {
    if (retrying) return;
    retrying = true;
    const failed = errors.map((e, i) => (e === undefined ? -1 : i)).filter((i) => i >= 0);
    await Promise.all(
      failed.map(async (i) => {
        try {
          const list = await rows[i].load(1);
          errors[i] = undefined;
          lists[i] = list;
          const had = slots[i].contains(document.activeElement);
          if (list.length) draw(i, list);
          else slots[i].remove();
          if (had && current() === s) {
            const first = slots[i].querySelector<HTMLElement>('.row-track > .f');
            if (first && list.length) focusEl(first);
            else focusFirst(s.el);
          }
        } catch (e) {
          errors[i] = e;
          if (i === pressed) toast(e instanceof Error ? e.message : String(e), 4000);
        }
      }),
    );
    retrying = false;
  }

  // Let the focus transition start before measuring or adding more rows.
  let pendingNear = 0;
  const scheduleNear = () => {
    if (pendingNear || started >= rows.length) return;
    pendingNear = window.setTimeout(() => {
      pendingNear = 0;
      if (current() === s) near();
    }, 120);
  };
  content.addEventListener('scroll', scheduleNear, { passive: true });
  content.addEventListener('focusin', scheduleNear);
  more(FIRST);
  // The next two are below the screen and wait until these have risen: a hitch on the TV otherwise. Under the logo nothing moves yet.
  if (active !== 'anime') setTimeout(() => s.el.isConnected && more(4 - started), document.documentElement.classList.contains('starting') ? 0 : 1700);
  return s;
}

/** A row whose first page did not load: its title stays, with a button to ask again. */
function failedRow(title: string, again: () => void): HTMLElement {
  return h(
    'section',
    { class: 'row row-failed' },
    h('h2', null, title),
    h('button', { f: true, class: 'btn small', onclick: again }, t('Спробувати ще')),
  );
}

/** Holding OK on a history card. `last`: the last card has been removed. */
function askRemove(c: Card, el: HTMLElement, last: () => void) {
  removeHistory(c);
  toast(t('Видалено з історії: ') + c.title);
  const screen = el.closest<HTMLElement>('.screen');
  const near = (el.nextElementSibling || el.previousElementSibling) as HTMLElement | null;
  if (near) focusEl(near);
  else last();
  el.remove();
  relight();
  if (!near && screen) focusFirst(screen);
}

function libraryScreen(active: Section, title: string, src: () => Card[], emptyText: string, removable = false): Screen {
  const inner = h('div', { class: 'grid-in' }); // moved as one layer by nav.ts
  const content = h('div', { class: 'page grid-page' }, inner);
  if (active === 'favorites') content.classList.add('favorites-grid');
  const s: Screen = { el: withMenu(active, content) };
  let shown: Card[] = [];
  const render = (list: Card[]) => {
    shown = list;
    inner.innerHTML = '';
    inner.appendChild(h('h1', null, title));
    if (removable && list.length) inner.appendChild(h('p', { class: 'muted hint' }, isTouch() ? t('Утримуй постер, щоб видалити його з історії.') : t('Утримуй OK на тайтлі, щоб видалити його з історії.')));
    inner.appendChild(
      list.length
        ? gridEl(list, removable ? (c, el) => {
            shown.splice(shown.indexOf(c), 1);
            askRemove(c, el, () => render([]));
          } : undefined)
        : h('p', { class: 'muted' }, emptyText),
    );
    relight();
  };
  render(src());
  s.onShow = () => {
    const list = src();
    if (sameCards(shown, list)) return;
    // Back restores lastFocus after onShow. A poster menu can also refresh the live grid.
    const live = content.contains(document.activeElement);
    const activeCard = live ? document.activeElement : s.lastFocus;
    const grid = content.querySelector('.grid');
    const index = grid ? Array.prototype.indexOf.call(grid.children, activeCard) : -1;
    const old = shown[index];
    const top = content.scrollTop;
    render(list);
    content.scrollTop = top;
    if (!old) return;
    const same = list.findIndex((c) => c.type === old.type && c.id === old.id);
    const target = same >= 0 ? same : Math.min(index, list.length - 1);
    s.lastFocus = content.querySelectorAll<HTMLElement>('.grid > .card')[target] ?? null;
    if (!live) return; // the router will focus the replacement on Back
    if (s.lastFocus) focusEl(s.lastFocus);
    else focusFirst(s.el);
  };
  (async () => {
    const list = src();
    for (let i = 0; i < list.length && (!i || s.el.isConnected); i += 40) {
      await fetchTitles(list.slice(i, i + 40));
      if (current() === s) s.onShow!();
    }
  })();
  return s;
}
