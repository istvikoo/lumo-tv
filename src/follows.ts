// Following new episodes (series; anime from AniList too). Each device follows on its own.
//  - starts when the user plays an episode of a show that still airs, or with «🔔 Стежити»
//  - tied to the tracker + author of the release that was played (see releases.ts)
//  - TMDB says what has aired; torrents are searched only when an aired episode is missing
// Only data and background checks here, the UI is in screens/updates.ts.

import { read, write, plain, watchedEpisodes, getProgress, settings, type Card } from './store';
import { tmdb, tmdbReady } from './api/tmdb';
import { isAni, releaseNames, showOf } from './api/anilist';
import { askedEnough, dedupe, searchBound, type TorrentResult } from './api/parser';
import { showInfo } from './seasons';
import { log } from './log';
import { lastPull, syncNow } from './sync';
import { toast } from './ui/dom';
import {
  animeState, bindingLabel, bindingOf, comingSoon, epLabel, fits, hasAired, nextAfter, parseEp, pick, positionOf,
  foundEnough, rollAired, searchText, showState,
  type Binding, type Ep, type Offer, type Release, type ShowState,
} from './releases';
import { localized } from './titles';
import { t } from './i18n';
import { pad } from './core/pad';

export interface Follow {
  card: Card;
  show: ShowState;
  /** watched up to here when following started */
  base: Ep;
  /** null: nothing played yet, so there is nobody to follow */
  binding: Binding | null;
  /** previous binding, for undo */
  prev?: Binding;
  /** episodes inside the user's own torrent: no search needed for them */
  own: string[];

  /* search state, all about one episode */
  target: string;
  since: number; // when this episode was first looked for
  ready: Offer | null;
  alt: Offer | null;
  skip: string[]; // releases that turned out not to have it
  searchAt: number;
  failed?: boolean; // last search got no answer

  tmdbAt: number;
}

export type Status =
  | { kind: 'ready' | 'alt'; ep: string; offer: Offer }
  | { kind: 'own' | 'choose' | 'wait'; ep: string }
  | { kind: 'soon'; ep: string; date: string }
  | { kind: 'sleep' | 'done'; ep: string };

const HOUR = 3600000;
const DAY = 24 * HOUR;
const TICK = 30 * 60000;
/** Pause between searches: jac.red answers 429 to requests that come one after another. */
const PAUSE = 6000;

/* ---------- storage ---------- */

export function follows(): Follow[] {
  // another device's late check may have brought back a show that was turned off by hand
  const off = unfollowed();
  return read<Follow[]>('follows', []).filter((f) => !off.includes(f.card.id));
}

export function getFollow(c: Pick<Card, 'id' | 'type'>): Follow | undefined {
  return c.type === 'tv' ? follows().find((f) => f.card.id === c.id) : undefined;
}

function save(list: Follow[]) {
  write('follows', list);
  document.dispatchEvent(new CustomEvent('lumo:follows'));
}

/** Change one follow. Always starts from what is stored now: checks run while the user acts. */
function patch(id: number, change: (f: Follow) => Follow) {
  save(follows().map((f) => (f.card.id === id ? settle(change(settle(f))) : f)));
}

const unfollowed = () => read<number[]>('unfollowed', []);

/* ---------- state ---------- */

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const current = (f: Follow) => rollAired(f.show, today());
const nextOf = (f: Follow) => nextAfter(positionOf(f.base, watchedEpisodes(f.card)), current(f));
const NOTHING = { since: 0, ready: null, alt: null, skip: [] as string[], searchAt: 0, failed: false };

/** The user moved on to another episode → what was found for the old one is useless. */
function settle(f: Follow): Follow {
  const target = epLabel(nextOf(f));
  return target === f.target ? f : { ...f, ...NOTHING, target };
}

