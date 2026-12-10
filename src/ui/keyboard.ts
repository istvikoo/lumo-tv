// On-screen keyboard for a TV remote (search, the torrents query). The system one covers half
// of the screen and gives the text only when it is closed.
import { h } from './dom';
import { read, settings, write } from '../store';
import { t } from '../i18n';

const EN = { label: 'ENG', letters: 'abcdefghijklmnopqrstuvwxyz' };
/** By the interface language; English is always there. At most 35 letters each. */
const OWN: Record<string, { label: string; letters: string }> = {
  uk: { label: t('УКР'), letters: 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя’' },
  ru: { label: t('РУС'), letters: 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя' },
  hu: { label: 'MAG', letters: 'aábcdeéfghiíjklmnoóöőpqrstuúüűvwxyz' },
};
const MOST = 35;
const SIGNS = '1234567890-:.&';

export interface KeyDef {
  label: string;
  run: () => void;
  /** columns it takes */
  span: number;
}

/** 7 columns, or 14 if `wide`. `more` goes after language · space · ⌫, which take 7 columns. */
export function keyboardEl(opts: {
  type: (s: string) => void;
  erase: () => void;
  more: KeyDef[];
  wide?: boolean;
}): HTMLElement {
  const own = OWN[settings().lang.slice(0, 2)];
  let lang = !own || read<string>('kb-lang', '') === 'en' ? EN : own;
  const cols = opts.wide ? 14 : 7;
  const cells = Math.ceil(MOST / cols) * cols; // the keys below don't move when the language changes
  const key = (label: string, run: () => void, cls = '') => h('div', { f: true, class: 'key ' + cls, onclick: run }, label);
  const big = ({ label, run, span }: KeyDef) => {
    const el = key(label, run, 'fn');
    el.style.gridColumn = `span ${span}`;
    return el;
  };

  // like on a phone: one key switches between two languages, the current one is highlighted
  const names = (own ? [own, EN] : []).map((x) => ({ x, el: h('span', { class: 'kb-lang' }, x.label) }));
  const langKey = big({
    label: '🌐',
    span: 2,
    run: () => {
      lang = lang === EN ? own : EN;
      write('kb-lang', lang === EN ? 'en' : 'own');
      fill();
    },
  });
  langKey.classList.add('lang');
  names.forEach((n) => langKey.appendChild(n.el));

  const letters = h('div', { class: 'keys' });
  const fill = () => {
    names.forEach((n) => n.el.classList.toggle('on', n.x === lang));
    letters.innerHTML = '';
    const list = lang.letters.split('');
    for (const x of list) letters.appendChild(key(x, () => opts.type(x)));
    for (let i = list.length; i < cells; i++) letters.appendChild(h('div'));
    letters.querySelector('.key')!.setAttribute('data-autofocus', '');
  };
  fill();

  return h(
    'div',
    { class: 'keyboard' + (opts.wide ? ' wide' : '') },
    letters,
    h('div', { class: 'keys' }, SIGNS.split('').map((x) => key(x, () => opts.type(x), 'sign'))),
    h(
      'div',
      { class: 'keys' },
      own ? langKey : null,
      big({ label: t('пробіл'), run: () => opts.type(' '), span: own ? 3 : 5 }),
      big({ label: '⌫', run: opts.erase, span: 2 }),
      opts.more.map(big),
    ),
  );
}
