// Series watched one torrent per episode: find the other episodes of that season on the
// same tracker, for the buttons on the series page. One search per show, season and
// source, kept for 3 hours (nCore is a private tracker, jac.red limits requests).

import { read, write, type Card, type Progress } from './store';
import { searchBound } from './api/parser';
import { getFollow, loadShow, statusOf } from './follows';
import {
  bindingOf, epLabel, hasAired, parseEp, pick, queryName, sameShow, trimRelease,
  type Binding, type Offer, type Release, type ShowState,
} from './releases';
import { parseContents } from './seasons';

const TTL = 3 * 3600000;
const KEEP = 8; // shows in the cache

interface Entry {
  key: string;
  at: number;
  show: ShowState;
  list: Release[];
}

export interface Sibling {
  offer: Offer;
  /** by another author than the one the user watches */
  other: boolean;
}

/** Whose releases to look for: the followed author, else the one being watched. */
export function siblingBinding(p: Progress): Binding | null {
  return getFollow(p.card)?.binding || (p.rel ? bindingOf(p.rel) : null);
}

const seasonOf = (p: Progress) => parseEp(p.label)?.s || 0;
const keyOf = (p: Progress, b: Binding) => [p.card.id, seasonOf(p), b.source, b.indexerId || ''].join('|');

/** What is known without searching; null = search first. */
export function cachedSiblings(p: Progress, b: Binding): Map<string, Sibling> | null {
  const key = keyOf(p, b);
  const e = read<Entry[]>('siblings', []).find((x) => x.key === key);
  return e && Date.now() - e.at < TTL ? choose(e, p, b) : null;
}

export async function findSiblings(p: Progress, b: Binding, d: any): Promise<Map<string, Sibling>> {
  const season = seasonOf(p);
  const show = await loadShow(p.card, d);
  const found = await searchBound(b, queryName(show, b.stem), 'S' + (season < 10 ? '0' : '') + season);
  const names = show.names.concat(b.stem || []);
  const list = found
    .filter((r) => {
      const c = parseContents(r.title);
      return r.seeders > 0 && !!c && c.from === season && c.to === season && sameShow(r.title, names);
    })
    .slice(0, 300)
    .map(trimRelease);
  const e: Entry = { key: keyOf(p, b), at: Date.now(), show, list };
  write('siblings', [e, ...read<Entry[]>('siblings', []).filter((x) => x.key !== e.key)].slice(0, KEEP));
  return choose(e, p, b);
}

/** A link turned out dead: search again next time. */
export function forgetSiblings(card: Pick<Card, 'id'>) {
  write('siblings', read<Entry[]>('siblings', []).filter((x) => x.key.split('|')[0] !== String(card.id)));
}

function choose(e: Entry, p: Progress, b: Binding): Map<string, Sibling> {
  const out = new Map<string, Sibling>();
  const s = seasonOf(p);
  const { aired, counts } = e.show;
  const last = Math.max(counts[s] || 0, aired && aired.s === s ? aired.e : 0);
  for (let n = 1; n <= last && hasAired({ s, e: n }, e.show); n++) {
    const { ready, alt } = pick(e.list, b, { s, e: n }, e.show);
    if (ready) out.set(epLabel({ s, e: n }), { offer: ready, other: false });
    else if (alt?.sure) out.set(epLabel({ s, e: n }), { offer: alt, other: true });
  }
  // the background check may already know about a newer episode
  const f = getFollow(p.card);
  const st = f && statusOf(f);
  if (st?.kind === 'ready' && parseEp(st.ep)?.s === s) out.set(st.ep, { offer: st.offer, other: false });
  return out;
}
