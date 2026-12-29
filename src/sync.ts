// Sync between devices, through Firebase (0.27.0; 0.23–0.26 used the user's own server).
// Every user has their own account (e-mail + password, fb.ts); every write() of a synced localStorage key
// (syncdata.ts) becomes pending items. A sync: take what the server got since the last time, drop pending
// items the server already has newer, apply the rest of the server's, send the pending ones. On start, on
// return to Lumo, 4 s after a change and every 10 min.
import { read, write, setWriteHook, settingsChanged } from './store';
import { diff, apply, squash, keyOf, opKey, SYNCED, SYNC_SETTINGS, type Op, type Orders } from './syncdata';
import { fbConfigured, fbUser, fbSignOut, fbPull, fbPush, serverNow, type FbAuth } from './fb';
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
// Signing in may still be waiting for the user's merge/clear choice.
function activeAccount() {
  const uid = fbUser()?.uid;
  return !!uid && read(UID, uid) === uid;
}
export const syncOn = () => fbConfigured() && activeAccount();
/** Signed out by Firebase (the password was changed, the account removed), not by the user. */
export const syncExpired = () => !fbUser() && read<boolean>(JOINED, false);
export const lastSync = () => read<number>(AT, 0);
export const account = () => fbUser()?.email || '';

function persist(key: string, value: unknown) {
  if (!write(key, value)) throw new Error(t('Не вдалося зберегти зміни. Перевір вільне місце на пристрої.'));
}

let applying = false;
let timer = 0;
// The data write may fit while its queue entry doesn't. Keep it available for
// the next sync in this process, even if the device has run out of space.
let unsaved: Op[] | null = null;
const queued = () => unsaved ?? read<Op[]>(PENDING, []);

function saveQueue(ops: Op[]) {
  persist(PENDING, ops);
  unsaved = null;
}

function scheduleSync() {
  clearTimeout(timer);
  timer = window.setTimeout(() => syncNow().catch(() => {}), AFTER_CHANGE);
}

/**
 * Changes made while signed out wait for the account this device's data belongs to. Not the followed shows: their
 * checks go on without other devices' changes and, sent later, would win over an author chosen there.
 */
const waits = (key: string) => !!read(UID, '') && key !== 'follows';

/** Called by store.write() for every synced key: changes become pending items. */
function record(key: string, before: unknown, after: unknown) {
  if (applying || !SYNCED[key] || !(activeAccount() || waits(key))) return;
  const orders = read<Orders>(ORDERS, {});
  const pending = queued();
  // Two edits to the same item can happen in one millisecond, even during a push.
  const now = pending.reduce((t, p) => Math.max(t, p.t + 1), serverNow());
  const ops = diff(key, before, after, now, orders);
  if (!ops.length) return;
  const next = squash(pending.concat(ops));
  unsaved = write(PENDING, next) ? null : next;
  if (SYNCED[key].kind === 'list') write(ORDERS, orders);
  scheduleSync();
}

let running: Promise<string[]> | null = null;
let session = 0;
let pulledAt = 0;
/** When other devices' changes were last taken: a sync may fail after that, while sending. */
export const lastPull = () => pulledAt;
type Backup = { at: number; data: Record<string, string> };

function resetSession() {
  clearTimeout(timer);
  session++;
  running = null;
}

function checkSession(started: number) {
  if (started !== session || !syncOn()) throw new Error(t('Не виконано вхід'));
}

function startSync(backup?: Backup) {
  const started = session;
  running = run(started, backup).finally(() => {
    if (started === session) running = null;
  });
  return running;
}

/** Send what changed here, take what changed elsewhere. Resolves to the localStorage keys that changed here. */
export function syncNow(): Promise<string[]> {
  if (!syncOn()) return Promise.resolve([]);
  return running || startSync();
}

/** Only import absent items. Remote deletions, local edits and device settings all survive a restore. */
function missingFromBackup(backup: Backup, server: Map<string, Op>): Op[] {
  const pending = new Set(queued().map(opKey));
  const missing: Op[] = [];
  for (const [key, spec] of Object.entries(SYNCED)) {
    if (!(key in backup.data)) continue;
    const local = diff(key, null, read(key, null), 0, {}, true);
    const ids = new Set(local.map((op) => op.id));
    const saved = diff(key, null, JSON.parse(backup.data[key]), 0, {}, true);
    // Append restored titles below existing ones, including in capped history and progress lists.
    let order = 0;
    if (spec.kind === 'list') {
      for (const op of server.values()) {
        if (op.c === spec.c && !op.del) order = Math.min(order, Number((op.v as { o: number })?.o) || 0);
      }
    }
    for (const op of saved) {
      if (ids.has(op.id) || server.has(opKey(op)) || pending.has(opKey(op))) continue;
      if (spec.kind === 'list') (op.v as { o: number }).o = --order;
      missing.push(op);
    }
  }
  return missing;
}

/** Apply only remote winners. Re-read the queue and list order after every network round trip. */
function receive(server: Map<string, Op>, since?: string) {
  const orders = read<Orders>(ORDERS, {});
  const queue = queued();
  const pending = queue.filter((op) => (server.get(opKey(op))?.t ?? -1) < op.t);
  const mine = new Set(pending.map(opKey));
  const byKey = new Map<string, Op[]>();
  for (const [k, it] of server) {
    if (mine.has(k)) continue;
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
    if (pending.length !== queue.length) saveQueue(pending);
    if (since !== undefined) persist(SINCE, since);
  } finally {
    applying = false;
    if (changed.includes('user-settings')) settingsChanged();
    if (changed.includes('follows')) document.dispatchEvent(new CustomEvent('lumo:follows'));
    if (changed.length) document.dispatchEvent(new CustomEvent('lumo:synced', { detail: changed }));
  }
  return { changed, pending };
}

