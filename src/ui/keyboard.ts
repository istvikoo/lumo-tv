// On-screen keyboard for a TV remote. The system one covers half of the screen and gives the
// text only when it is closed, so nothing could be suggested while typing.
import { h } from './dom';
import { read, write } from '../store';

// at most CELLS letters each
const LANGS = [
  { id: 'uk', label: 'УКР', letters: 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя’' },
  { id: 'en', label: 'ENG', letters: 'abcdefghijklmnopqrstuvwxyz' },
  { id: 'ru', label: 'РУС', letters: 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя' },
  { id: 'hu', label: 'MAG', letters: 'aábcdeéfghiíjklmnoóöőpqrstuúüűvwxyz' },
];
const CELLS = 35; // 5 rows of 7: the keys below don't move when the language changes
const SIGNS = '1234567890-:.&';

export function keyboardEl(opts: {
  type: (s: string) => void;
  erase: () => void;
  clear: () => void;
  /** the system dialog: voice input */
  system: () => void;
}): HTMLElement {
  let lang = LANGS.find((x) => x.id === read<string>('kb-lang', '')) || LANGS[0];
  const key = (label: string, run: () => void, cls = '') => h('div', { f: true, class: 'key ' + cls, onclick: run }, label);

  // always in sight above the letters; the buttons stay, so the focus does too
  const tabs = LANGS.map((x) =>
    key(
      x.label,
      () => {
        lang = x;
        write('kb-lang', x.id);
        fill();
      },
      'lang',
    ),
  );
  const letters = h('div', { class: 'keys' });
  const fill = () => {
    tabs.forEach((t, i) => t.classList.toggle('active', LANGS[i] === lang));
    letters.innerHTML = '';
    const list = lang.letters.split('');
    for (const x of list) letters.appendChild(key(x, () => opts.type(x)));
    for (let i = list.length; i < CELLS; i++) letters.appendChild(h('div'));
    letters.querySelector('.key')!.setAttribute('data-autofocus', '');
  };
  fill();

  return h(
    'div',
    { class: 'keyboard' },
    h('div', { class: 'keys langs', 'data-enter-active': '' }, tabs),
    letters,
    h('div', { class: 'keys' }, SIGNS.split('').map((x) => key(x, () => opts.type(x), 'sign'))),
    h(
      'div',
      { class: 'keys' },
      key('пробіл', () => opts.type(' '), 'w5'),
      key('⌫', opts.erase, 'w2'),
      key('Очистити', opts.clear, 'w3'),
      key('Голос / клавіатура', opts.system, 'w4'),
    ),
  );
}