export function statusOf(raw: Follow): Status {
  const f = settle(raw); // an episode may have been ticked since it was saved
  const show = current(f);
  const x = nextOf(f);
  const ep = f.target;
  if (!hasAired(x, show)) {
    // searched a few days early (see comingSoon): what was found counts as out already
    if (f.binding && comingSoon(x, show, today())) {
      if (f.ready) return { kind: 'ready', ep, offer: f.ready };
      if (f.alt?.sure) return { kind: 'alt', ep, offer: f.alt };
    }
    if (show.next) return { kind: 'soon', ep: epLabel(show.next), date: show.next.date };
    return { kind: show.ended ? 'done' : 'sleep', ep };
  }
  if (f.own.includes(ep) && getProgress(f.card)) return { kind: 'own', ep };
  if (!f.binding) return { kind: 'choose', ep };
  if (f.ready) return { kind: 'ready', ep, offer: f.ready };
  if (f.alt) return { kind: 'alt', ep, offer: f.alt };
  return { kind: 'wait', ep };
}

/** Episodes that can be started right now. */
export function readyFollows(): Follow[] {
  return follows().filter((f) => statusOf(f).kind === 'ready');
}

/* the number on the bell: only what the user has not seen in «Оновлення» yet */
const SEEN = 'follows-seen';
const readyKey = (f: Follow) => `${f.card.type}:${f.card.id}:${f.target}`;

/** Ready episodes not seen in «Оновлення» yet (the section itself still shows them all as new). */
export function unseenReady(): number {
  const seen = read<string[]>(SEEN, []);
  return readyFollows().filter((f) => !seen.includes(readyKey(f))).length;
}

/** «Оновлення» is open: the number on the bell goes to zero until another episode is found. */
export function markReadySeen() {
  const now = readyFollows().map(readyKey);
  const seen = read<string[]>(SEEN, []);
  if (now.every((k) => seen.includes(k))) return;
  write(SEEN, Array.from(new Set(now.concat(seen))).slice(0, 200));
  document.dispatchEvent(new CustomEvent('lumo:badge'));
}

/** null: can be followed; otherwise why not. */
export function cannotFollow(card: Pick<Card, 'id' | 'type'>, d: any): string | null {
  if (!card.id || card.type !== 'tv') return t('Стежити можна лише за серіалами');
  if (d.status === 'Ended' || d.status === 'Canceled') return t('Серіал завершено');
  return showInfo(d) ? null : t('За цим серіалом стежити не можна');
}

/* ---------- start / stop / change ---------- */

/** TMDB details → aired state with every name the show may have in titles. */
export async function loadShow(card: Card, d: any): Promise<ShowState> {
  if (isAni(card)) return loadAnime(card);
  // releases are often named in English whatever the original language is
  const en = await tmdb(`/tv/${card.id}`, { language: 'en-US' }).then((r: any) => r.name || '', () => '');
  const names = [card.original, en, card.title].filter((n, i, all) => n && all.indexOf(n) === i);
  return showState(d, names, today());
}

async function loadAnime(card: Pick<Card, 'id'>): Promise<ShowState> {
  const { a } = await showOf(-card.id);
  return animeState(a, releaseNames(a), today());
}

async function create(card: Card, d: any, base: Ep | null, binding: Binding | null, own: string[]): Promise<Follow> {
  const show = await loadShow(card, d);
  return settle({
    card: plain(card),
    show,
    base: base || show.aired || { s: 1, e: 0 },
    binding,
    own,
    target: '',
    ...NOTHING,
    tmdbAt: Date.now(),
  });
}

function insert(f: Follow) {
  if (!getFollow(f.card)) save([f, ...follows()]);
  checkSoon();
}

const before = (x: Ep): Ep => ({ s: x.s, e: x.e - 1 });

/** «🔔 Стежити»: from where the user stopped, or (nothing watched) from the next new episode. */
export async function startFollowing(card: Card, d: any): Promise<Follow> {
  write('unfollowed', unfollowed().filter((id) => id !== card.id));
  const p = getProgress(card);
  const last = p && parseEp(p.label);
  const seen = watchedEpisodes(card);
  let base: Ep | null = last ? before(last) : null;
  if (!base && seen.length) base = positionOf({ s: 0, e: 0 }, seen);
  const f = await create(card, d, base, p?.rel ? bindingOf(p.rel) : null, p?.eps || []);
  insert(f);
  return f;
}

