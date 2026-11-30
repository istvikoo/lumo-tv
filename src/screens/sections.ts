import { h, append, loader, errorBox } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { rowEl, gridEl } from '../ui/card';
import { homeRows, movieRows, tvRows, animeRows, cartoonRows, recommendations, type Row } from '../api/tmdb';
import { settings, favorites, history, removeHistory, progressList, type Card } from '../store';
import { reset, contentReady, type Screen } from '../router';
import { searchScreen } from './search';
import { updatesScreen } from './updates';
import { sortedFollows, type Status } from '../follows';
import { askChoice } from '../ui/modal';
import { toast } from '../ui/dom';
import { focusEl, focusFirst } from '../nav';
import { settingsScreen } from './settings';

export type Section = 'home' | 'movies' | 'tv' | 'cartoons' | 'anime' | 'search' | 'updates' | 'favorites' | 'history' | 'settings';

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
      return rowsScreen(id, [updatesRow(), historyRow(), ...homeRows, ...similarRows()].filter((r): r is Row => !!r));
    case 'movies':
      return rowsScreen(id, movieRows);
    case 'tv':
      return rowsScreen(id, tvRows());
    case 'cartoons':
      return rowsScreen(id, cartoonRows());
    case 'anime':
      return rowsScreen(id, animeRows());
    case 'search':
      return searchScreen();
    case 'updates':
      return updatesScreen();
    case 'favorites':
      return libraryScreen(id, 'Закладки', favorites, 'Тут з’являться фільми, які ти додаси в закладки.');
    case 'history':
      return libraryScreen(id, 'Історія', history, 'Тут з’являться фільми й серіали, які ти вмикав.', true);
    case 'settings':
      return settingsScreen();
  }
}

/** «Оновлення»: every followed show and what is new there, the ones that can be started first. */
function updatesRow(): Row | null {
  const list = sortedFollows().filter(({ st }) => st.kind !== 'done');
  if (!list.length) return null;
  return {
    title: 'Оновлення',
    load: async (page = 1) => (page > 1 ? [] : list.map(({ f, st }) => ({ ...f.card, note: updateNote(st) }))),
  };
}

function updateNote(st: Status): string {
  switch (st.kind) {
    case 'ready':
      return ['▶ ' + st.ep, st.offer.quality].filter(Boolean).join(' · ');
    case 'alt':
      return st.ep + ' · інша роздача';
    case 'own':
      return st.ep + ' · можна дивитися';
    case 'choose':
    case 'wait':
      return st.ep + ' · вийшла';
    case 'soon':
      return `${st.ep} · ${st.date.slice(8, 10)}.${st.date.slice(5, 7)}`;
    default:
      return 'Чекаю на нові серії';
  }
}

/** «Історія»: recently played titles, with the last episode if any. */
function historyRow(): Row | null {
  const hist = history();
  if (!hist.length) return null;
  const prog = new Map(progressList().map((p) => [p.card.type + p.card.id, p]));
  return {
    title: 'Історія',
    hold: (c, el) => askRemove(c, el, () => el.closest('.row')?.remove()),
    // phones have no room for «Історія» in the bottom bar
    action: { label: 'Уся історія', run: () => openSection('history') },
    load: async (page = 1) =>
      page > 1
        ? []
        : hist.slice(0, 40).map((c) => {
            const p = prog.get(c.type + c.id);
            // episode progress only makes sense for series (a film's extra files are samples/extras)
            const note =
              p && c.type === 'tv'
                ? [p.label, p.total > 1 ? `${p.watched}/${p.total}` : ''].filter(Boolean).join(' · ')
                : '';
            return note ? { ...c, note } : c;
          }),
  };
}

/** «Схожі на: …» — recommendations for the 2 latest played titles. */
function similarRows(): Row[] {
  const seen = new Set<string>();
  const seeds: Card[] = [];
  for (const c of [...progressList().map((p) => p.card), ...history()]) {
    const k = c.type + c.id;
    if (seen.has(k)) continue;
    seen.add(k);
    seeds.push(c);
  }
  const watched = new Set(progressList().map((p) => p.card.type + p.card.id));
  return seeds.slice(0, 2).map((seed) => ({
    title: `Схожі на: ${seed.title}`,
    load: async (page = 1) =>
      (await recommendations(seed.type, seed.id, page)).filter((c) => !watched.has(c.type + c.id)),
  }));
}

export function noKeyBox() {
  return h(
    'div',
    { class: 'empty' },
    h('h1', null, 'Вітаю!'),
    h('p', null, 'Щоб бачити каталог фільмів, додай безкоштовний ключ TMDB (themoviedb.org → Settings → API).'),
    h('button', { f: true, class: 'btn primary', 'data-autofocus': '', onclick: () => openSection('settings') }, 'Відкрити налаштування'),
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
        sortedFollows().map(({ f, st }) => [f.card.id, st.kind, st.ep]),
      ]);
    const built = sig();
    s.onShow = () => {
      if (sig() !== built) setTimeout(() => openSection('home'), 0);
    };
  }
  if (!settings().tmdbKey.trim()) {
    content.appendChild(noKeyBox());
    return s;
  }
  const spin = loader();
  const slots = rows.map(() => h('div'));
  append(content, [spin, ...slots]);
  let pending = rows.length;
  let shown = 0;
  let firstError: unknown = null;

  rows.forEach(async (r, i) => {
    try {
      const list = await r.load(1);
      if (list.length) {
        slots[i].replaceWith(rowEl(r.title, list, r));
        shown++;
        spin.remove();
        contentReady(s);
      }
    } catch (e) {
      firstError = firstError || e;
    }
    if (--pending === 0 && !shown) {
      spin.replaceWith(errorBox(firstError || 'Нічого не знайдено', () => openSection(active)));
      contentReady(s);
    }
  });
  return s;
}

/** Holding OK on a history card. `last`: the last card has been removed. */
async function askRemove(c: Card, el: HTMLElement, last: () => void) {
  const answer = await askChoice(c.title, [
    { id: 'remove', label: 'Видалити з історії' },
    { id: 'cancel', label: 'Скасувати' },
  ]);
  if (answer !== 'remove') return;
  removeHistory(c);
  toast('Видалено з історії: ' + c.title);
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
    if (removable && list.length) content.appendChild(h('p', { class: 'muted hint' }, 'Утримуй OK на тайтлі, щоб видалити його з історії.'));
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
