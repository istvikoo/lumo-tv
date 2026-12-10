// A field that is edited right in its own line, starting from the text that is there.
// Remote: OK opens our keyboard below it (no window). Mac / phone: an ordinary input.
// (window.prompt on Android opens a window and loses the text: Capacitor ignores its default.)
import { h } from './dom';
import { keyboardEl } from './keyboard';
import { focusEl } from '../nav';
import { t } from '../i18n';

export interface EditField {
  el: HTMLElement;
  /** the value has changed outside */
  refresh: () => void;
  /** being edited: nothing may take the focus away */
  editing: () => boolean;
  /** stop editing and bring the old text back; false = it was not being edited */
  cancel: () => boolean;
}

export function editField(opts: { label: string; value: () => string; onSubmit: (v: string) => void }): EditField {
  return document.documentElement.classList.contains('m-remote') ? remoteField(opts) : inputField(opts);
}

type Options = Parameters<typeof editField>[0];

function remoteField(opts: Options): EditField {
  const text = h('span', { class: 'field-value' });
  let panel: HTMLElement | null = null;
  let draft = '';
  let pos = 0; // the cursor

  const paint = () => {
    if (!panel) {
      text.textContent = opts.value();
      text.scrollLeft = 0;
      return;
    }
    const cursor = h('span', { class: 'field-cursor' });
    text.textContent = '';
    text.append(draft.slice(0, pos), cursor, draft.slice(pos));
    // a long text: keep the cursor in sight
    const box = text.getBoundingClientRect();
    const at = cursor.getBoundingClientRect();
    if (at.right > box.right - 8) text.scrollLeft += at.right - box.right + 40;
    else if (at.left < box.left) text.scrollLeft -= box.left - at.left + 40;
  };
  const edit = (from: number, to: number, put: string) => {
    draft = draft.slice(0, from) + put + draft.slice(to);
    pos = from + put.length;
    paint();
  };
  const step = (by: number) => {
    pos = Math.max(0, Math.min(draft.length, pos + by));
    paint();
  };

  const open = () => {
    draft = opts.value();
    pos = draft.length;
    panel = keyboardEl({
      wide: true,
      type: (x) => edit(pos, pos, x),
      erase: () => edit(Math.max(0, pos - 1), pos, ''),
      more: [
        { label: '◀', run: () => step(-1), span: 1 },
        { label: '▶', run: () => step(1), span: 1 },
        { label: t('Стерти'), run: () => edit(0, draft.length, ''), span: 2 },
        { label: t('Шукати'), run: submit, span: 3 },
      ],
    });
    el.appendChild(panel);
    field.classList.add('editing');
    paint();
    focusEl(panel.querySelector<HTMLElement>('.key')!);
  };
  const close = () => {
    panel?.remove();
    panel = null;
    field.classList.remove('editing');
    paint();
    focusEl(field);
  };
  function submit() {
    const v = draft.replace(/\s+/g, ' ').trim();
    close();
    if (v) opts.onSubmit(v);
  }

  const field = h(
    'div',
    { f: true, class: 'field', onclick: () => (panel ? submit() : open()) },
    h('span', { class: 'field-label' }, opts.label),
    text,
  );
  const el = h('div', { class: 'edit-field' }, field);
  paint();
  return {
    el,
    refresh: () => {
      if (!panel) paint();
    },
    editing: () => !!panel,
    cancel: () => {
      if (!panel) return false;
      close();
      return true;
    },
  };
}

function inputField(opts: Options): EditField {
  const input = h('input', { class: 'field-input', type: 'text', spellcheck: false, autocomplete: 'off' });
  input.value = opts.value();
  const editing = () => document.activeElement === input;
  const cancel = () => {
    if (!editing()) return false;
    input.blur(); // brings the old text back
    return true;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') cancel();
    else if (e.key === 'Enter') {
      const v = input.value.replace(/\s+/g, ' ').trim();
      input.blur();
      focusEl(field);
      if (v) opts.onSubmit(v);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  input.addEventListener('blur', () => (input.value = opts.value()));
  const field = h(
    'div',
    {
      f: true,
      class: 'field',
      onclick: () => {
        if (editing()) return;
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      },
    },
    h('span', { class: 'field-label' }, opts.label),
    input,
  );
  return {
    el: h('div', { class: 'edit-field' }, field),
    refresh: () => {
      if (!editing()) input.value = opts.value();
    },
    editing,
    cancel,
  };
}
