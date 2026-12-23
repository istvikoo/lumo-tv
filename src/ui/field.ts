import { h } from './dom';
import { focusEl } from '../nav';

/** Row of toggle chips; OK selects. */
export function chips<T extends string>(
  items: { id: T; label: string }[],
  active: () => T,
  onSelect: (id: T) => void,
): HTMLElement {
  const wrap = h('div', { class: 'chips' });
  const render = () => {
    wrap.innerHTML = '';
    for (const it of items) {
      wrap.appendChild(
        h(
          'div',
          {
            f: true,
            class: 'chip' + (it.id === active() ? ' active' : ''),
            onclick: () => {
              onSelect(it.id);
              const idx = items.indexOf(it);
              render();
              focusEl(wrap.children[idx] as HTMLElement);
            },
          },
          it.label,
        ),
      );
    }
  };
  render();
  return wrap;
}
