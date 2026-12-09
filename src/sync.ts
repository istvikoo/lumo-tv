// Sync between the user's devices through their own server (sync-server/server.mjs, v0.23.0).
// One account. Every write() of a synced localStorage key (syncdata.ts) becomes pending items; they go
// to the server on start, on return to Lumo, a few seconds after a change and every 10 min; what the
// other devices changed comes back in the same answer. Server address = setting `syncUrl` (from the
// gist); the device's own token lives in localStorage `sync-token` and is never synced.
import { request, HttpError } from './api/http';
import { read, write, setWriteHook, settingsChanged, settings } from './store';
import { diff, apply, squash, keyOf, SYNCED, type Op, type Orders } from './syncdata';
import { isDesktop, isAndroid } from './platform';
import { log } from './log';

const TOKEN = 'sync-token';
const PENDING = 'sync-pending';
const ORDERS = 'sync-orders';
const SEQ = 'sync-seq';
const AT = 'sync-at';
const JOINED = 'sync-joined';
const NAME = 'sync-name';
const OFF = 'sync-off'; // turned off here by hand: don't join again by the account key
const AFTER_CHANGE = 4000;
const EVERY = 10 * 60 * 1000;

const url = () => settings().syncUrl.trim().replace(/\/+$/, '');
const token = () => read<string>(TOKEN, '');
export const syncConfigured = () => !!url();
export const syncOn = () => !!url() && !!token();
export const lastSync = () => read<number>(AT, 0);
export const deviceName = () => read<string>(NAME, '');

let applying = false;
let timer = 0;

/** Called by store.write() for every key: changes of synced keys become pending items. */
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

const api = <T>(path: string, body?: unknown, method?: string) =>
  request<T>(url() + path, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    body,
    headers: token() ? { Authorization: 'Bearer ' + token() } : {},
    timeout: 20000,
  });

let running: Promise<string[]> | null = null;

/** Send what changed here, take what changed elsewhere. Resolves to the localStorage keys that changed here. */
export function syncNow(): Promise<string[]> {
  if (!syncOn()) {
    // not in yet: the account key may have just come with the gist
    return autoJoin().then(() => []);
  }
  running ||= run().finally(() => (running = null));
  return running;
}

async function run(): Promise<string[]> {
  const orders = read<Orders>(ORDERS, {});
  if (!read<boolean>(JOINED, false)) {
    // first time on this device: everything it has goes up, but what the others have wins
    const ops: Op[] = [];
    for (const key of Object.keys(SYNCED)) ops.push(...diff(key, null, read(key, null), 0, orders, true));
    write(ORDERS, orders);
    write(PENDING, squash(read<Op[]>(PENDING, []).concat(ops)));
    write(JOINED, true);
  }
  const sent = read<Op[]>(PENDING, []);
  let r: { seq: number; items: Op[] };
  try {
    r = await api<{ seq: number; items: Op[] }>('/v1/sync', { since: read<number>(SEQ, 0), ops: sent });
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) {
      forget();
      log('warn', 'sync: this device was removed from the account (or the account key changed)');
      autoJoin().catch(() => {}); // a new key in the gist: back in
    }
    throw e;
  }
  // what was sent is done; changes made while waiting stay pending
  const left = read<Op[]>(PENDING, []).filter((p) => !sent.some((s) => s.c === p.c && s.id === p.id && s.t === p.t));
  write(PENDING, left);
  write(SEQ, r.seq);
  write(AT, Date.now());

  // a newer change made here meanwhile wins over the server's
  const newer = new Map(left.map((p) => [p.c + '\u0000' + p.id, p.t]));
  const byKey = new Map<string, Op[]>();
  for (const it of r.items) {
    if ((newer.get(it.c + '\u0000' + it.id) ?? -1) >= it.t) continue;
    const key = keyOf(it.c);
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(it);
  }
  const changed: string[] = [];
  applying = true;
  try {
    for (const [key, items] of byKey) {
      const cur = read<unknown>(key, null);
      const next = apply(key, cur, items, orders);
      if (JSON.stringify(next) !== JSON.stringify(cur)) {
        write(key, next);
        changed.push(key);
      }
    }
  } finally {
    applying = false;
  }
  write(ORDERS, orders);
  if (changed.includes('user-settings')) settingsChanged();
  if (changed.includes('follows')) document.dispatchEvent(new CustomEvent('lumo:follows'));
  if (changed.length) document.dispatchEvent(new CustomEvent('lumo:synced', { detail: changed }));
  return changed;
}

