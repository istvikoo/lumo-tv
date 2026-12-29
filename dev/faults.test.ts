// Run: npm run test:faults — whose fault a failed torrent is, following with a late or missing sync, limits of jac.red
const mem = new Map<string, string>();
const g = globalThis as any;
g.localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};
g.window = g;
g.CustomEvent ??= class extends Event {};
const node = (): any => ({
  style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  setAttribute() {}, append() {}, appendChild() {}, addEventListener() {}, remove() {}, querySelector: () => null, querySelectorAll: () => [],
});
g.document = Object.assign(new EventTarget(), { ...node(), addEventListener() {}, documentElement: node(), body: node(), createElement: node, createTextNode: node, getElementById: node });

type Answer = { status?: number; json?: unknown } | 'offline';
let route: (url: string, body: any) => Answer = () => 'offline';
g.fetch = async (url: string, init: any = {}) => {
  const a = route(String(url), init.body ? JSON.parse(init.body) : null);
  if (a === 'offline') throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(a.json ?? {}), { status: a.status ?? 200 });
};

let bad = 0;
const eq = (name: string, got: unknown, exp: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) bad++;
  console.log(ok ? 'ok ' : 'BAD', name, ok ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`);
};

(async () => {
  const { saveSettings, read } = await import('../src/store');
  const ts = await import('../src/api/torrserver');
  const { installSync, syncNow } = await import('../src/sync');
  const { follows, stopFollowing, checkFollows } = await import('../src/follows');
  saveSettings({ tsMode: 'remote', tsUrl: 'http://ts.test' });

  /* a torrent did not open */
  const fault = () => ts.add('magnet:x', 't', '').then(() => null, ts.releaseFault);
  route = () => 'offline';
  eq('TorrServer is off', await fault(), false);
  route = (url) => (url.endsWith('/echo') ? { json: 'MatriX' } : { status: 401 });
  eq('wrong password', await fault(), false);
  route = (url) => (url.endsWith('/echo') ? { json: 'MatriX' } : { status: 500 });
  eq('a dead release', await fault(), true);

  let asked = 0;
  route = () => (++asked === 1 ? 'offline' : { json: { hash: 'h', file_stats: [{ id: 1, path: 'a.mkv', length: 1 }] } });
  eq('one lost check', (await ts.waitFiles('h', () => false)).files.length, 1);
  route = () => (asked++, 'offline');
  asked = 0;
  eq('the server is gone', [await ts.waitFiles('h', () => false).then(() => 'files', () => 'error'), asked], ['error', 2]);

  /* following on two devices */
  const follow = (author: string) => ({
    card: { id: 7, type: 'tv', title: 'Show', original: 'Show', year: '2026', poster: null, vote: 0 },
    show: { names: ['Show'], counts: { 1: 9 }, aired: { s: 1, e: 2, date: '2026-01-01' }, next: null, ended: false },
    base: { s: 1, e: 1 }, own: [], target: 'S01E02', since: 0, ready: null, alt: null, skip: [], searchAt: 0, tmdbAt: Date.now(),
    binding: { trackers: ['T'], allAuthors: [author], authors: [author], any: false, quality: '1080p', source: 'Prowlarr', page: '', stem: 'show' },
  });
  saveSettings({ fbApiKey: 'k', fbProject: 'p', tmdbKey: 'k', src2On: '0', parserType: 'prowlarr', parserUrl: 'http://pr.test', parserKey: 'k' });
  mem.set('fb-auth', JSON.stringify({ uid: 'u', email: 'e', refresh: 'r', id: 'i', exp: Date.now() + 3600000 }));
  mem.set('sync-uid', '"u"');
  mem.set('sync-joined', 'true');
  installSync();
  const reset = () => {
    for (const k of ['follows', 'unfollowed', 'sync-pending', 'sync-orders', 'sync-since']) mem.delete(k);
    mem.set('follows', JSON.stringify([follow('old')]));
  };
  /** what the phone has sent while this device was not looking */
  let phone: { c: string; id: string; v?: unknown; del?: boolean; t: number }[] = [];
  const order: string[] = [];
  const online = (url: string): Answer => {
    if (url.includes(':runQuery')) {
      order.push('pull');
      return { json: phone.map((o) => ({ document: { fields: {
        c: { stringValue: o.c }, id: { stringValue: o.id }, t: { integerValue: String(o.t) }, s: { timestampValue: '2026-01-01T00:00:00Z' },
        ...(o.del ? { del: { booleanValue: true } } : { v: { stringValue: JSON.stringify(o.v) } }),
      } } })) };
    }
    if (url.includes('pr.test')) order.push('search');
    return { json: url.includes('pr.test') ? [] : {} };
  };

  reset();
  phone = [{ c: 'follow', id: 'tv:7', v: { x: follow('new'), o: 1 }, t: Date.now() - 1000 }];
  route = online;
  await checkFollows();
  eq('sync first, then search', order.slice(0, 2), ['pull', 'search']);
  eq('the author chosen on the phone stays', follows()[0].binding?.authors, ['new']);

  reset();
  route = () => 'offline';
  await checkFollows();
  eq('an offline check leaves nothing to send', read('sync-pending', []), []);

  reset();
  order.length = 0;
  route = (url) => (url.includes(':runQuery') ? { status: 503 } : online(url));
  await checkFollows();
  eq('only Firebase is down: no search, nothing to send', [order, read('sync-pending', [])], [[], []]);

  reset();
  mem.set('sync-pending', JSON.stringify([{ c: 'query', id: 'tv:7', v: 'q', t: Date.now() }]));
  route = (url) => (url.includes(':commit') ? { status: 503 } : online(url));
  await checkFollows();
  eq('sending fails, but the changes were taken: the check goes on', [order, follows()[0].binding?.authors], [['pull', 'search'], ['new']]);

  reset();
  stopFollowing({ id: 7 });
  // a device with an older Lumo brings the show back
  mem.set('sync-pending', '[]');
  phone = [{ c: 'follow', id: 'tv:7', v: { x: follow('old'), o: 1 }, t: Date.now() + 1000 }];
  route = online;
  await syncNow();
  eq('it was brought back', read<unknown[]>('follows', []).length, 1);
  eq('turned off by hand stays off', follows(), []);

  /* a wrong clock: the time of a change is the server's */
  const { toggleFavorite } = await import('../src/store');
  const HOUR = 3600000, DAY = 24 * HOUR;
  const changedAt = async (serverAhead: number) => {
    reset();
    mem.delete('favorites');
    route = () => ({ json: [{ readTime: new Date(Date.now() + serverAhead).toISOString() }] });
    await syncNow();
    toggleFavorite({ id: 5, type: 'movie', title: 'm', original: 'm', year: '2020', poster: null, vote: 0 });
    const off = read<{ c: string; t: number }[]>('sync-pending', []).find((o) => o.c === 'fav')!.t - Date.now();
    return Math.round(off / 10000) * 10; // seconds
  };
  eq('the device is two hours fast', await changedAt(-2 * HOUR), -7200);
  eq('the device is two hours slow', await changedAt(2 * HOUR), 7200);
  eq('a right clock is left alone', await changedAt(20000), 0);
  await changedAt(2 * HOUR);
  route = () => ({ json: [{}] });
  await syncNow();
  eq('an answer without a time keeps what is known', read('sync-clock', 0) > HOUR, true);

  /* the sign-in is dead (the password was changed elsewhere) */
  const { syncExpired, signOut } = await import('../src/sync');
  let told = '';
  g.dispatchEvent = (e: Event) => (told = e.type);
  mem.set('sync-joined', 'true');
  mem.set('sync-clock', '0');
  mem.set('fb-auth', JSON.stringify({ uid: 'u', email: 'e', refresh: 'r', id: 'i', exp: 0 }));
  reset();
  route = (url) => (url.includes('securetoken') ? { status: 400 } : online(url));
  eq('the sync fails', await syncNow().then(() => 'ok', () => 'failed'), 'failed');
  eq('the user is told, now and in Settings', [told, syncExpired()], ['lumo:signed-out', true]);
  const waiting = () => read<{ c: string }[]>('sync-pending', []).map((o) => o.c).sort();
  await checkFollows();
  eq('a check of the followed shows is not sent later', [follows()[0].searchAt > 0, waiting()], [true, []]);
  mem.delete('favorites');
  toggleFavorite({ id: 6, type: 'movie', title: 'm', original: 'm', year: '2020', poster: null, vote: 0 });
  stopFollowing({ id: 7 });
  eq('what the user does is', waiting(), ['fav', 'unfollow']);
  mem.set('sync-pending', '[]');
  mem.set('fb-auth', JSON.stringify({ uid: 'v', email: 'e', refresh: 'r', id: 'i', exp: Date.now() + HOUR }));
  toggleFavorite({ id: 9, type: 'movie', title: 'm', original: 'm', year: '2020', poster: null, vote: 0 });
  eq('another account signed in, not chosen yet: still for the old one', waiting(), ['fav']);
  signOut();
  eq('signed out by hand: nothing has expired', syncExpired(), false);
  mem.delete('sync-uid');
  mem.set('sync-pending', '[]');
  toggleFavorite({ id: 8, type: 'movie', title: 'm', original: 'm', year: '2020', poster: null, vote: 0 });
  eq('no account yet: nothing waits', waiting(), []);

  /* jac.red: one search at a time, few that nobody asked for, silence after a refusal */
  const { search } = await import('../src/picks');
  const { searchOne, testSource } = await import('../src/api/parser');
  saveSettings({ src2On: '1', src2Url: 'https://jac.red', src2Key: '', parserUrl: '' });
  const clock = Date.now, timer = g.setTimeout;
  let skew = 0;
  Date.now = () => clock() + skew;
  // a pause passes at once, a request keeps its time limit
  g.setTimeout = (f: () => void, ms = 0) => (ms > 6000 ? timer(f, ms) : timer(() => { skew += ms; f(); }));
  const sent: number[] = []; // a moment after the turn was taken
  let status = 200;
  route = () => (sent.push(Date.now()), { status, json: { Results: [] } });
  const ask = (q: string, wait?: (ready: () => boolean) => Promise<void>) =>
    search(() => [q], () => true, wait ? undefined : 0, undefined, wait, 8).then(() => 'ok', () => 'failed');
  const open = async (ready: () => boolean) => { while (!ready()) await new Promise((r) => g.setTimeout(r, 700)); };

  eq('two searches by hand at once', await Promise.all([ask('a'), ask('b')]), ['ok', 'ok']);
  eq('go one after another', sent.length === 2 && sent[1] - sent[0] > 5900, true);
  let closed = '';
  void ask('c', () => new Promise(() => {})).then((x) => (closed = x));
  await new Promise((r) => timer(r, 20));
  eq('a page closed while it waited sends nothing', [sent.length, closed], [2, '']);
  eq('an open one gets its answer', [await ask('d', open), sent.length, sent[2] - sent[1] > 5900], ['ok', 3, true]);
  eq('and the next one has it at once', [await ask('d', open), sent.length], ['ok', 3]);
  for (let i = 4; i <= 8; i++) await ask('page ' + i, open);
  eq('the ninth in five minutes is not sent', [await ask('e', open), sent.length], ['failed', 8]);
  eq('by hand it is', [await ask('e'), sent.length], ['ok', 9]);

  const show = { ...follow('old'), tmdbAt: Date.now(), binding: { ...follow('old').binding, source: 'jac.red' } };
  mem.delete('unfollowed');
  mem.set('follows', JSON.stringify([show]));
  await checkFollows();
  eq('followed shows wait for the next check', [follows()[0].searchAt, sent.length], [0, 9]);
  skew += 5 * 60000;
  await checkFollows();
  eq('and are searched for then', [follows()[0].searchAt > 0, sent.length], [true, 10]);
  // fifteen shows and «Перевірити зараз»
  skew += 5 * 60000;
  sent.length = 0;
  mem.set('follows', JSON.stringify(Array.from({ length: 15 }, (_, i) => ({ ...show, card: { ...show.card, id: 100 + i }, tmdbAt: Date.now(), searchAt: Date.now() - (i + 1) * DAY }))));
  await checkFollows(true);
  const searched = () => follows().filter((f) => Date.now() - f.searchAt < HOUR).map((f) => f.card.id).sort();
  eq('a check by hand stops at eight, the longest waiting first', [sent.length, searched()], [8, [107, 108, 109, 110, 111, 112, 113, 114]]);
  mem.delete('follows');
  skew += 5 * 60000;
  sent.length = 10;
  eq('pages search again too', [await ask('f', open), sent.length], ['ok', 11]);

  status = 403;
  eq('blocked', [await ask('g'), sent.length], ['failed', 12]);
  eq('not asked again, even by hand', [await ask('h'), await ask('i', open), sent.length], ['failed', 'failed', 12]);
  eq('nor after a restart', read<number>('jacred-rest', 0) - Date.now() > 29 * 60000, true);
  eq('the check in Settings asks', [await testSource('extra').then(() => 'ok', () => 'failed'), sent.length], ['failed', 13]);
  status = 200;
  eq('and ends the rest', [await testSource('extra').then(() => 'ok', () => 'failed'), await ask('j'), sent.length], ['ok', 'ok', 15]);
  status = 429;
  await ask('k');
  status = 200;
  eq('too fast: a minute of rest', [await ask('l'), sent.length], ['failed', 16]);
  skew += 61000;
  eq('and on', [await ask('l'), sent.length], ['ok', 17]);
  skew += 5 * 60000; // past the limit for pages, within the ten minutes an error is kept
  eq('a page does not keep the refusal', [await ask('k', open), sent.length], ['ok', 18]);
  status = 403;
  await ask('p');
  skew -= 10 * 60000;
  eq('a clock put back does not end the rest', [await ask('q'), sent.length], ['failed', 19]);
  status = 200;
  await testSource('extra');
  skew -= 4 * 60000;
  const before = Date.now();
  eq('nor hold a search for minutes', [await ask('r'), sent.length, Date.now() - before < 1000], ['ok', 21, true]);
  skew += 6000;
  void search(() => ['s', 't'], () => false, undefined, undefined, () => new Promise(() => {}));
  await new Promise((r) => timer(r, 20));
  eq('a page closed after its first query does not send the second', sent.length, 22);
  const cancel = new AbortController();
  const src = { name: 'jac.red', type: 'jackett' as const, url: 'https://jac.red', key: '' };
  const late = searchOne(src, 'm', undefined, cancel.signal).catch((e) => e.name);
  cancel.abort();
  eq('cancelled while it waited', [await late, sent.length], ['AbortError', 22]);
  await Promise.all(['n', 'o'].map((q) => searchOne({ ...src, url: 'http://nas:9117' }, q)));
  eq('a Jackett of one\'s own is not held back', sent[23] - sent[22] < 1000, true);

  console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
  process.exit(bad ? 1 : 0);
})();
export {};
