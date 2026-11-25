import { h, append, loader, errorBox } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { rowEl, gridEl } from '../ui/card';
import { homeRows, movieRows, tvRows, animeRows, recommendations, type Row } from '../api/tmdb';
import { settings, favorites, history, continueList, progressList, type Card } from '../store';
import { reset, contentReady, type Screen } from '../router';
import { searchScreen } from './search';
import { settingsScreen } from './settings';

export type Section = 'home' | 'movies' | 'tv' | 'anime' | 'search' | 'favorites' | 'history' | 'settings';

export function openSection(id: Section) {
  reset(make(id));
}

function make(id: Section): Screen {
  switch (id) {
    case 'home':
      // «У тренді» always first, then personal rows, then the rest
      return rowsScreen(id, [homeRows[0], ...personalRows(), ...homeRows.slice(1)]);
    case 'movies':
      return rowsScreen(id, movieRows);
    case 'tv':
      return rowsScreen(id, tvRows);
    case 'anime':
      return rowsScreen(id, animeRows());
    case 'search':
      return searchScreen();
    case 'favorites':
      return libraryScreen(id, 'Закладки', favorites, 'Тут з’являться фільми, які ти додаси в закладки.');
    case 'history':
      return libraryScreen(id, 'Історія', history, 'Тут з’являться фільми, які ти відкривав.');
    case 'settings':
      return settingsScreen();
  }
}

/** Rows built from what this device has watched / opened. */
function personalRows(): Row[] {
  const rows: Row[] = [];
  const cont = continueList();
  if (cont.length) {
    rows.push({
      title: 'Продовжити перегляд',
      load: async (page = 1) =>
        page > 1
          ? []
          : cont.map((p) => ({
              ...p.card,
              note: [p.label, p.total > 1 ? `${p.watched}/${p.total}` : ''].filter(Boolean).join(' · ') || 'переглянуто',
            })),
    });
  }
  // "Because you watched": most recent watched titles first, then opened ones
  const seen = new Set<string>();
  const seeds: Card[] = [];
  for (const c of [...progressList().map((p) => p.card), ...history()]) {
    const k = c.type + c.id;
    if (seen.has(k)) continue;
    seen.add(k);
    seeds.push(c);
  }
  const watched = new Set(progressList().map((p) => p.card.type + p.card.id));
  for (const seed of seeds.slice(0, 2)) {
    rows.push({
      title: `Бо ти дивився «${seed.title}»`,
      load: async (page = 1) =>
        (await recommendations(seed.type, seed.id, page)).filter((c) => !watched.has(c.type + c.id)),
    });
  }
  return rows;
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
    const sig = () => JSON.stringify(progressList().map((p) => [p.card.id, p.label, p.watched]).slice(0, 10));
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

function libraryScreen(active: Section, title: string, src: () => any[], emptyText: string): Screen {
  const content = h('div', { class: 'page' });
  const s: Screen = { el: withMenu(active, content) };
  const render = () => {
    content.innerHTML = '';
    const list = src();
    content.appendChild(h('h1', null, title));
    content.appendChild(list.length ? gridEl(list) : h('p', { class: 'muted' }, emptyText));
  };
  render();
  s.onShow = render; // refresh after coming back from a details screen
  return s;
}
