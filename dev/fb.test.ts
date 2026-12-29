// npm run test:fb — the Firebase sync against the local emulator (Auth + Firestore with firebase/firestore.rules).
// Two users who must not see each other; "newest wins" in the rules; the TV's sign-in through the phone;
// a full sync between two devices of one user. Needs Java 17 (the emulator); started by scripts in package.json.
import { devices, use } from './fb.setup';
import { isDeepStrictEqual } from 'node:util';
import { getPosition, read, saveSettings, setPosition, setRemote, settings, toggleFavorite, favorites, setKeyWatched, isKeyWatched } from '../src/store';
import { fbSignUp, fbSignIn, fbPull, fbPush, fbUseRefresh, docId, tvPairing, fbMessage, fbUser } from '../src/fb';
import { installSync, signedIn, signOut, syncNow, otherAccount, backupAt, restoreBackup, lastSync } from '../src/sync';
import { HttpError } from '../src/api/http';
import { refreshLang } from '../src/i18n';

const AUTH = '127.0.0.1:9099', STORE = '127.0.0.1:8080', PROJECT = 'demo-lumo';
let bad = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = isDeepStrictEqual(got, want);
  if (!ok) { bad++; console.log('✗', name, '\n   got ', JSON.stringify(got), '\n   want', JSON.stringify(want)); }
  else console.log('✓', name);
};
// lang: the messages below are checked in Ukrainian (Node's own language is English)
function cfg() {
  setRemote({ fbApiKey: 'demo-key', fbProject: PROJECT, fbEmulator: `${AUTH},${STORE}` }, false);
  saveSettings({ lang: 'uk-UA' });
  refreshLang();
}
const m = (id: number) => ({ id, type: 'movie' as const, title: 'm' + id, year: '2000' });
const raw = async (url: string, init: RequestInit = {}) => {
  const r = await fetch(url, init);
  return { status: r.status, j: await r.json().catch(() => null) };
};
const docsUrl = `http://${STORE}/v1/projects/${PROJECT}/databases/(default)/documents`;

