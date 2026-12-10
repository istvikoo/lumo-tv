import { h } from './dom';
import { focusEl } from '../nav';
import { askText } from './modal';
import { isAndroid } from '../platform';
import { t } from '../i18n';

/**
 * Text field for a TV remote. Pressing OK opens the native input dialog
 * (Capacitor implements window.prompt as an Android AlertDialog with the
 * system keyboard / voice input), which works far better on TV than <input>.
 */
export function textField(opts: {
  label: string;
  value: () => string;
  onChange: (v: string) => void;
  placeholder?: string;
  secret?: boolean;
  autofocus?: boolean;
}): HTMLElement {
  const valueEl = h('span', { class: 'field-value' });
  const render = () => {
    const v = opts.value();
    valueEl.textContent = v ? (opts.secret ? '•'.repeat(Math.min(v.length, 12)) : v) : opts.placeholder || '—';
    valueEl.classList.toggle('placeholder', !v);
  };
  render();
  const el = h(
    'div',
    {
      f: true,
      class: 'field',
      'data-autofocus': opts.autofocus ? '' : null,
      onclick: async () => {
        // TV: native Android dialog (system keyboard + voice); elsewhere: our own dialog
        const v = isAndroid ? window.prompt(opts.label, opts.value()) : await askText(opts.label, opts.value(), opts.secret);
        if (v === null) return;
        opts.onChange(v.trim());
        render();
      },
    },
    h('span', { class: 'field-label' }, opts.label),
    valueEl,
  );
  (el as any).refresh = render;
  return el;
}

export interface SelectItem {
  id: string;
  label: string;
}

/**
 * Closed list: OK opens it right below, choosing closes it again. `items` is shown at once,
 * `load` may bring a fuller list. `onOpen` gets a function that closes it (null = closed).
 */
export function selectField(opts: {
  label: string;
  value: () => string;
  items: () => SelectItem[];
  load: () => Promise<{ items: SelectItem[]; note: string }>;
  onSelect: (id: string) => void;
  onOpen: (close: (() => void) | null) => void;
}): { el: HTMLElement; field: HTMLElement } {
  const arrow = h('span', { class: 'select-arrow' }, '▼');
  const shown = opts.items().find((x) => x.id === opts.value())?.label || opts.value();
  let panel: HTMLElement | null = null;

  const close = () => {
    panel?.remove();
    panel = null;
    arrow.textContent = '▼';
    opts.onOpen(null);
    focusEl(field);
  };

  const open = async () => {
    const box = (panel = h('div', { class: 'select-list' }));
    const fill = (items: SelectItem[], note: string) => {
      const active = document.activeElement as HTMLElement | null;
      const focused = active && box.contains(active) ? active.getAttribute('data-id') : null;
      box.innerHTML = '';
      box.appendChild(
        h(
          'div',
          { class: 'chips', 'data-enter-active': '' },
          items.map((x) =>
            h(
              'div',
              {
                f: true,
                class: 'chip' + (x.id === opts.value() ? ' active' : ''),
                'data-id': x.id,
                onclick: () => {
                  close(); // first: the focus must be on the field when the page is redrawn
                  opts.onSelect(x.id);
                },
              },
              x.label,
            ),
          ),
        ),
      );
      if (note) box.appendChild(h('div', { class: 'select-note muted' }, note));
      if (focused === null) return;
      const all = Array.from(box.querySelectorAll<HTMLElement>('.chip'));
      const same = all.find((e) => e.getAttribute('data-id') === focused) || all[0];
      if (same) focusEl(same);
    };
    arrow.textContent = '▲';
    el.appendChild(box);
    opts.onOpen(close);
    fill(opts.items(), t('Оновлюю список…'));
    const first = box.querySelector<HTMLElement>('.chip.active') || box.querySelector<HTMLElement>('.chip');
    if (first) focusEl(first);
    const r = await opts.load();
    if (panel === box) fill(r.items, r.note); // still open
  };

  const field = h(
    'div',
    { f: true, class: 'field', onclick: () => (panel ? close() : open()) },
    h('span', { class: 'field-label' }, opts.label),
    h('span', { class: 'field-value' }, shown),
    arrow,
  );
  const el = h('div', { class: 'select' }, field);
  return { el, field };
}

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
