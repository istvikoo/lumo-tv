import { h } from './dom';
import { openSection, type Section } from '../screens/sections';
import { readyFollows } from '../follows';

const ICONS: Record<Section, string> = {
  home: '<path d="M3 11l9-8 9 8v10h-6v-6H9v6H3z"/>',
  movies: '<path d="M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4"/>',
  tv: '<path d="M3 6h18v12H3zM8 21h8M12 3l-3 3h6z"/>',
  cartoons:
    '<circle cx="12" cy="13" r="7"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M10 12h.01M14 12h.01M10 16c1 1 3 1 4 0"/>',
  anime: '<path d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M16 16l5 5"/>',
  updates: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 22h4"/>',
  favorites: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
};

const MENU: [Section, string][] = [
  ['home', 'Головна'],
  ['movies', 'Фільми'],
  ['tv', 'Серіали'],
  ['cartoons', 'Мультфільми'],
  ['anime', 'Аніме'],
  ['search', 'Пошук'],
  ['updates', 'Оновлення'],
  ['favorites', 'Закладки'],
  ['history', 'Історія'],
  ['settings', 'Налаштування'],
];

function icon(s: Section) {
  return h('span', {
    class: 'icon',
    html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[s]}</svg>`,
  });
}

/** Number of new episodes that can be started, on the «Оновлення» icon. */
function paintBadge(el: HTMLElement) {
  const n = readyFollows().length;
  el.textContent = n > 9 ? '9+' : n ? String(n) : '';
}
document.addEventListener('lumo:follows', () =>
  document.querySelectorAll<HTMLElement>('.menu-badge').forEach(paintBadge),
);

/** Root screens: side menu + scrollable content. */
export function withMenu(active: Section, content: HTMLElement): HTMLElement {
  const badge = h('span', { class: 'menu-badge' });
  paintBadge(badge);
  const menu = h(
    'nav',
    { class: 'menu' },
    h('div', { class: 'logo' }, 'Lumo'),
    MENU.map(([id, label]) =>
      h(
        'div',
        {
          f: true,
          class: `menu-item m-${id}` + (id === active ? ' active' : ''),
          onclick: () => openSection(id),
        },
        icon(id),
        id === 'updates' ? badge : null,
        h('span', { class: 'label' }, label),
      ),
    ),
  );
  content.classList.add('content');
  return h('div', { class: 'with-menu' }, menu, content);
}
