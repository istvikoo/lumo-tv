import { isAndroid, isDesktop } from '../platforms';
import { h } from './dom';
import { focusEl, restEl, move } from '../nav';
import { grabKeys } from '../input';
import { t } from '../i18n';

/** A click beside a dialog. Without preventDefault the browser takes away the focus that `done` has just given back. */
const outside = (e: MouseEvent, done: (v: null) => void) => {
  e.preventDefault();
  done(null);
};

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
      if (prev && document.body.contains(prev)) restEl(prev);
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
      { class: 'modal-overlay', onmousedown: (e: MouseEvent) => e.target === overlay && outside(e, done) },
      h(
        'div',
        { class: 'modal' },
        h('div', { class: 'modal-label' }, label),
        input,
        h(
          'div',
          { class: 'modal-buttons' },
          h('button', { class: 'btn primary', onclick: () => done(input.value) }, 'OK'),
          h('button', { class: 'btn', onclick: () => done(null) }, t('Скасувати')),
        ),
      ),
    );
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(overlay);
    input.focus();
    input.select();
  });
}

/** A question with buttons (remote, mouse or touch). Resolves null on Back / outside click. */
export function askChoice<T extends string>(
  title: string,
  items: { id: T; label: string }[],
  /** marked and focused (a setting's current value) */
  current?: T,
  /** what to read above the buttons */
  body?: HTMLElement,
): Promise<T | null> {
  return new Promise((resolve) => {
    const prev = document.activeElement as HTMLElement | null;
    const done = (v: T | null) => {
      grabKeys(null);
      overlay.remove();
      if (prev && document.body.contains(prev)) restEl(prev);
      resolve(v);
    };
    const box = h(
      'div',
      { class: 'modal modal-choice' + (body ? ' modal-info' : '') },
      h('div', { class: 'modal-title' }, title),
      body,
      items.map((x) =>
        h('button', { f: true, class: 'btn' + (x.id === current ? ' current' : ''), onclick: () => done(x.id) }, (x.id === current ? '✓ ' : '') + x.label),
      ),
    );
    const overlay = h(
      'div',
      { class: 'modal-overlay', onmousedown: (e: MouseEvent) => e.target === overlay && outside(e, done) },
      box,
    );
    document.body.appendChild(overlay);
    grabKeys((k) => {
      if (k === 'back') done(null);
      else if (k !== 'ok') move(box, k);
      else if (box.contains(document.activeElement)) (document.activeElement as HTMLElement).click();
    });
    focusEl(box.querySelector<HTMLElement>('.btn.current') || box.querySelector<HTMLElement>('.btn')!);
    if (body && isDesktop) box.scrollTop = 0; // a low window: read from the beginning, the button is below
  });
}

/** Android's system prompt supports the TV keyboard and voice input. */
export async function promptText(label: string, value: string, secret = false) {
  return isAndroid ? window.prompt(label, value) : askText(label, value, secret);
}
