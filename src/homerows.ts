// The catalog rows of Home as they were last time, so Home is there at once on a cold start, before the
// network answers (and also without a network). Fresh lists replace them (rowsScreen in sections.ts).
import { write, settings, type Card } from './store';

const KEY = 'home-rows';

interface Kept {
  lang: string;
  /** row title → its first page */
  rows: Record<string, Card[]>;
}

let cached: Kept | null = null;
let previous: string | null = null;

const load = (): Kept => {
  const lang = settings().lang;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== previous) {
      cached = raw ? JSON.parse(raw) : null;
      previous = raw;
    }
  } catch {
    return { lang, rows: {} };
  }
  const k = cached;
  return k && k.lang === lang && k.rows ? k : { lang, rows: {} };
};

export const sameCards = (a: Card[], b: Card[]) =>
  a.length === b.length && a.every((c, i) => JSON.stringify(c) === JSON.stringify(b[i]));

export function keptRow(title: string): Card[] | null {
  const list = load().rows[title];
  return Array.isArray(list) && list.length ? list : null;
}

/** `titles`: the rows Home has now, others are forgotten. */
export function keepRow(title: string, list: Card[], titles: string[]) {
  if (!list.length) return;
  const { lang, rows } = load();
  if (rows[title] && sameCards(rows[title], list)) return;
  const next: Kept['rows'] = {};
  for (const x of titles) if (x === title || rows[x]) next[x] = x === title ? list : rows[x];
  write(KEY, { lang, rows: next });
}
