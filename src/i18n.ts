// Interface language (0.29.0): the same setting as the catalog's (`lang`: uk-UA / ru-RU / en-US, «Авто» = the device's).
// Every interface string goes through t() with its Ukrainian text as the key; en.ts / ru.ts map it, a missing one stays
// Ukrainian. `{0}`, `{1}` … are filled from the arguments. Changing the language reloads Lumo (module-level texts).
// Strings that recognise release titles (сезон, серия, studios) are NOT interface: never t() them.
// Tests: npm run test:i18n (every text in src goes through t() and has both translations).
import { EN } from './i18n/en';
import { RU } from './i18n/ru';

export type Lang = 'uk' | 'ru' | 'en';

function current(): Lang {
  try {
    // read directly: store.ts imports i18n-free modules only, and this must work before anything else
    const pick = (k: string) => {
      const v = JSON.parse(localStorage.getItem(k) || '{}')?.lang;
      return typeof v === 'string' && v ? v : '';
    };
    const lang = pick('user-settings') || pick('remote-settings') || deviceLang();
    const two = lang.slice(0, 2).toLowerCase();
    return two === 'ru' || two === 'en' ? two : two === 'uk' ? 'uk' : 'en';
  } catch {
    return 'uk';
  }
}

function deviceLang(): string {
  const list = typeof navigator !== 'undefined' ? navigator.languages || [navigator.language] : [];
  for (const l of list) {
    const c = String(l || '').slice(0, 2).toLowerCase();
    if (c === 'uk' || c === 'ru' || c === 'en') return c;
  }
  return 'en';
}

let lang: Lang = current();
/** The interface language now. */
export const uiLang = () => lang;
/** For dates and numbers: uk-UA / ru-RU / en-GB. */
export const locale = () => (lang === 'en' ? 'en-GB' : lang === 'ru' ? 'ru-RU' : 'uk-UA');
/** Settings changed the language: read it again (Lumo reloads right after). */
export const refreshLang = () => (lang = current());

const DICT: Record<Lang, Record<string, string> | null> = { uk: null, en: EN, ru: RU };

// Messages made outside src — by the Android plugins (*.java) and desktop/main.cjs, which know no language.
// `{0}` = any text, translated too if it is known. test:i18n checks that none of theirs is missing here.
const native = (uk: string) => uk;
const NATIVE = [
  native('Порожнє посилання'),
  native('Не вдалося відкрити плеєр'),
  native('Не знайдено відеоплеєра. Встанови VLC або MX Player.'),
  native('Немає посилання на оновлення'),
  native('Дозволь Lumo встановлювати застосунки і натисни «Оновити» ще раз'),
  native('Дозволь встановлення з невідомих джерел для Lumo в налаштуваннях Android'),
  native('Не вдалося завантажити оновлення: {0}'),
  native('час очікування завантаження минув'),
  native('Невідомий пакет оновлення'),
  native('Застаріла версія'),
  native('Підпис оновлення не збігається'),
  native('Не вдалося підтвердити джерело оновлення'),
  native('Не збігається SHA-256 оновлення'),
  native('файл обірвався'),
  native('не вдалося зберегти файл'),
  native('забагато переадресацій'),
  native('Невірне посилання на потік'),
  native('{0} не встановлено. Встанови {1}.'),
  native('Не знайдено плеєра. Встанови {0}.'),
  native('Не вдалося запустити {0}: {1}'),
  native('Не вдалося оновити: {0}'),
  native('Оновлення вже завантажується'),
  native('Оновлення працює лише у зібраному Lumo.app'),
  native('Невідоме посилання на оновлення'),
  native('Не знайдено Lumo.app'),
  native('Немає права змінювати {0}'),
  native('в архіві немає Lumo.app'),
  native('{0} або {1}'),
];

/** The same message in the interface language; an unknown one (a system error) stays as it is. */
export function tNative(message: string): string {
  if (lang === 'uk' || !message) return message;
  for (const key of NATIVE) {
    const re = key.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '([^]+?)');
    const m = message.match(new RegExp(`^${re}$`));
    if (m) return t(key, ...m.slice(1).map(tNative));
  }
  return message;
}

export function t(uk: string, ...args: unknown[]): string {
  const s = DICT[lang]?.[uk] ?? uk;
  return args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (args[+i] === undefined ? m : String(args[+i]))) : s;
}
