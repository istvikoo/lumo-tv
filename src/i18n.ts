// Interface language (0.29.0): the same setting as the catalog's (`lang`: uk-UA / ru-RU / en-US, «Авто» = the device's).
// Every interface string goes through t() with its Ukrainian text as the key; en.ts / ru.ts map it, a missing one stays
// Ukrainian. `{0}`, `{1}` … are filled from the arguments. Changing the language reloads Lumo (module-level texts).
// Strings that recognise release titles (сезон, серия, studios) are NOT interface: never t() them.
// Tests: npm run test:i18n (every t('…') in src has both translations).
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

export function t(uk: string, ...args: unknown[]): string {
  const s = DICT[lang]?.[uk] ?? uk;
  return args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (args[+i] === undefined ? m : String(args[+i]))) : s;
}