/** Leave the account on this device (its data stays here). `byHand`: don't join by the account key again. */
export function forget(byHand = false) {
  for (const k of [TOKEN, PENDING, SEQ, AT, JOINED, NAME, ORDERS]) localStorage.removeItem(k);
  if (byHand) write(OFF, true);
}

let joining: Promise<boolean> | null = null;

/**
 * The gist has the account key (`syncKey`) and this device isn't in yet: join at once, no code.
 * Not after «Вимкнути тут». A wrong / changed key = nothing happens (the code still works).
 */
export function autoJoin(): Promise<boolean> {
  const key = settings().syncKey.trim();
  // never from `vite dev`: a test browser has the keyed build and joined the account twice (2026-12-09)
  if (import.meta.env.DEV || !url() || !key || token() || read<boolean>(OFF, false)) return Promise.resolve(false);
  joining ||= (async () => {
    try {
      const name = guessName();
      const r = await request<{ token: string }>(url() + '/v1/pair/key', { method: 'POST', body: { name, key } });
      forget();
      write(TOKEN, r.token);
      write(NAME, name);
      log('info', 'sync: joined by the account key');
      await syncNow().catch(() => {});
      return true;
    } catch (e) {
      log('warn', 'sync: account key not accepted', e instanceof HttpError ? e.status : String(e));
      return false;
    }
  })().finally(() => (joining = null));
  return joining;
}

/* ---------------- devices ---------------- */

/** A name the other devices will see: «Mac», the TV / phone model. */
export function guessName(): string {
  if (isDesktop) return 'Mac';
  if (!isAndroid) return 'Браузер';
  const m = /;\s*([^;)]+?)\s+Build\//.exec(navigator.userAgent);
  return (m?.[1] || 'Android').slice(0, 40);
}

/** This device asks to join: shows the code until another device (or the server, for the first one) lets it in. */
let pairingRun = 0;

export async function startPairing(): Promise<{ code: string; first: boolean; wait: (stop: () => boolean) => Promise<boolean> }> {
  const run = ++pairingRun; // pressing again ends the earlier wait: one device asks one at a time
  const name = guessName();
  const r = await request<{ code: string; poll: string; first: boolean }>(url() + '/v1/pair/start', { method: 'POST', body: { name } });
  const wait = async (stop: () => boolean) => {
    const end = Date.now() + 10 * 60 * 1000;
    let pause = 2500;
    const over = () => stop() || run !== pairingRun;
    while (Date.now() < end && !over()) {
      await new Promise((res) => setTimeout(res, pause));
      if (over()) return false;
      try {
        const p = await request<{ token?: string; waiting?: boolean }>(url() + '/v1/pair/poll', { method: 'POST', body: { poll: r.poll } });
        if (p.token) {
          forget();
          localStorage.removeItem(OFF);
          write(TOKEN, p.token);
          write(NAME, name);
          await syncNow().catch(() => {});
          return true;
        }
        pause = 2500;
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return false; // expired
        pause = Math.min(pause * 2, 20000); // 429, no network: ask less often
      }
    }
    return false;
  };
  return { code: r.code, first: r.first, wait };
}

export const approve = (code: string) => api<{ ok: boolean; name: string }>('/v1/pair/approve', { code: code.replace(/\D/g, '') });
export const devices = () => api<{ id: string; name: string; seen: number; added: number; me: boolean }[]>('/v1/devices');
export const removeDevice = (id: string) => api<{ ok: boolean }>('/v1/devices/' + encodeURIComponent(id), undefined, 'DELETE');

/** Hook into storage and sync now and then. */
export function installSync() {
  setWriteHook(record, Object.keys(SYNCED));
  syncNow().catch(() => {});
  setInterval(() => {
    if (!document.hidden) syncNow().catch(() => {});
  }, EVERY);
}
