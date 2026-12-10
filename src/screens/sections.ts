import { h, append, loader, errorBox } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { rowEl, gridEl } from '../ui/card';
import { homeRows, movieRows, tvRows, cartoonRows, tmdbReady, type Row } from '../api/tmdb';
import { animeRows, isAni } from '../api/anilist';
import { recommendations } from '../api/title';
import { settings, favorites, history, removeHistory, progressList, type Card } from '../store';
import { reset, contentReady, type Screen } from '../router';
import { epName } from '../episodes';
import { searchScreen } from './search';
import { updatesScreen } from './updates';
import { sortedFollows, type Status } from '../follows';
import { askChoice } from '../ui/modal';
import { toast } from '../ui/dom';
import { ensureVisible, focusEl, focusFirst } from '../nav';
import { settingsScreen, settingsAt } from './settings';
import { isLocal, echo } from '../api/torrserver';
import { openAll } from './all';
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
    case 'home':
      return rowsScreen(id, [updatesRow(), historyRow(), ...homeRows, ...similarRows(false)].filter((r): r is Row => !!r));
    case 'movies':
      return rowsScreen(id, movieRows);
    case 'tv':
      return rowsScreen(id, tvRows());
    case 'cartoons':
      return rowsScreen(id, cartoonRows());
    case 'anime':
      return rowsScreen(id, [...animeRows(), ...similarRows(true)]);
    case 'search':
      return searchScreen();
    case 'updates':
      return updatesScreen();
    case 'favorites':
      return libraryScreen(id, t('Закладки'), favorites, t('Тут з’являться фільми, які ти додаси в закладки.'));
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
  return {
    title: t('Оновлення'),
    all: () => openSection('updates'),
    load: async (page = 1) =>
      page > 1 ? [] : list.map(({ f, st }) => ({ ...f.card, note: updateNote(st), ...newMark(st) })),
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
  const list = historyCards();
  if (!list.length) return null;
  return {
    title: t('Історія'),
    all: () => openSection('history'),
    hold: (c, el) => askRemove(c, el, () => el.closest('.row')?.remove()),
    load: async (page = 1) => (page > 1 ? [] : list.slice(0, 40)),
  };
}

/** Recently played titles, series with the last episode. */
function historyCards(): Card[] {
  const prog = new Map(progressList().map((p) => [p.card.type + p.card.id, p]));
  return history().map((c) => {
    const p = c.type === 'tv' ? prog.get(c.type + c.id) : undefined;
    const note = p ? [epName(p.label), p.total > 1 ? `${p.watched}/${p.total}` : ''].filter(Boolean).join(' · ') : '';
    return note ? { ...c, note } : c;
  });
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
  return seeds.slice(0, 2).map((seed) => ({
    title: t('Схожі на: {0}', seed.title),
    load: async (page = 1) =>
      (await recommendations(seed, page)).filter((c) => !watched.has(c.type + c.id)),
  }));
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
  const content = h('div', { class: 'rows' });
  const s: Screen = { el: withMenu(active, content) };
  if (active === 'home') {
    // rebuild personal rows when coming back after watching something
    const sig = () =>
      JSON.stringify([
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
    content.appendChild(noKeyBox());
    return s;
  }
  // the public build has no TorrServer: say what is needed to watch (the catalog works anyway)
  // no TorrServer answers (the public build's default 127.0.0.1:8090 with nothing there): say what is needed to watch
  if (active === 'home' && !isLocal()) {
    const slot = h('div');
    content.appendChild(slot);
    const answers = settings().tsUrl.trim()
      ? Promise.race([echo().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 4000))]).catch(() => false)
      : Promise.resolve(false);
    answers.then((ok) => {
      if (!ok && slot.isConnected) slot.replaceWith(noTsBox());
    });
  }
  const spin = loader();
  const slots = rows.map(() => h('div'));
  append(content, [spin, ...slots]);
  let pending = rows.length;
  let shown = 0;
  let firstError: unknown = null;

  // Rows load at the same time but appear from top to bottom: the focus goes to the first one
  // that is there, and it must not be «Містика» at the very end. undefined = still loading.
  const lists: (Card[] | undefined)[] = rows.map(() => undefined);
  const placed = rows.map(() => false);
  let wait = true; // …but one slow row doesn't hold back the others for long
  const place = () => {
    const ready = lists.indexOf(undefined) < 0 ? rows.length : lists.indexOf(undefined);
    let added = false;
    rows.forEach((r, i) => {
      const list = lists[i];
      if (placed[i] || !list || !list.length || (wait && i > ready)) return;
      placed[i] = true;
      slots[i].replaceWith(rowEl(r.title, list, r, r.all === false ? undefined : r.all || (() => openAll(r, list))));
      shown++;
      added = true;
      spin.remove();
    });
    if (!added && pending) return;
    const focused = document.activeElement as HTMLElement | null;
    if (added && focused && content.contains(focused)) ensureVisible(focused); // a row came in above
    const first = placed.indexOf(true);
    if (first >= 0 && first < ready) contentReady(s); // nothing more will appear above it
  };
  setTimeout(() => {
    wait = false;
    if (pending) place();
  }, SLOW_ROW);

  rows.forEach(async (r, i) => {
    try {
      lists[i] = await r.load(1);
    } catch (e) {
      lists[i] = [];
      firstError = firstError || e;
    }
    pending--;
    place();
    if (!pending && !shown) {
      spin.replaceWith(errorBox(firstError || t('Нічого не знайдено'), () => openSection(active)));
      contentReady(s);
    }
  });
  return s;
}

/** Holding OK on a history card. `last`: the last card has been removed. */
async function askRemove(c: Card, el: HTMLElement, last: () => void) {
  const answer = await askChoice(c.title, [
    { id: 'remove', label: t('Видалити з історії') },
    { id: 'cancel', label: t('Скасувати') },
  ]);
  if (answer !== 'remove') return;
  removeHistory(c);
  toast(t('Видалено з історії: ') + c.title);
  const screen = el.closest<HTMLElement>('.screen');
  const near = (el.nextElementSibling || el.previousElementSibling) as HTMLElement | null;
  if (near) focusEl(near);
  else last();
  el.remove();
  if (!near && screen) focusFirst(screen);
}

function libraryScreen(active: Section, title: string, src: () => any[], emptyText: string, removable = false): Screen {
  const content = h('div', { class: 'page' });
  const s: Screen = { el: withMenu(active, content) };
  const render = () => {
    content.innerHTML = '';
    const list = src();
    content.appendChild(h('h1', null, title));
    if (removable && list.length) content.appendChild(h('p', { class: 'muted hint' }, t('Утримуй OK на тайтлі, щоб видалити його з історії.')));
    content.appendChild(
      list.length
        ? gridEl(list, removable ? (c, el) => askRemove(c, el, render) : undefined)
        : h('p', { class: 'muted' }, emptyText),
    );
  };
  render();
  s.onShow = render; // refresh after coming back from a details screen
  return s;
}
