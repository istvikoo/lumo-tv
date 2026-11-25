import { h } from './dom';
import { focusEl } from '../nav';

/**
 * Text input dialog with a real <input>. Used on macOS / browser
 * (Electron has no window.prompt). Resolves null on cancel.
 */
export function askText(label: string, value: string, secret = false): Promise<string | null> {
  return new Promise((resolve) => {
    const prev = document.activeElement as HTMLElement | null;
    const input = h('input', {
      class: 'modal-input',
      type: secret ? 'password' : 'text',
      value,
      spellcheck: false,
      autocomplete: 'off',
    }) as HTMLInputElement;
    const done = (v: string | null) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      if (prev && document.body.contains(prev)) focusEl(prev);
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') done(input.value);
      else if (e.key === 'Escape') done(null);
      else return; // let the input handle typing / arrows
      e.preventDefault();
      e.stopPropagation();
    };
    const overlay = h(
      'div',
      { class: 'modal-overlay', onmousedown: (e: MouseEvent) => e.target === overlay && done(null) },
      h(
        'div',
        { class: 'modal' },
        h('div', { class: 'modal-label' }, label),
        input,
        h(
          'div',
          { class: 'modal-buttons' },
          h('button', { class: 'btn primary', onclick: () => done(input.value) }, 'OK'),
          h('button', { class: 'btn', onclick: () => done(null) }, 'Скасувати'),
        ),
      ),
    );
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(overlay);
    input.focus();
    input.select();
  });
}