// fresh emulator data
await fetch(`http://${STORE}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
await fetch(`http://${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

/* ---------- accounts and rules ---------- */
use('a'); cfg();
const ivan = await fbSignUp('ivan@example.com', 'secret1');
eq('sign up', typeof ivan.uid, 'string');
try { await fbSignUp('ivan@example.com', 'secret1'); eq('same e-mail twice refused', 'no error', 'error'); }
catch (e) { eq('same e-mail twice → message', fbMessage(e), 'Акаунт з цією поштою вже є — увійди'); }
try { await fbSignIn('ivan@example.com', 'wrong!!'); eq('wrong password refused', 'no error', 'error'); }
catch (e) { eq('wrong password → message', fbMessage(e), 'Неправильна пошта або пароль'); }

await fbPush([{ c: 'fav', id: 'movie:1', v: { x: m(1), o: 1 }, t: 100 }]);
localStorage.setItem('sync-clock', '7200000');
eq('nothing newer', (await fbPull('2100-01-01T00:00:00Z')).length, 0);
eq('even an empty answer tells the time', read('sync-clock', -1), 0);
eq('own items readable', (await fbPull('')).map((x) => x.id), ['movie:1']);
await fbPush([{ c: 'fav', id: 'movie:1', del: true, t: 50 }]); // older: refused, dropped quietly
eq('older change refused by the rules', (await fbPull('')).map((x) => !!x.del), [false]);
await fbPush([{ c: 'fav', id: 'movie:1', v: { x: m(9), o: 1 }, t: 100 }]); // tie
eq('tie keeps the one there', (await fbPull('')).map((x: any) => x.v.x.id), [1]);
await fbPush([{ c: 'fav', id: 'movie:1', del: true, t: 200 }]);
eq('newer change wins', (await fbPull('')).map((x) => !!x.del), [true]);

const olga = await fbSignUp('olga@example.com', 'secret2');
const peek = await raw(`${docsUrl}/users/${ivan.uid}/items/${docId('fav', 'movie:1')}`, { headers: { authorization: 'Bearer ' + olga.id } });
eq('another user can’t read', peek.status, 403);
const poke = await raw(`${docsUrl}/users/${ivan.uid}/items/x?`, {
  method: 'PATCH', headers: { authorization: 'Bearer ' + olga.id, 'content-type': 'application/json' },
  body: JSON.stringify({ fields: { c: { stringValue: 'fav' }, id: { stringValue: 'x' }, t: { integerValue: '1' } } }),
});
eq('another user can’t write', poke.status, 403);
const nobody = await raw(`${docsUrl}/users/${ivan.uid}/items/${docId('fav', 'movie:1')}`);
eq('no sign-in can’t read', nobody.status, 403);

/* ---------- the TV signs in through the phone ---------- */
use('b'); cfg();
const tv = tvPairing();
let stop = false;
const waiting = tv.wait(() => stop);
// the phone page: sign in, leave the refresh token under the TV's id
const pairId = new URLSearchParams(tv.url.split('#')[1]).get('p')!;
const phone = await raw(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=x`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'ivan@example.com', password: 'secret1', returnSecureToken: true }),
});
const exp = new Date(Date.now() + 10 * 60000).toISOString();
const put = await raw(`${docsUrl}/pairs?documentId=${pairId}`, {
  method: 'POST', headers: { authorization: 'Bearer ' + phone.j.idToken, 'content-type': 'application/json' },
  body: JSON.stringify({ fields: { uid: { stringValue: phone.j.localId }, token: { stringValue: phone.j.refreshToken }, exp: { timestampValue: exp } } }),
});
eq('phone page leaves the token', put.status, 200);
const tvAuth = await Promise.race([waiting, new Promise<null>((r) => setTimeout(() => r(null), 15000))]);
stop = true;
eq('TV signed in as ivan', tvAuth?.uid === ivan.uid && tvAuth?.email, 'ivan@example.com');
eq('pair removed after use', (await raw(`${docsUrl}/pairs/${pairId}`)).status, 403);
const longExp = await raw(`${docsUrl}/pairs?documentId=${'z'.repeat(32)}`, {
  method: 'POST', headers: { authorization: 'Bearer ' + phone.j.idToken, 'content-type': 'application/json' },
  body: JSON.stringify({ fields: { uid: { stringValue: phone.j.localId }, token: { stringValue: 't' }, exp: { timestampValue: new Date(Date.now() + 3600e3).toISOString() } } }),
});
eq('a pair that lives an hour is refused', longExp.status, 403);
const list = await raw(`${docsUrl}/pairs`);
eq('pairs can’t be listed', list.status, 403);

/* ---------- full sync, two devices of one user (a fresh one: ivan's items above are in the way) ---------- */
installSync();
await syncNow(); // finish startup before changing the simulated device
use('a'); localStorage.clear(); cfg();
await fbSignUp('pavlo@example.com', 'secret3');
localStorage.setItem('favorites', JSON.stringify([m(1)]));
localStorage.setItem('watched', JSON.stringify({ 'ep:tv:5:S01E01': 1 }));
await signedIn(await fbSignIn('pavlo@example.com', 'secret3'), false);
use('b'); localStorage.clear(); cfg();
localStorage.setItem('favorites', JSON.stringify([m(2)]));
await signedIn(await fbSignIn('pavlo@example.com', 'secret3'), false);
eq('device b got a’s data merged', favorites().map((c) => c.id).sort(), [1, 2]);
eq('device b got a’s tick', isKeyWatched('tv:5:S01E01'), true);
use('a'); await syncNow();
eq('device a got b’s', favorites().map((c) => c.id).sort(), [1, 2]);
toggleFavorite(m(1) as any); // remove on a
setKeyWatched('tv:5:S01E01', false);
setPosition('movie:2', { p: 600, d: 3600, t: Date.now() });
await syncNow();
use('b'); await syncNow();
eq('removal reached b', favorites().map((c) => c.id), [2]);
eq('unticked on b', isKeyWatched('tv:5:S01E01'), false);
eq('playback position reached b', getPosition('movie:2')?.p, 600);
eq('olga is another account for this device', otherAccount(olga), true);
eq('signed in user kept', fbUser()?.email, 'pavlo@example.com');

/* ---------- two accounts in a row on one device (what wiped the user's Mac, 2026-12-10) ---------- */
use('a'); localStorage.clear(); cfg();
const first = await fbSignUp('first@example.com', 'secret4');
await signedIn(first, false); // empty device: nothing to ask
localStorage.setItem('favorites', JSON.stringify([m(7)]));
const second = await fbSignUp('second@example.com', 'secret5');
eq('second account with data here → asked', otherAccount(second), true);
await signedIn(second, true); // the user chose «прибрати»
eq('removed from the device', favorites().length, 0);
eq('a copy kept', backupAt() > 0, true);
await restoreBackup();
eq('given back', favorites().map((c) => c.id), [7]);
eq('copy gone after giving back', backupAt(), 0);
use('b'); localStorage.clear(); cfg();
await signedIn(await fbSignIn('second@example.com', 'secret5'), false);
eq('given back data reached the account', favorites().map((c) => c.id), [7]);
use('a'); localStorage.clear(); cfg();
const third = await fbSignUp('third@example.com', 'secret6');
await signedIn(await fbSignIn('first@example.com', 'secret4'), false);
eq('no data here → never asked', otherAccount(third), false);

/* ---------- restore on an already synced device, including a pre-fix backup ---------- */
const ids = () => favorites().map((c) => c.id).sort((a, b) => a - b);
const queued = () => read<{ id: string }[]>('sync-pending', []).map((p) => p.id);
const rejected = async (f: () => Promise<unknown>) => f().then(() => false, () => true);
const net = globalThis.fetch;
let commits = 0, failCommit = 0, offline = false;
let duringCommit: (() => void) | undefined;
globalThis.fetch = async (url, opts) => {
  if (!String(url).startsWith('http://127.0.0.1:')) throw new Error('emulators only');
  if (offline) throw new Error('offline');
  if (String(url).endsWith(':commit')) {
    commits++;
    duringCommit?.();
    if (failCommit) return new Response('{}', { status: failCommit });
  }
  return net(url, opts);
};
signOut();
await signedIn(await fbSignUp('restore@example.com', 'secret7'), false);
toggleFavorite(m(10) as any);
toggleFavorite(m(11) as any);
saveSettings({ homeLimit: '12' });
await syncNow();
toggleFavorite(m(11) as any); // deletion must win over the copy
toggleFavorite(m(12) as any);
await syncNow();
signOut();
await signedIn(await fbSignUp('other@example.com', 'secret8'), true);
saveSettings({ lang: 'uk-UA', performanceMode: 'eco', playerPkg: 'test.player', homeLimit: '8', autoPick: '0' });
toggleFavorite(m(11) as any);
toggleFavorite(m(13) as any);
await syncNow();
signOut();
await signedIn(await fbSignIn('restore@example.com', 'secret7'), true);
eq('wipe keeps device settings', read('user-settings', {}), { lang: 'uk-UA', performanceMode: 'eco', playerPkg: 'test.player', homeLimit: '12' });
eq('account before restore', ids(), [10, 12]);
const copy = read<any>('sync-backup', null);
eq('only synced settings in the backup', JSON.parse(copy.data['user-settings']), { homeLimit: '8', autoPick: '0' });
copy.data['user-settings'] = JSON.stringify({ homeLimit: '8', autoPick: '0', performanceMode: 'auto', playerPkg: 'old.player', lang: 'en-US' });
localStorage.setItem('sync-backup', JSON.stringify(copy));
saveSettings({ playerPkg: 'new.player', performanceMode: 'quality' });
toggleFavorite(m(14) as any);
offline = true;
eq('offline restore reports failure', await rejected(restoreBackup), true);
eq('offline restore keeps copy', !!backupAt(), true);
eq('offline restore keeps current data', ids(), [10, 12, 14]);
offline = false;
failCommit = 403;
eq('unconfirmed restore reports failure', await rejected(restoreBackup), true);
eq('failed commit keeps copy', !!backupAt(), true);
failCommit = 0;
const setItem = devices.a.setItem;
devices.a.setItem = function (k, v) {
  if (k === 'favorites') throw new Error('full');
  setItem.call(this, k, v);
};
eq('storage full after server accepted the copy', await rejected(restoreBackup), true);
eq('storage failure keeps copy', !!backupAt(), true);
eq('storage failure keeps current data', ids(), [10, 12, 14]);
devices.a.setItem = setItem;
eq('restore can be retried', await restoreBackup(), true);
eq('restored old, recent and pending data, respecting deletions', ids(), [10, 12, 13, 14]);
eq('current settings win including on legacy backups', [settings().homeLimit, settings().autoPick, settings().lang, settings().playerPkg, settings().performanceMode],
  ['12', '0', 'uk-UA', 'new.player', 'quality']);
eq('only one restore', await restoreBackup(), false);
eq('removed after success', backupAt(), 0);
eq('server contains the union', (await fbPull('')).filter((p) => p.c === 'fav' && !p.del).map((p) => p.id).sort(),
  ['movie:10', 'movie:12', 'movie:13', 'movie:14']);
signOut();
await signedIn(await fbSignIn('restore@example.com', 'secret7'), false);
eq('rejoin clears entries confirmed during pull', queued(), []);
commits = 0;
await syncNow();
eq('no writes on an idle sync', commits, 0);
toggleFavorite(m(15) as any);
const at = lastSync();
failCommit = 400;
eq('invalid commit is not acknowledged', await rejected(syncNow), true);
eq('failed write stays queued', queued(), ['movie:15']);
eq('failed sync does not advance success time', lastSync(), at);
failCommit = 0;
duringCommit = () => {
  duringCommit = undefined;
  toggleFavorite(m(15) as any);
  toggleFavorite(m(16) as any);
};
await syncNow();
eq('edits made during the push stay queued', queued(), ['movie:15', 'movie:16']);
await syncNow();
eq('next sync sends the edits', queued(), []);
eq('newer removal arrived', (await fbPull('')).find((p) => p.id === 'movie:15')?.del, true);

// An earlier account's in-flight response must not be applied to a different account.
toggleFavorite(m(16) as any);
signOut();
await signedIn(await fbSignIn('restore@example.com', 'secret7'), false);
eq('unsent deletion survives sign-out and return to same account', ids().includes(16), false);
eq('unsent deletion reached server', (await fbPull('')).find((p) => p.id === 'movie:16')?.del, true);

// What is changed while signed out goes to the same account later; the older values there don't come back.
setPosition('ep:movie:12', { p: 300, d: 3000, t: 1 });
await syncNow();
signOut();
setPosition('ep:movie:12', { p: 2400, d: 3000, t: 2 });
toggleFavorite(m(14) as any);
await signedIn(await fbSignIn('restore@example.com', 'secret7'), false);
eq('changes made while signed out stay', [getPosition('ep:movie:12')?.p, ids().includes(14)], [2400, false]);
const account = await fbPull('');
eq('and reach the account', [(account.find((p) => p.id === 'ep:movie:12')?.v as any)?.p, account.find((p) => p.id === 'movie:14')?.del], [2400, true]);
await fbPush([{ c: 'fav', id: 'movie:17', v: { x: m(17), o: 17 }, t: Date.now() }]);
const normalFetch = globalThis.fetch;
let release!: () => void;
const pause = new Promise<void>((resolve) => { release = resolve; });
let received!: () => void;
const paused = new Promise<void>((resolve) => { received = resolve; });
globalThis.fetch = async (url, opts) => {
  const response = await normalFetch(url, opts);
  if (String(url).endsWith(':runQuery')) {
    received();
    await pause;
  }
  return response;
};
const oldSync = rejected(syncNow);
await paused;
globalThis.fetch = normalFetch;
signOut();
toggleFavorite(m(30) as any);
const nextUser = await fbSignIn('other@example.com', 'secret8');
await syncNow();
eq('no sync while deciding whether to merge accounts', lastSync(), 0);
toggleFavorite(m(31) as any);
await signedIn(nextUser, true);
release();
eq('stale response cancelled', await oldSync, true);
eq('only the new account is visible', ids(), [11, 13]);
eq('changes made for the old account do not get into it', (await fbPull('')).some((p) => ['movie:30', 'movie:31'].includes(p.id)), false);

signOut();
const incoming = await fbSignIn('restore@example.com', 'secret7');
devices.a.setItem = function (k, v) {
  if (k === 'sync-backup') throw new Error('full');
  setItem.call(this, k, v);
};
eq('backup failure aborts wipe', await rejected(() => signedIn(incoming, true)), true);
devices.a.setItem = setItem;
eq('existing data retained when backup failed', ids(), [11, 13]);
eq('aborted switch signs out', fbUser(), null);
eq('cancelled sign-in does not store a late response', await rejected(() => fbUseRefresh(incoming.refresh, () => true)), true);
eq('still signed out after cancellation', fbUser(), null);

await signedIn(await fbSignIn('other@example.com', 'secret8'), false);
eq('partial write reports failure', await rejected(() => fbPush([
  { c: 'query', id: 'movie:18', v: 'valid', t: 1 },
  { c: 'query', id: 'movie:19', v: 'x'.repeat(200001), t: 1 },
])), true);
eq('one oversize item does not block the rest', (await fbPull('')).find((p) => p.id === 'movie:18')?.v, 'valid');
devices.a.setItem = function (k, v) {
  if (k === 'sync-pending') throw new Error('full');
  setItem.call(this, k, v);
};
toggleFavorite(m(20) as any);
devices.a.setItem = setItem;
await syncNow();
eq('queue write failure retried from memory', (await fbPull('')).some((p) => p.id === 'movie:20'), true);
signOut();
const returning = await fbSignIn('other@example.com', 'secret8');
offline = true;
eq('initial sync failure reported after login', await rejected(() => signedIn(returning, false)), true);
eq('failed initial sync keeps local data', ids(), [11, 13, 20]);
offline = false;
await syncNow();
eq('initial sync succeeds on retry', queued(), []);
globalThis.fetch = net;

console.log(bad ? `✗ fb: ${bad} failed` : '✓ fb: all ok');
process.exit(bad ? 1 : 0);
