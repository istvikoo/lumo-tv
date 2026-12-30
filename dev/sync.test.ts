// npm run test:sync — sync: diff / apply (src/syncdata.ts)
import { diff, apply, squash, type Op, type Orders } from '../src/syncdata';

let bad = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) {
    bad++;
    console.log('✗', name, '\n   got ', JSON.stringify(got), '\n   want', JSON.stringify(want));
  }
};
const m = (id: number) => ({ id, type: 'movie', title: 'm' + id });

{
  // a device bookmarks 3, then 4; the other one gets them in the same order
  const oa: Orders = { fav: { 'movie:1': 20, 'movie:2': 10 } };
  const ops1 = diff('favorites', [m(1), m(2)], [m(3), m(1), m(2)], 1000, oa);
  eq('new at front → one op', ops1.map((o) => o.id), ['movie:3']);
  const ob: Orders = {};
  const initialB = apply('favorites', [m(1), m(2)], diff('favorites', [], [m(1), m(2)], 0, { fav: { ...oa.fav } }, true), ob);
  eq('initial keeps order', initialB.map((x: any) => x.id), [1, 2]);
  const b = apply('favorites', initialB, ops1, ob);
  eq('other device: 3 first', b.map((x: any) => x.id), [3, 1, 2]);

  // removing the first one must not move the others above older ones elsewhere
  const ops2 = diff('history', [m(1), m(2), m(3)], [m(2), m(3)], 2000, { hist: { 'movie:1': 30, 'movie:2': 20, 'movie:3': 10 } });
  eq('removal = one delete, the rest keep their order', ops2.map((o) => [o.id, !!o.del]), [['movie:1', true]]);

  // play something old again: it goes first on the other device too
  const oc: Orders = { prog: { 'movie:1': 30, 'movie:2': 20, 'movie:3': 10 } };
  const p = (id: number, label = '') => ({ card: m(id), label });
  const ops3 = diff('progress', [p(1), p(2), p(3)], [p(3, 'x'), p(1), p(2)], 3000, oc);
  eq('moved to front', ops3.map((o) => o.id), ['movie:3']);
  const od: Orders = { prog: { 'movie:1': 30, 'movie:2': 20, 'movie:3': 10 } };
  eq('applied', apply('progress', [p(1), p(2), p(3)], ops3, od).map((x: any) => x.card.id), [3, 1, 2]);

  // records: ticks; settings only the shared ones
  eq('ticks', diff('watched', { a: 1 }, { b: 2 }, 5, {}).map((o) => [o.id, o.del ?? false]), [['b', false], ['a', true]]);
  eq('settings: only shared keys', diff('user-settings', {}, { pickQuality: '4K', playerPkg: 'x', lang: 'en-US' }, 5, {}).map((o) => o.id), ['pickQuality']);
  const prefs = { homeLayout: 'popular,history|cinema', homeLimit: '10', watchedPercent: '90', performanceMode: 'eco' };
  const opsHome = diff('user-settings', {}, prefs, 20, {});
  eq('sync home layout but keep performance local', apply('user-settings', {}, opsHome, {}), { homeLayout: prefs.homeLayout, homeLimit: '10', watchedPercent: '90' });
  eq('settings applied without device keys', apply('user-settings', { playerPkg: 'vlc' }, [{ c: 'setting', id: 'playerPkg', v: 'mx', t: 1 }, { c: 'setting', id: 'pickCodec', v: 'avc', t: 1 }, { c: 'setting', id: 'pickLang', v: 'uk', t: 1 }], {}), { playerPkg: 'vlc', pickCodec: 'avc', pickLang: 'uk' });

  // sets of numbers stay numbers
  eq('unfollowed', apply('unfollowed', [5], [{ c: 'unfollow', id: '7', v: 1, t: 1 }, { c: 'unfollow', id: '5', del: true, t: 1 }], {}), [7]);
  eq('squash keeps newest', squash([{ c: 'a', id: '1', v: 1, t: 5 }, { c: 'a', id: '1', del: true, t: 9 }, { c: 'a', id: '1', v: 2, t: 7 }]), [{ c: 'a', id: '1', del: true, t: 9 }]);
}

console.log(bad ? `✗ sync: ${bad} failed` : '✓ sync: all ok');
process.exit(bad ? 1 : 0);