async function run(started: number, backup?: Backup): Promise<string[]> {
  if (!read<boolean>(JOINED, false)) {
    // On rejoining the same account preserve unsent edits, including deletions and those made while signed out,
    // unless the local value is another one by now.
    const orders = read<Orders>(ORDERS, {});
    const ops: Op[] = [];
    for (const key of Object.keys(SYNCED)) ops.push(...diff(key, null, read(key, null), 0, orders, true));
    const local = new Map(ops.map((op) => [opKey(op), op]));
    const previous = queued().filter((op) => {
      const current = local.get(opKey(op));
      return op.del ? !current : current && JSON.stringify(op.v) === JSON.stringify(current.v);
    });
    persist(ORDERS, orders);
    saveQueue(squash(previous.concat(ops)));
    persist(JOINED, true);
  }

  let since = backup ? '' : read<string>(SINCE, '');
  let items: (Op & { s: string })[];
  try {
    items = await fbPull(since);
  } catch (e) {
    log('warn', 'sync: pull failed', e instanceof Error ? e.message : String(e));
    throw e;
  }
  checkSession(started);
  const server = new Map<string, Op>();
  for (const it of items) {
    const k = opKey(it);
    const cur = server.get(k);
    if (!cur || cur.t < it.t) server.set(k, it);
    if (it.s > since) since = it.s;
  }
  if (backup) {
    // The backup itself is the durable retry queue. Never replace local collections with it.
    const missing = missingFromBackup(backup, server);
    if (missing.length) {
      const conflicts = await fbPush(missing);
      checkSession(started);
      for (const op of [...missing, ...conflicts]) server.set(opKey(op), op);
    }
  }
  const { changed, pending } = receive(server, since);
  pulledAt = Date.now();
  if (pending.length) {
    checkSession(started);
    const conflicts = await fbPush(pending);
    checkSession(started);
    if (conflicts.length) {
      const winners = receive(new Map(conflicts.map((op) => [opKey(op), op])));
      for (const key of winners.changed) if (!changed.includes(key)) changed.push(key);
    }
    // A newer change made while sending must stay queued.
    const sent = new Map(pending.map((op) => [opKey(op), op.t]));
    const left = queued().filter((op) => sent.get(opKey(op)) !== op.t);
    saveQueue(left);
    if (left.length) scheduleSync(); // the original timer may have fired during the push
  }
  persist(AT, Date.now());
  if (backup) localStorage.removeItem(BACKUP);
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

/** Serialize the full restore with an ongoing incremental sync. Keep the copy on any failure. */
export async function restoreBackup(): Promise<boolean> {
  const started = session;
  while (running) {
    await running;
    checkSession(started);
  }
  const backup = read<Backup | null>(BACKUP, null);
  if (!backup) return false;
  checkSession(started);
  await startSync(backup);
  return true;
}

/**
 * Signed in (fb.ts did the request). `wipe`: remove what the previous account left here first, so it
 * doesn't go into this one. Then the first sync: this device's data joins the account's.
 */
export async function signedIn(a: FbAuth, wipe: boolean): Promise<void> {
  if (fbUser()?.uid !== a.uid) throw new Error(t('Вхід скасовано'));
  resetSession();
  const sameAccount = read(UID, '') === a.uid;
  if (wipe) {
    const data: Record<string, string> = {};
    const device = read<Record<string, string>>('user-settings', {});
    const shared: Record<string, string> = {};
    for (const key of SYNC_SETTINGS) {
      if (key in device) shared[key] = device[key];
      delete device[key];
    }
    for (const k of Object.keys(SYNCED)) {
      if (k === 'user-settings') continue;
      const v = localStorage.getItem(k);
      if (v !== null) data[k] = v;
    }
    if (Object.keys(shared).length) data['user-settings'] = JSON.stringify(shared);
    applying = true;
    try {
      persist(BACKUP, { at: Date.now(), data });
      if (data['user-settings']) persist('user-settings', device);
      for (const k of Object.keys(data)) if (k !== 'user-settings') localStorage.removeItem(k);
    } catch (error) {
      fbSignOut();
      throw error;
    } finally {
      applying = false;
    }
  }
  if (!sameAccount || wipe) {
    unsaved = null;
    localStorage.removeItem(PENDING);
    localStorage.removeItem(ORDERS);
  }
  for (const k of [SINCE, AT, JOINED]) localStorage.removeItem(k);
  settingsChanged();
  try {
    persist(UID, a.uid);
  } catch (e) {
    fbSignOut();
    throw e;
  }
  log('info', 'sync: signed in');
  const started = session;
  try {
    await syncNow();
  } finally {
    if (wipe && session === started) document.dispatchEvent(new CustomEvent('lumo:synced', { detail: Object.keys(SYNCED) }));
  }
}

/** Keep unsent edits, and those made from now on, with this device's UID until sign-in decides which account to use. */
export function signOut() {
  resetSession();
  fbSignOut();
  for (const k of [SINCE, AT, JOINED]) localStorage.removeItem(k);
}

/** Hook into storage before recovery. The caller starts the first sync afterwards. */
export function installSync() {
  setWriteHook(record, Object.keys(SYNCED));
  // the account of the old sync server (0.23–0.26) is gone: its tokens mean nothing here
  for (const k of ['sync-token', 'sync-seq', 'sync-name', 'sync-off']) localStorage.removeItem(k);
  setInterval(() => {
    if (!document.hidden) syncNow().catch(() => {});
  }, EVERY);
}