/** Off by hand: playing the show won't turn it on again, only the button will. */
export function stopFollowing(card: Pick<Card, 'id'>) {
  write('unfollowed', unfollowed().filter((id) => id !== card.id).concat(card.id));
  save(follows().filter((f) => f.card.id !== card.id));
}

export interface Played {
  card: Card;
  label: string; // "S04E06"
  labels: string[]; // every episode in this torrent
  rel?: Release;
  /** picked in the torrent list: from now on follow whoever made it */
  rebind?: boolean;
}

/** An episode was started: begin following, or remember the torrent / new author. */
export async function notePlayed(p: Played, details: () => Promise<any>) {
  const ep = parseEp(p.label);
  if (!p.card.id || p.card.type !== 'tv' || !ep || !ep.s) return; // extras (season 0) say nothing
  if (!getFollow(p.card)) {
    if (unfollowed().includes(p.card.id)) return;
    const d = await details();
    if (cannotFollow(p.card, d)) return;
    const f = await create(p.card, d, before(ep), p.rel ? bindingOf(p.rel) : null, p.labels);
    if (unfollowed().includes(p.card.id) || getFollow(p.card)) return;
    insert(f);
    toast(f.binding ? t('🔔 Стежу за новими серіями: {0}', bindingLabel(f.binding)) : t('🔔 Стежу за новими серіями'), 5000);
    return;
  }
  let moved = '';
  patch(p.card.id, (f) => {
    const out: Follow = { ...f, own: p.labels };
    if (!p.rel || (f.binding && !p.rebind)) return out;
    const fresh = bindingOf(p.rel);
    if (!f.binding) return { ...out, ...NOTHING, binding: fresh };
    if (fits(f.binding, p.rel)) {
      // the same author: keep the user's choices, remember the newest release
      const { quality, page, stem, source, indexerId } = fresh;
      return { ...out, binding: { ...f.binding, quality, page, stem, source, indexerId } };
    }
    moved = bindingLabel(fresh);
    return { ...out, ...NOTHING, binding: fresh, prev: f.binding };
  });
  if (moved) toast(t('🔔 Тепер стежу: {0}. Повернути можна в «Оновленнях»', moved), 7000);
  checkSoon();
}

/** The tick was set or removed: the next episode may be another one now. */
export function watchedChanged(card: Pick<Card, 'id' | 'type'>) {
  if (!getFollow(card)) return;
  patch(card.id, (f) => f);
  checkSoon();
}

/** Change the binding; the old one can be brought back with undoBinding(). */
export function setBinding(card: Pick<Card, 'id'>, binding: Binding, keepPrev = false) {
  patch(card.id, (f) => ({ ...f, ...NOTHING, binding, prev: keepPrev ? f.prev : f.binding || undefined }));
  checkSoon();
}

export function undoBinding(card: Pick<Card, 'id'>) {
  patch(card.id, (f) => (f.prev ? { ...f, ...NOTHING, binding: f.prev, prev: f.binding || undefined } : f));
  checkSoon();
}

/** The release was opened and the episode is not there: don't offer it again. */
export function reportMissing(card: Pick<Card, 'id' | 'type'>, ep: string, link: string) {
  const f = getFollow(card);
  if (!f || f.target !== ep) return;
  patch(card.id, (x) => ({ ...x, ready: null, alt: null, searchAt: 0, skip: x.skip.concat(linkId(link)).slice(-20) }));
  checkSoon();
}

/** The release could not be opened (dead link…): look for it again. */
export function reportBroken(card: Pick<Card, 'id' | 'type'>, link: string) {
  const f = getFollow(card);
  if (!f || (f.ready?.link !== link && f.alt?.link !== link)) return;
  patch(card.id, (x) => ({ ...x, ready: null, alt: null, searchAt: 0 }));
}

