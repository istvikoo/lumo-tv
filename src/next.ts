// Small pure rules with tests (npm run test:next): which episode «Продовжити» starts,
// and the order of the side menu.

import { epCompare, epLabel, parseEp } from './releases';
import { t, locale } from './i18n';
import { pad } from './core/pad';

export const ukDate = (iso?: string) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString(locale()) : '');
/** "20 березня 2025" */
export const longDate = (iso?: string) =>
  iso ? new Date(iso + 'T12:00:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*[рг]\.$/, '') : '';

export interface Next {
  /** null: nothing to play now, `note` says why */
  label: string | null;
  note?: string;
}

/**
 * "S07E07" after the last episode of season 7 → "S08E01"; and nothing at all
 * if that episode has not aired yet (then a note with the date, if known).
 */
export function resolveNext(label: string, d: any): Next {
  const x = parseEp(label);
  if (!x) return { label: null };
  let { s, e } = x;
  const count = (n: number) => (d.seasons || []).find((y: any) => y.season_number === n)?.episode_count || 0;
  if (count(s) && e > count(s) && count(s + 1)) {
    s += 1;
    e = 1;
  }
  const last = d.last_episode_to_air;
  if (last && (s > last.season_number || (s === last.season_number && e > last.episode_number))) {
    const nx = d.next_episode_to_air;
    return {
      label: null,
      note: nx
        ? t('Наступна серія S{0}E{1} вийде {2}', pad(nx.season_number), pad(nx.episode_number), ukDate(nx.air_date))
        : t('Ти переглянув усі серії, що вийшли'),
    };
  }
  return { label: epLabel({ s, e }) };
}

/**
 * The last played episode if it is not finished, else the first unwatched one after it.
 * What is in the user's own torrent (`own`) counts as out, whatever TMDB says: anime is
 * often numbered differently there.
 */
export function episodeToPlay(last: string, watched: string[], own: string[], d: any): Next {
  if (!parseEp(last)) return { label: null };
  if (!watched.includes(last)) return { label: last };
  let cur = last;
  if (parseEp(last)!.s === 0) {
    // an extra (OVA, special): the next one in this torrent, else back to the show itself
    const later = (x: string) => epCompare(parseEp(x)!, parseEp(last)!) > 0;
    const extra = own.filter((x) => parseEp(x)?.s === 0 && later(x) && !watched.includes(x));
    const byOrder = (x: string, y: string) => epCompare(parseEp(x)!, parseEp(y)!);
    if (extra.length) return { label: extra.sort(byOrder)[0] };
    const main = watched.filter((x) => (parseEp(x)?.s || 0) > 0).sort(byOrder);
    if (!main.length) return { label: null };
    cur = main[main.length - 1];
  }
  for (let i = 0; i < 2000; i++) {
    const x = parseEp(cur)!;
    let label = epLabel({ s: x.s, e: x.e + 1 });
    if (!own.includes(label)) {
      const r = resolveNext(label, d);
      if (!r.label) return r;
      label = r.label;
    }
    if (!watched.includes(label)) return { label };
    cur = label;
  }
  return { label: null };
}

/** Saved order first; sections it doesn't know (added by an update) go after their usual neighbour. */
export function mergeOrder<T extends string>(saved: unknown, all: T[]): T[] {
  const out: T[] = [];
  for (const x of Array.isArray(saved) ? saved : []) if (all.includes(x) && !out.includes(x)) out.push(x);
  if (!out.length) return all.slice();
  all.forEach((x, i) => {
    if (!out.includes(x)) out.splice(i ? out.indexOf(all[i - 1]) + 1 : 0, 0, x);
  });
  return out;
}
