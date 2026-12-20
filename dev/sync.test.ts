// npm run test:sync — sync: diff / apply (src/syncdata.ts) and the server (sync-server/server.mjs) with two devices
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

/* ---------- pure ---------- */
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
  eq('settings applied without device keys', apply('user-settings', { playerPkg: 'vlc' }, [{ c: 'setting', id: 'playerPkg', v: 'mx', t: 1 }, { c: 'setting', id: 'pickCodec', v: 'avc', t: 1 }], {}), { playerPkg: 'vlc', pickCodec: 'avc' });

  // sets of numbers stay numbers
  eq('unfollowed', apply('unfollowed', [5], [{ c: 'unfollow', id: '7', v: 1, t: 1 }, { c: 'unfollow', id: '5', del: true, t: 1 }], {}), [7]);
  eq('squash keeps newest', squash([{ c: 'a', id: '1', v: 1, t: 5 }, { c: 'a', id: '1', del: true, t: 9 }, { c: 'a', id: '1', v: 2, t: 7 }]), [{ c: 'a', id: '1', del: true, t: 9 }]);
}

/* ---------- server ---------- */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-sync-'));
const PORT = 18000 + Math.floor(Math.random() * 1000);
const keyFile = path.join(dir, 'account.key');
fs.writeFileSync(keyFile, 'old-key\n');
const srv = spawn(process.execPath, ['sync-server/server.mjs'], { env: { ...process.env, PORT: String(PORT), DATA: dir, ACCOUNT_KEY_FILE: keyFile }, stdio: 'pipe' });
let out = '';
srv.stdout.on('data', (d) => (out += d));
const base = `http://127.0.0.1:${PORT}`;
const call = async (p: string, body?: unknown, token?: string, method = body ? 'POST' : 'GET') => {
  const r = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, j: await r.json() };
};
const cli = (args: string[]) =>
  new Promise<number>((res) => spawn(process.execPath, ['sync-server/server.mjs', ...args], { env: { ...process.env, PORT: String(PORT), DATA: dir } }).on('exit', (c) => res(c ?? 1)));

try {
  for (let i = 0; i < 50 && !out.includes('lumo-sync on'); i++) await new Promise((r) => setTimeout(r, 100));
  eq('no token → 401', (await call('/v1/sync', { since: 0 })).status, 401);

  // first device: approved from the server
  const a = (await call('/v1/pair/start', { name: 'Mac' })).j;
  eq('first flag', a.first, true);
  eq('waiting', (await call('/v1/pair/poll', { poll: a.poll })).j, { waiting: true });
  eq('admin approve via CLI', await cli(['approve', a.code]), 0);
  const ta = (await call('/v1/pair/poll', { poll: a.poll })).j.token;
  eq('token issued', typeof ta, 'string');
  eq('poll again → gone', (await call('/v1/pair/poll', { poll: a.poll })).status, 404);

  // second device: approved by the first
  const b = (await call('/v1/pair/start', { name: 'TV' })).j;
  eq('second not first', b.first, false);
  eq('approve by device', (await call('/v1/pair/approve', { code: b.code }, ta)).j, { ok: true, name: 'TV' });
  const tb = (await call('/v1/pair/poll', { poll: b.poll })).j.token;

  // sync: newest wins
  const s1 = (await call('/v1/sync', { since: 0, ops: [{ c: 'fav', id: 'movie:1', v: { x: m(1), o: 1 }, t: 100 }] }, ta)).j;
  eq('A sent', s1.items.length, 1);
  const s2 = (await call('/v1/sync', { since: 0, ops: [{ c: 'fav', id: 'movie:1', del: true, t: 50 }] }, tb)).j;
  eq('older delete loses', s2.items.map((i: Op) => !!i.del), [false]);
  const s3 = (await call('/v1/sync', { since: s2.seq, ops: [{ c: 'fav', id: 'movie:1', del: true, t: 200 }] }, tb)).j;
  eq('newer delete wins', s3.items.map((i: Op) => !!i.del), [true]);
  const t1 = (await call('/v1/sync', { since: 0, ops: [{ c: 'setting', id: 'pickCodec', v: 'hevc', t: 1 }] }, ta)).j;
  const t2 = (await call('/v1/sync', { since: 0, ops: [{ c: 'setting', id: 'pickCodec', v: 'any', t: 1 }] }, tb)).j;
  eq('first upload never overwrites (tie keeps)', t2.items.find((i: Op) => i.id === 'pickCodec')?.v, 'hevc');
  void t1;
  const s4 = (await call('/v1/sync', { since: s1.seq, ops: [] }, ta)).j;
  eq('A gets only what is new', s4.items.map((i: Op) => [i.id, !!i.del]), [['movie:1', true], ['pickCodec', false]]);

  // devices, removing one
  const devs = (await call('/v1/devices', undefined, ta)).j;
  eq('2 devices, me marked', devs.map((d: any) => [d.name, d.me]), [['Mac', true], ['TV', false]]);
  const tvId = devs.find((d: any) => d.name === 'TV').id;
  eq('remove TV', (await call('/v1/devices/' + tvId, undefined, ta, 'DELETE')).j, { ok: true });
  eq('TV token dead', (await call('/v1/sync', { since: 0 }, tb)).status, 401);
  eq('admin only local without proxy header', (await fetch(base + '/admin/devices', { method: 'POST', headers: { 'x-forwarded-for': '1.2.3.4' } })).status, 403);
  eq('bad code', (await call('/v1/pair/approve', { code: '12' }, ta)).status, 400);

  // account key (gist): join at once; a changed key throws such devices out, coded ones stay
  eq('wrong key', (await call('/v1/pair/key', { name: 'Phone', key: 'nope' })).status, 403);
  const k = (await call('/v1/pair/key', { name: 'Phone', key: 'old-key' })).j;
  eq('key → token', typeof k.token, 'string');
  eq('key device syncs', (await call('/v1/sync', { since: 0, ops: [] }, k.token)).status, 200);
  fs.writeFileSync(keyFile, 'new-key\n');
  eq('key changed → key device out', (await call('/v1/sync', { since: 0, ops: [] }, k.token)).status, 401);
  eq('coded device still in', (await call('/v1/sync', { since: 0, ops: [] }, ta)).status, 200);
  eq('old key refused', (await call('/v1/pair/key', { name: 'Phone', key: 'old-key' })).status, 403);
  eq('new key works', (await call('/v1/pair/key', { name: 'Phone', key: 'new-key' })).status, 200);
} finally {
  srv.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 300));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
  eq('saved on stop', Object.keys(saved.devices).length, 3);
  eq('no plain tokens on disk', fs.readFileSync(path.join(dir, 'db.json'), 'utf8').includes('"token"'), false);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(bad ? `✗ sync: ${bad} failed` : '✓ sync: all ok');
process.exit(bad ? 1 : 0);