const linkId = (link: string) => (/btih:([a-z0-9]+)/i.exec(link)?.[1] || link).toLowerCase();

/* ---------- checks ---------- */

function tmdbDue(f: Follow, now: number): boolean {
  const { next, aired } = f.show;
  if (next && next.date && next.date <= today()) return now - f.tmdbAt > HOUR;
  const fresh = !!aired && now - Date.parse(aired.date) < 14 * DAY;
  return now - f.tmdbAt > (next || fresh ? 6 * HOUR : DAY);
}

/** Every 3 h while the wanted release is missing, once a day after two weeks. */
/** Before TMDB's date: every 6 hours, as long as it is at most 3 days away. */
const early = (f: Follow) => !!f.binding && statusOf(f).kind === 'soon' && comingSoon(nextOf(f), current(f), today());

function searchDue(f: Follow, now: number): boolean {
  if (early(f)) return !f.searchAt || now - f.searchAt > (f.failed ? TICK : 6 * HOUR);
  const k = statusOf(f).kind;
  if (k !== 'wait' && k !== 'alt' && !(k === 'ready' && f.ready!.quality !== f.binding!.quality)) return false;
  if (!f.searchAt) return true;
  if (f.failed) return now - f.searchAt > TICK;
  return now - f.searchAt > (f.since && now - f.since > 14 * DAY ? DAY : 3 * HOUR);
}

async function refreshShow(f: Follow) {
  if (isAni(f.card)) {
    const show = await loadAnime(f.card);
    return patch(f.card.id, (x) => ({ ...x, show, tmdbAt: Date.now() }));
  }
  const d = await tmdb(`/tv/${f.card.id}`);
  patch(f.card.id, (x) => ({ ...x, show: showState(d, x.show.names, today()), tmdbAt: Date.now() }));
}

/** Releases of the followed author's tracker; for anime also by its other name, if few were found. */
export async function searchShow(b: Binding, show: ShowState, what: string): Promise<TorrentResult[]> {
  const list = await searchBound(b, (src) => searchText(show, b.stem, src.type, what));
  if (!searchText(show, b.stem, '', what, 1) || foundEnough(list, show, b.stem)) return list;
  await new Promise((r) => setTimeout(r, PAUSE));
  const more = await searchBound(b, (src) => searchText(show, b.stem, src.type, what, 1)).catch(() => []);
  return dedupe(list.concat(more));
}

async function searchFor(f: Follow) {
  const b = f.binding!;
  const x = parseEp(f.target)!;
  const asked = JSON.stringify(b);
  const id = f.card.id;
  // the user may have moved on / changed the author while we were searching
  const same = (cur: Follow) => cur.target === f.target && JSON.stringify(cur.binding) === asked;
  try {
    const show = current(f);
    const found = await searchShow(b, show, f.target);
    patch(id, (cur) => {
      if (!same(cur)) return cur;
      const list = found.filter((r) => !cur.skip.includes(linkId(r.link)));
      const now = Date.now();
      return { ...cur, ...pick(list, b, x, show), searchAt: now, since: cur.since || now, failed: false };
    });
  } catch (e) {
    log('warn', 'follow search failed:', f.card.title, f.target, e);
    patch(id, (cur) => (same(cur) ? { ...cur, searchAt: Date.now(), failed: true } : cur));
  }
}

let running: Promise<void> | null = null;
let again = false;

export const isChecking = () => !!running;
export const lastCheckAt = () => read<number>('follows-at', 0);

/** `force` = «Перевірити зараз»: ignore the intervals (but not more often than once a minute). */
export function checkFollows(force = false): Promise<void> {
  if (running) return running;
  running = check(force)
    .catch((e) => log('warn', 'follow check failed:', e))
    .then(() => {
      running = null;
      document.dispatchEvent(new CustomEvent('lumo:follows'));
      if (again) {
        again = false;
        checkSoon();
      }
    });
  document.dispatchEvent(new CustomEvent('lumo:follows'));
  return running;
}

