import { h } from './dom';
import { focusEl } from '../nav';
import { askText } from './modal';
import { isAndroid } from '../platform';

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
