// Names and posters of saved titles (history, bookmarks, followed shows) in this device's language. The saved
// cards keep the language they were added in and are synced, while the language is each device's own: so they
// are never rewritten, what differs is kept here (localStorage `titles`, not synced) and put on when shown.
import { read, write, settings, type Card } from './store';
import { tmdb, tmdbReady, toCard } from './api/tmdb';
import { log } from './log';

const KEY = 'titles';
const MAX = 1000;
const AT_ONCE = 5;
/** The public build's TMDB proxy allows 120 requests a minute: the rest is for the catalog. */
const PER_MINUTE = 80;

interface Names {
  lang: string;
  /** "tv:1399" → */
  cards: Record<string, Pick<Card, 'title' | 'poster'>>;
}

const key = (c: Pick<Card, 'id' | 'type'>) => c.type + ':' + c.id;

function load(): Names {
  const lang = settings().lang;
  const kept = read<Names | null>(KEY, null);
  return kept && kept.lang === lang && kept.cards ? kept : { lang, cards: {} };
}

/** The same cards with the names and posters known in the current language. */
export function localized(list: Card[]): Card[] {
  const { cards } = load();
  return list.map((c) => (cards[key(c)] ? { ...c, ...cards[key(c)] } : c));
}

let sent: number[] = [];
const asking = new Map<string, Promise<void>>();

async function ask(c: Card, lang: string) {
  for (;;) {
    sent = sent.filter((t) => Date.now() - t < 60000);
    if (sent.length < PER_MINUTE) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  sent.push(Date.now());
  const x = toCard(await tmdb(`/${c.type}/${c.id}`, { language: lang }, undefined, true), c.type)!;
  const now = load();
  if (now.lang !== lang) return;
  now.cards[key(c)] = { title: x.title || c.title, poster: x.poster || c.poster };
  for (const k of Object.keys(now.cards).slice(0, -MAX)) delete now.cards[k];
  write(KEY, now);
}

/**
 * Learn what localized() does not know yet; false = there was nothing to ask.
 * Never fails: a title that did not load keeps its saved name until next time.
 */
export async function fetchTitles(list: Card[]): Promise<boolean> {
  if (!tmdbReady()) return false;
  const { lang, cards } = load();
  // AniList's titles (negative ids) are the same in every language
  const todo = list.filter((c) => c.id > 0 && !cards[key(c)]);
  if (!todo.length) return false;
  const worker = async () => {
    for (let c = todo.shift(); c; c = todo.shift()) {
      const id = lang + key(c);
      let job = asking.get(id);
      if (!job) asking.set(id, (job = ask(c, lang).finally(() => asking.delete(id))));
      try {
        await job;
      } catch (e: any) {
        if (e?.status === 404) continue; // removed from TMDB
        log('warn', 'titles:', e?.message || String(e));
        todo.length = 0; // no network or too many requests
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return true;
}
