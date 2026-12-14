// Sync between devices, through Firebase (0.27.0; 0.23–0.26 used the user's own server, sync-server/).
// Every user has their own account (e-mail + password, fb.ts); every write() of a synced localStorage key
// (syncdata.ts) becomes pending items. A sync: take what the server got since the last time, drop pending
// items the server already has newer, apply the rest of the server's, send the pending ones. On start, on
// return to Lumo, 4 s after a change and every 10 min.
import { read, write, setWriteHook, settingsChanged } from './store';
import { diff, apply, squash, keyOf, SYNCED, type Op, type Orders } from './syncdata';
import { fbConfigured, fbUser, fbSignOut, fbPull, fbPush, type FbAuth } from './fb';
import { t } from './i18n';
import { log } from './log';

const PENDING = 'sync-pending';
const ORDERS = 'sync-orders';
const SINCE = 'sync-since'; // server time of the newest item seen
const AT = 'sync-at';
const JOINED = 'sync-joined';
const UID = 'sync-uid'; // the account this device's data belongs to
const BACKUP = 'sync-backup'; // what «прибрати» removed at a sign-in, until it is given back or replaced
const AFTER_CHANGE = 4000;
const EVERY = 10 * 60 * 1000;

export const syncConfigured = fbConfigured;
export const syncOn = () => fbConfigured() && !!fbUser();
export const lastSync = () => read<number>(AT, 0);
export const account = () => fbUser()?.email || '';

function persist(key: string, value: unknown) {
  if (!write(key, value)) throw new Error(t('Не вдалося зберегти зміни. Перевір вільне місце на пристрої.'));
}

let applying = false;
let timer = 0;

/** Called by store.write() for every synced key: changes become pending items. */
function record(key: string, before: unknown, after: unknown) {
  if (applying || !SYNCED[key] || !syncOn()) return;
  const orders = read<Orders>(ORDERS, {});
  const ops = diff(key, before, after, Date.now(), orders);
  write(ORDERS, orders);
  if (!ops.length) return;
  write(PENDING, squash(read<Op[]>(PENDING, []).concat(ops)));
  clearTimeout(timer);
  timer = window.setTimeout(() => syncNow().catch(() => {}), AFTER_CHANGE);
}

let running: Promise<string[]> | null = null;

/** Send what changed here, take what changed elsewhere. Resolves to the localStorage keys that changed here. */
export function syncNow(): Promise<string[]> {
  if (!syncOn()) return Promise.resolve([]);
  running ||= run().finally(() => (running = null));
  return running;
}

async function run(): Promise<string[]> {
  let orders = read<Orders>(ORDERS, {});
  if (!read<boolean>(JOINED, false)) {
    // first time in this account on this device: everything it has goes up, but what the account has wins
    const ops: Op[] = [];
    for (const key of Object.keys(SYNCED)) ops.push(...diff(key, null, read(key, null), 0, orders, true));
    persist(ORDERS, orders);
    persist(PENDING, squash(read<Op[]>(PENDING, []).concat(ops)));
    persist(JOINED, true);
  }

  let items: (Op & { s: string })[];
  try {
    items = await fbPull(read<string>(SINCE, ''));
  } catch (e) {
    log('warn', 'sync: pull failed', e instanceof Error ? e.message : String(e));
    throw e;
  }
  // the server's newest version of each item it sent
  const server = new Map<string, Op & { s: string }>();
  let since = read<string>(SINCE, '');
  for (const it of items) {
    const k = it.c + '\u0000' + it.id;
    const cur = server.get(k);
    if (!cur || cur.t < it.t) server.set(k, it);
    if (it.s > since) since = it.s;
  }

  // Local changes may have reordered history during the pull.
  orders = read<Orders>(ORDERS, {});
  // pending items: those the server already has newer (or the same) are done
  const pending = read<Op[]>(PENDING, []).filter((p) => {
    const s = server.get(p.c + '\u0000' + p.id);
    return !s || s.t < p.t;
  });
  const mine = new Map(pending.map((p) => [p.c + '\u0000' + p.id, p.t]));

  // apply the server's, except where a newer change here waits to go up
  const byKey = new Map<string, Op[]>();
  for (const [k, it] of server) {
    if ((mine.get(k) ?? -1) >= it.t) continue;
    const key = keyOf(it.c);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(it);
  }
  const changed: string[] = [];
  applying = true;
  try {
    for (const [key, list] of byKey) {
      const cur = read<unknown>(key, null);
      const next = apply(key, cur, list, orders);
      if (JSON.stringify(next) !== JSON.stringify(cur)) {
        persist(key, next);
        changed.push(key);
      }
    }
    persist(ORDERS, orders);
    persist(SINCE, since);
  } finally {
    applying = false;
    if (changed.includes('user-settings')) settingsChanged();
    if (changed.includes('follows')) document.dispatchEvent(new CustomEvent('lumo:follows'));
    if (changed.length) document.dispatchEvent(new CustomEvent('lumo:synced', { detail: changed }));
  }

  // send; changes made while sending stay pending
  if (pending.length) await fbPush(pending);
  const left = read<Op[]>(PENDING, []).filter((p) => !pending.some((s) => s.c === p.c && s.id === p.id && s.t === p.t));
  persist(PENDING, left);
  persist(AT, Date.now());

  return changed;
}

