import { h, toast } from './dom';
import { openSection, type Section } from '../screens/sections';
import { unseenReady } from '../follows';
import { read, write } from '../store';
import { mergeOrder } from '../next';
import { grabKeys, onHold } from '../input';
import { focusEl, restEl } from '../nav';
import { isTouch } from '../platforms/detect';
import { t } from '../i18n';

const ICONS: Record<Section | 'more', string> = {
  home: '<path d="M3 11l9-8 9 8v10h-6v-6H9v6H3z"/>',
  movies: '<path d="M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4"/>',
  tv: '<path d="M3 6h18v12H3zM8 21h8M12 3l-3 3h6z"/>',
  cartoons:
    '<circle cx="12" cy="13" r="7"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M10 12h.01M14 12h.01M10 16c1 1 3 1 4 0"/>',
  anime: '<path d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M16 16l5 5"/>',
  updates: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 22h4"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  favorites: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
};

const LABELS: [Section, string][] = [
  ['home', t('Головна')],
  ['movies', t('Фільми')],
  ['tv', t('Серіали')],
  ['cartoons', t('Мультфільми')],
  ['anime', t('Аніме')],
  ['search', t('Пошук')],
  ['updates', t('Оновлення')],
  ['favorites', t('Закладки')],
  ['history', t('Історія')],
  ['settings', t('Налаштування')],
];

const ORDER = 'menu-order';
/** Phone portrait: these four stay in the bottom bar, the rest is under «Ще» (0.26.0). Moved menu = its first four. */
const PHONE_BAR: Section[] = ['home', 'movies', 'tv', 'search'];
const BAR_SIZE = 4;
const menuItems = () => {
  const order = mergeOrder(read<unknown>(ORDER, []), LABELS.map(([id]) => id));
  return order.map((id) => LABELS.find((x) => x[0] === id)!);
};
/** The saved order may be the usual one: a section was picked up and put down where it was. */
export const menuMoved = () => menuItems().some(([id], i) => id !== LABELS[i][0]);
export const resetMenu = () => write(ORDER, []);

/**
 * Holding OK on a section: up / down move it, OK or Back puts it down. With a mouse or a
 * finger: press the place where it should go, then the section itself (or anywhere else).
 */
function moveItem(menu: HTMLElement, el: HTMLElement) {
  const items = () =>
    Array.from(menu.querySelectorAll<HTMLElement>('.menu-item')).filter((x) => x.offsetParent !== null);
  const place = (to: HTMLElement | undefined) => {
    if (!to || to === el) return;
    const all = items();
    if (all.indexOf(to) < all.indexOf(el)) to.before(el);
    else to.after(el);
    focusEl(el); // moving an element in the page takes the focus away
  };
  const finish = () => {
    grabKeys(null);
    document.removeEventListener('click', onClick, true);
    el.classList.remove('moving');
    if (!el.isConnected) return;
    write(ORDER, Array.from(menu.querySelectorAll('.menu-item')).map((x) => x.getAttribute('data-id')));
    toast(t('Порядок розділів збережено'));
  };
  const onClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const to = (e.target as HTMLElement).closest<HTMLElement>('.menu-item');
    if (to && to !== el && menu.contains(to)) place(to);
    else finish();
  };
  el.classList.add('moving');
  focusEl(el);
  document.addEventListener('click', onClick, true);
  grabKeys((k) => {
    if (!el.isConnected || k === 'ok' || k === 'back') return finish();
    const all = items();
    place(all[all.indexOf(el) + (k === 'up' || k === 'left' ? -1 : 1)]);
  });
  toast(t('Переміщуй кнопками ↑ ↓, потім натисни OK'), 4000);
}

