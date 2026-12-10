// npm run test:fb — the Firebase sync against the local emulator (Auth + Firestore with firebase/firestore.rules).
// Two users who must not see each other; "newest wins" in the rules; the TV's sign-in through the phone;
// a full sync between two devices of one user. Needs Java 17 (the emulator); started by scripts in package.json.
import { use } from './fb.setup';
import { saveSettings, toggleFavorite, favorites, setKeyWatched, isKeyWatched } from '../src/store';
import { fbSignUp, fbSignIn, fbPull, fbPush, docId, tvPairing, fbMessage, fbUser } from '../src/fb';
import { installSync, signedIn, syncNow, otherAccount, backupAt, restoreBackup } from '../src/sync';
import { HttpError } from '../src/api/http';
import { refreshLang } from '../src/i18n';

const AUTH = '127.0.0.1:9099', STORE = '127.0.0.1:8080', PROJECT = 'demo-lumo';
let bad = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { bad++; console.log('✗', name, '\n   got ', JSON.stringify(got), '\n   want', JSON.stringify(want)); }
  else console.log('✓', name);
};
// lang: the messages below are checked in Ukrainian (Node's own language is English)
const cfg = () => (saveSettings({ fbApiKey: 'demo-key', fbProject: PROJECT, fbEmulator: `${AUTH},${STORE}`, lang: 'uk-UA' }), refreshLang());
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
await syncNow(); // the sync installSync started (device b, ivan) must end before the "device" changes: one module here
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
await syncNow();
use('b'); await syncNow();
eq('removal reached b', favorites().map((c) => c.id), [2]);
eq('unticked on b', isKeyWatched('tv:5:S01E01'), false);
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
await signedIn(first, false);
eq('no data here → never asked', otherAccount(third), false);

console.log(bad ? `✗ fb: ${bad} failed` : '✓ fb: all ok');
process.exit(bad ? 1 : 0);
