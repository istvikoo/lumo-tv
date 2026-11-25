import { h, append, loader, errorBox } from '../ui/dom';
import { withMenu } from '../ui/layout';
import { rowEl, gridEl } from '../ui/card';
import { homeRows, movieRows, tvRows, type Row } from '../api/tmdb';
import { settings, favorites, history } from '../store';
import { reset, contentReady, type Screen } from '../router';
import { searchScreen } from './search';
import { settingsScreen } from './settings';

export type Section = 'home' | 'movies' | 'tv' | 'search' | 'favorites' | 'history' | 'settings';

export function openSection(id: Section) {
  reset(make(id));
}

function make(id: Section): Screen {
  switch (id) {
    case 'home':
      return rowsScreen(id, homeRows);
    case 'movies':
      return rowsScreen(id, movieRows);
    case 'tv':
      return rowsScreen(id, tvRows);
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