function icon(s: Section | 'more') {
  return h('span', {
    class: 'icon',
    html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[s]}</svg>`,
  });
}

/** Number of new episodes that can be started, on the «Оновлення» icon. */
function paintBadge(el: HTMLElement, n = unseenReady()) {
  // n = what has not been seen in «Оновлення» yet
  el.textContent = n > 9 ? '9+' : n ? String(n) : '';
}
const repaint = () => {
  const n = unseenReady(); // once for all of them
  document.querySelectorAll<HTMLElement>('.menu-badge').forEach((el) => paintBadge(el, n));
};
document.addEventListener('lumo:follows', repaint);
document.addEventListener('lumo:badge', repaint);

/** Sections in the phone's bottom bar; the others go under «Ще». */
function barIds(): Section[] {
  return menuMoved() ? menuItems().slice(0, BAR_SIZE).map(([id]) => id) : PHONE_BAR;
}

/** «Ще» on the phone: the sections that don't fit the bottom bar, big and with names. */
function openMore(active: Section) {
  const bar = barIds();
  const rest = menuItems().filter(([id]) => !bar.includes(id));
  const prev = document.activeElement as HTMLElement | null;
  const close = () => {
    grabKeys(null);
    overlay.classList.remove('show');
    setTimeout(() => overlay.remove(), 180);
    if (prev?.isConnected) restEl(prev);
  };
  const sheet = h(
    'div',
    { class: 'more-sheet' },
    h('div', { class: 'more-grip' }),
    h(
      'div',
      { class: 'more-grid' },
      rest.map(([id, label]) => {
        const badge = id === 'updates' ? h('span', { class: 'menu-badge' }) : null;
        if (badge) paintBadge(badge);
        return h(
          'div',
          {
            f: true,
            class: 'more-item' + (id === active ? ' active' : ''),
            onclick: () => {
              close();
              openSection(id);
            },
          },
          icon(id),
          badge,
          h('span', { class: 'more-label' }, label),
        );
      }),
    ),
  );
  const overlay: HTMLElement = h('div', { class: 'more-overlay', onclick: (e: MouseEvent) => e.target === overlay && close() }, sheet);
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('show'));
  grabKeys((k) => {
    if (k === 'back') close();
    else if (k === 'ok') (document.activeElement as HTMLElement | null)?.click();
  });
}

/** Root screens: side menu + scrollable content. On a phone held upright it is the bottom bar. */
export function withMenu(active: Section, content: HTMLElement): HTMLElement {
  const badge = h('span', { class: 'menu-badge' });
  paintBadge(badge);
  const bar = barIds();
  const hiddenActive = !bar.includes(active);
  const moreBadge = bar.includes('updates') ? null : h('span', { class: 'menu-badge' });
  if (moreBadge) paintBadge(moreBadge);
  const more = h(
    'div',
    { class: 'menu-item m-more' + (hiddenActive ? ' active' : ''), onclick: () => openMore(active) },
    icon('more'),
    moreBadge,
    h('span', { class: 'label' }, t('Ще')),
  );
  const menu: HTMLElement = h(
    'nav',
    { class: 'menu' },
    h('div', { class: 'menu-in' }, // ready at its full width behind the edge of the closed menu (styles.css)
      h('div', { class: 'logo' }, 'Lumo'),
      menuItems().map(([id, label]) => {
        const item: HTMLElement = h(
          'div',
          {
            f: true,
            'data-id': id,
            class: `menu-item m-${id}` + (id === active ? ' active' : '') + (bar.includes(id) ? ' in-bar' : ' in-more'),
            style: bar.includes(id) ? `--bar-order: ${bar.indexOf(id)}` : null,
            onclick: () => openSection(id),
          },
          icon(id),
          id === 'updates' ? badge : null,
          h('span', { class: 'label' }, label),
        );
        // moved with ↑ ↓ of a remote: a finger has nothing to do it with
        return onHold(item, () => isTouch() || moveItem(menu, item));
      }),
      more,
    ),
  );
  content.classList.add('content');
  return h('div', { class: 'with-menu' }, menu, content);
}
