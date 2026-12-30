// Sync, PURE part: what is synced and how localStorage values turn into items and back.
// An item = one bookmark / title in history / tick / followed show / setting, with the time of its
// last change (`t`); the newest change wins, a removal is an item too (`del`). Lists keep their order
// through `o` (when an item came to the front), so they come out the same on every device.
// Tests: npm run test:sync

export type Op = { c: string; id: string; v?: unknown; del?: boolean; t: number };
export const opKey = (op: Op) => op.c + '\u0000' + op.id;
/** Order of list items, per collection: id → o */
export type Orders = Record<string, Record<string, number>>;

type Kind =
  | { kind: 'list'; id: (x: any) => string; max?: number }
  | { kind: 'record'; only?: readonly string[] }
  | { kind: 'set' };

const card = (x: any) => (x && x.type ? x.type + ':' + x.id : '');

/** Settings that belong to the person, not to the device (players, input, language stay on it). */
export const SYNC_SETTINGS = ['autoPick', 'pickQuality', 'pickLang', 'pickTracker', 'pickCodec', 'posterQuality', 'homeLayout', 'homeLimit', 'watchedPercent'] as const;

/** localStorage key → collection */
export const SYNCED: Record<string, { c: string } & Kind> = {
  favorites: { c: 'fav', kind: 'list', id: card },
  history: { c: 'hist', kind: 'list', id: card, max: 200 },
  progress: { c: 'prog', kind: 'list', id: (p) => card(p?.card), max: 50 },
  follows: { c: 'follow', kind: 'list', id: (f) => card(f?.card) },
  watched: { c: 'watched', kind: 'record' },
  positions: { c: 'pos', kind: 'record' },
  queries: { c: 'query', kind: 'record' },
  unfollowed: { c: 'unfollow', kind: 'set' },
  'follows-seen': { c: 'seen', kind: 'set' },
  'user-settings': { c: 'setting', kind: 'record', only: SYNC_SETTINGS },
};

export const keyOf = (c: string) => Object.keys(SYNCED).find((k) => SYNCED[k].c === c);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What changed between two values of one localStorage key. `orders` is updated for lists.
 * `t` = the time of the change; for a first upload of a device's own data pass `initial`
 * (then t is tiny, so what other devices already have wins, and nothing is removed).
 */
export function diff(key: string, before: any, after: any, t: number, orders: Orders, initial = false): Op[] {
  const spec = SYNCED[key];
  if (!spec) return [];
  const ops: Op[] = [];
  const c = spec.c;
  if (spec.kind === 'list') {
    const old: any[] = Array.isArray(before) ? before : [];
    const now: any[] = Array.isArray(after) ? after : [];
    const ord = (orders[c] ||= {});
    const oldIdx = new Map(old.map((x, i) => [spec.id(x), i]));
    const oldVal = new Map(old.map((x) => [spec.id(x), x]));
    const seen = new Set<string>();
    const nowIds = new Set(now.map((x) => spec.id(x)));
    let prev: string | null = null;
    now.forEach((x, i) => {
      const id = spec.id(x);
      if (!id || seen.has(id)) return;
      seen.add(id);
      const was = oldIdx.get(id);
      const before = ord[id];
      if (initial) ord[id] ??= now.length - i;
      // put at the front (bookmarked, played): the newest order. Items that only shifted up because
      // one above was removed keep theirs.
      else if (i === 0 && was !== 0 && (was === undefined || old.slice(0, was).some((y) => nowIds.has(spec.id(y))))) ord[id] = t;
      // new somewhere inside the list (rare): just below its neighbour
      else if (ord[id] === undefined) ord[id] = prev !== null && ord[prev] !== undefined ? ord[prev] - 0.001 : t;
      prev = id;
      if (initial || was === undefined || ord[id] !== before || !same(oldVal.get(id), x))
        ops.push({ c, id, v: { x, o: ord[id] }, t: initial ? 1 : t });
    });
    if (!initial)
      for (const id of oldIdx.keys())
        if (id && !seen.has(id)) {
          delete ord[id];
          ops.push({ c, id, del: true, t });
        }
    return ops;
  }
  if (spec.kind === 'record') {
    const old = before && typeof before === 'object' ? before : {};
    const now = after && typeof after === 'object' ? after : {};
    const ok = (k: string) => !spec.only || spec.only.includes(k);
    for (const k of Object.keys(now)) if (ok(k) && (initial || !same(old[k], now[k]))) ops.push({ c, id: k, v: now[k], t: initial ? 1 : t });
    if (!initial) for (const k of Object.keys(old)) if (ok(k) && !(k in now)) ops.push({ c, id: k, del: true, t });
    return ops;
  }
  const old = new Set((Array.isArray(before) ? before : []).map(String));
  const now = new Set((Array.isArray(after) ? after : []).map(String));
  for (const k of now) if (initial || !old.has(k)) ops.push({ c, id: k, v: 1, t: initial ? 1 : t });
  if (!initial) for (const k of old) if (!now.has(k)) ops.push({ c, id: k, del: true, t });
  return ops;
}

/** Changes from other devices put into the current value of one key. Returns the new value. */
export function apply(key: string, cur: any, items: Op[], orders: Orders): any {
  const spec = SYNCED[key];
  if (!spec || !items.length) return cur;
  if (spec.kind === 'list') {
    const ord = (orders[spec.c] ||= {});
    const map = new Map<string, any>();
    const list: any[] = Array.isArray(cur) ? cur : [];
    list.forEach((x, i) => {
      const id = spec.id(x);
      if (!id) return;
      map.set(id, x);
      ord[id] ??= list.length - i; // never synced yet: below everything that was
    });
    for (const it of items) {
      if (it.del) {
        map.delete(it.id);
        delete ord[it.id];
      } else if (it.v && typeof it.v === 'object' && 'x' in (it.v as any)) {
        map.set(it.id, (it.v as any).x);
        ord[it.id] = Number((it.v as any).o) || 0;
      }
    }
    const out = [...map.entries()].sort((a, b) => (ord[b[0]] || 0) - (ord[a[0]] || 0)).map((e) => e[1]);
    return spec.max ? out.slice(0, spec.max) : out;
  }
  if (spec.kind === 'record') {
    const out = { ...(cur && typeof cur === 'object' ? cur : {}) };
    for (const it of items) {
      if (spec.only && !spec.only.includes(it.id)) continue;
      if (it.del) delete out[it.id];
      else out[it.id] = it.v;
    }
    return out;
  }
  const out: any[] = Array.isArray(cur) ? cur.slice() : [];
  const numeric = out.length ? typeof out[0] === 'number' : key === 'unfollowed';
  const has = new Set(out.map(String));
  for (const it of items) {
    if (it.del) {
      const i = out.findIndex((x) => String(x) === it.id);
      if (i >= 0) out.splice(i, 1);
      has.delete(it.id);
    } else if (!has.has(it.id)) {
      out.push(numeric ? Number(it.id) : it.id);
      has.add(it.id);
    }
  }
  return out;
}

/** Pending changes: the newest per item. */
export function squash(ops: Op[]): Op[] {
  const m = new Map<string, Op>();
  for (const op of ops) {
    const k = opKey(op);
    const cur = m.get(k);
    if (!cur || cur.t <= op.t) m.set(k, op);
  }
  return [...m.values()];
}