async function check(force: boolean) {
  // what is written below is newer than any change made elsewhere, so take those changes first;
  // without them the check would win over what was changed on another device: try again later
  const began = Date.now();
  if (!(await syncNow().then(() => true, () => lastPull() >= began))) return;
  const noTmdb = !tmdbReady();
  const had = new Set(readyFollows().map((f) => f.card.id + f.target));
  let searched = 0;
  // one show at a time: trackers (nCore is a private one) must not be flooded
  // the one searched longest ago first: on jac.red a check doesn't get to all of them
  for (const { card } of [...follows()].sort((a, b) => a.searchAt - b.searchAt)) {
    if (noTmdb && !isAni(card)) continue;
    const step = (due: (f: Follow) => boolean) => {
      const f = getFollow(card);
      return f && due(settle(f)) ? settle(f) : null;
    };
    const now = Date.now();
    const a = step((f) => (force ? now - f.tmdbAt > 60000 : tmdbDue(f, now)));
    if (a) await refreshShow(a).catch((e) => log('warn', 'follow: no data about the show:', card.title, e));
    const due = () =>
      step((f) => {
        const k = statusOf(f).kind;
        const wanted = k === 'wait' || k === 'alt' || k === 'ready' || early(f);
        return (force && wanted && now - f.searchAt > 60000) || searchDue(f, now);
      });
    const next = due();
    // jac.red: the pages need some of its few searches too, so the other shows wait for the next check
    if (!next || askedEnough(next.binding!.source, force ? 8 : 5)) continue;
    const rest = searched + PAUSE - Date.now();
    if (rest > 0) await new Promise((r) => setTimeout(r, rest));
    const b = due(); // the user may have watched it meanwhile
    if (b) await searchFor(b);
    searched = Date.now();
  }
  write('follows-at', Date.now());

  // over and fully watched → nothing to follow any more
  const done = follows().filter((f) => statusOf(f).kind === 'done');
  if (done.length) {
    save(follows().filter((f) => !done.some((x) => x.card.id === f.card.id)));
    log('info', 'follow finished:', done.map((f) => f.card.title).join(', '));
  }

  const fresh = readyFollows().filter((f) => !had.has(f.card.id + f.target));
  if (fresh.length === 1) toast(t('🔔 Нова серія: {0} · {1}', localized([fresh[0].card])[0].title, fresh[0].target), 6000);
  else if (fresh.length) toast(t('🔔 Нові серії: {0}', localized(fresh.map((f) => f.card)).map((c) => c.title).slice(0, 3).join(', ')), 6000);
}

let soon = 0;
/** Something changed: check shortly (several changes in a row → one check). */
function checkSoon() {
  if (running) {
    again = true;
    return;
  }
  clearTimeout(soon);
  soon = window.setTimeout(() => checkFollows(), 1500);
}

/** Background checks: at start, when the app comes back, every 30 min. */
export function installFollows() {
  setTimeout(() => checkFollows(), 5000);
  setInterval(() => checkFollows(), TICK);
}

/** Sort order on the Updates screen. */
export const STATUS_ORDER: Status['kind'][] = ['ready', 'alt', 'choose', 'own', 'wait', 'soon', 'sleep', 'done'];

/** For the screens only: the cards have this device's names (titles.ts) and must not be saved back. */
export function sortedFollows(): { f: Follow; st: Status }[] {
  const list = follows();
  const cards = localized(list.map((f) => f.card));
  return list
    .map((raw, i) => ({ f: { ...settle(raw), card: cards[i] }, st: statusOf(raw) }))
    .sort((a, b) => {
      const k = STATUS_ORDER.indexOf(a.st.kind) - STATUS_ORDER.indexOf(b.st.kind);
      if (k) return k;
      if (a.st.kind === 'soon' && b.st.kind === 'soon') return a.st.date < b.st.date ? -1 : a.st.date > b.st.date ? 1 : 0;
      return 0;
    });
}