/* ---------------- account ---------------- */

/** Another account than the one this device's data came from, and there is data: it would mix into the new one. */
export const otherAccount = (a: { uid: string }) => {
  const was = read<string>(UID, '');
  return !!was && was !== a.uid && localHasData();
};

/** Anything of the synced kind here (bookmarks, history, progress, ticks, follows…)? */
export function localHasData(): boolean {
  // settings (players, Firebase keys…) and the bell's «seen» list are not what the question is about
  return ['favorites', 'history', 'progress', 'watched', 'follows'].some((k) => {
    const v = read<unknown>(k, null);
    return Array.isArray(v) ? v.length > 0 : !!v && typeof v === 'object' && Object.keys(v).length > 0;
  });
}

/** What the last «прибрати» removed (null: nothing to give back). */
export const backupAt = () => read<{ at: number } | null>(BACKUP, null)?.at || 0;

/** Give back what a sign-in removed: it joins the current account like a first sync (the account's data wins). */
export async function restoreBackup(): Promise<boolean> {
  const b = read<{ at: number; data: Record<string, string> } | null>(BACKUP, null);
  if (!b) return false;
  applying = true; // not as changes: the first sync below uploads them
  try {
    for (const [k, v] of Object.entries(b.data)) localStorage.setItem(k, v);
  } finally {
    applying = false;
  }
  localStorage.removeItem(BACKUP);
  for (const k of [JOINED, ORDERS]) localStorage.removeItem(k);
  settingsChanged();
  await syncNow().catch(() => {});
  document.dispatchEvent(new CustomEvent('lumo:synced', { detail: Object.keys(SYNCED) }));
  return true;
}

/**
 * Signed in (fb.ts did the request). `wipe`: remove what the previous account left here first, so it
 * doesn't go into this one. Then the first sync: this device's data joins the account's.
 */
export async function signedIn(a: FbAuth, wipe: boolean): Promise<void> {
  if (wipe) {
    // a copy first: on 2026-12-10 the user created two accounts in a row and the second one wiped the Mac
    const data: Record<string, string> = {};
    for (const k of Object.keys(SYNCED)) {
      const v = localStorage.getItem(k);
      if (v !== null) data[k] = v;
    }
    try {
      persist(BACKUP, { at: Date.now(), data });
    } catch (error) {
      fbSignOut();
      throw error;
    }
    for (const k of Object.keys(SYNCED)) localStorage.removeItem(k);
  }
  for (const k of [PENDING, SINCE, AT, JOINED, ORDERS]) localStorage.removeItem(k);
  write(UID, a.uid);
  settingsChanged();
  log('info', 'sync: signed in');
  await syncNow().catch(() => {});
  if (wipe) document.dispatchEvent(new CustomEvent('lumo:synced', { detail: Object.keys(SYNCED) }));
}

/** Sign out here; what is on this device stays (and is still marked as that account's). */
export function signOut() {
  fbSignOut();
  for (const k of [PENDING, SINCE, AT, JOINED, ORDERS]) localStorage.removeItem(k);
}

/** Hook into storage and sync now and then. */
export function installSync() {
  setWriteHook(record, Object.keys(SYNCED));
  // the account of the old sync server (0.23–0.26) is gone: its tokens mean nothing here
  for (const k of ['sync-token', 'sync-seq', 'sync-name', 'sync-off']) localStorage.removeItem(k);
  syncNow().catch(() => {});
  setInterval(() => {
    if (!document.hidden) syncNow().catch(() => {});
  }, EVERY);
}
