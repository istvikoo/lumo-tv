// Lumo sync server: one account, many devices. No dependencies (Node ≥ 20).
//   PORT=8787 DATA=/data node server.mjs
//   node server.mjs approve <code>      — let a waiting device in (the very first one, from the server)
//   node server.mjs devices             — list devices
//
// Storage: DATA/db.json (written via a temporary file + rename), a copy per day in DATA/backup/ (14 kept).
// Device tokens are stored as SHA-256 only. A device that joined by the account key remembers that key's hash:
// change the key (the file, then restart) and such devices are out until they join with the new one.
//
// API (JSON):
//   POST /v1/pair/key     {name, key}        → {token, id}        join at once with the account key (ACCOUNT_KEY_FILE)
//   POST /v1/pair/start   {name}             → {code, poll}       a new device asks to join (code: 6 digits, 10 min)
//   POST /v1/pair/poll    {poll}             → {token, id} | {waiting:true}
//   POST /v1/pair/approve {code}       auth  → {ok, name}         a joined device lets it in
//   GET  /v1/devices                   auth  → [{id, name, seen, me}]
//   DELETE /v1/devices/<id>            auth  → {ok}
//   POST /v1/sync {since, ops:[{c,id,v,del,t}]}  auth → {seq, items:[{c,id,v,del,t,s}]}
//     every item: newest `t` (client time of the change) wins; `s` = server sequence.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = +(process.env.PORT || 8787);
const DATA = process.env.DATA || './data';
const DB = path.join(DATA, 'db.json');
const MAX_BODY = 8 * 1024 * 1024;
const PAIR_TTL = 10 * 60 * 1000;
const KEY_FILE = process.env.ACCOUNT_KEY_FILE || '';
const accountKey = () => {
  try {
    return KEY_FILE ? fs.readFileSync(KEY_FILE, 'utf8').trim() : '';
  } catch {
    return '';
  }
};

fs.mkdirSync(path.join(DATA, 'backup'), { recursive: true });

/** @type {{seq:number, devices:Record<string,{name:string,hash:string,added:number,seen:number}>, items:Record<string,{c:string,id:string,v?:any,del?:boolean,t:number,s:number}>}} */
let db = { seq: 0, devices: {}, items: {} };
if (fs.existsSync(DB)) db = JSON.parse(fs.readFileSync(DB, 'utf8'));

let dirty = false;
function save() {
  dirty = false;
  const tmp = DB + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB);
}
const touch = () => {
  if (!dirty) {
    dirty = true;
    setTimeout(save, 500);
  }
};
function backup() {
  if (!fs.existsSync(DB)) return;
  const day = new Date().toISOString().slice(0, 10);
  const dir = path.join(DATA, 'backup');
  const file = path.join(dir, `db-${day}.json`);
  if (!fs.existsSync(file)) fs.copyFileSync(DB, file);
  const old = fs.readdirSync(dir).filter((f) => f.startsWith('db-')).sort().slice(0, -14);
  for (const f of old) fs.rmSync(path.join(dir, f));
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const sameSecret = (a, b) => {
  const x = Buffer.from(sha(String(a))), y = Buffer.from(sha(String(b)));
  return crypto.timingSafeEqual(x, y);
};
const rand = (n) => crypto.randomBytes(n).toString('base64url');

/** pending pairings: code → {name, poll, at, approved?: {id, token}} (memory only) */
const pairs = new Map();
const clean = () => {
  for (const [code, p] of pairs) if (Date.now() - p.at > PAIR_TTL) pairs.delete(code);
};

function approve(code) {
  clean();
  const p = pairs.get(String(code));
  if (!p || p.approved) return null;
  const id = rand(6);
  const token = rand(32);
  db.devices[id] = { name: p.name, hash: sha(token), added: Date.now(), seen: 0 };
  p.approved = { id, token };
  touch();
  return p.name;
}

/* ---------------- CLI ---------------- */

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'approve' || cmd === 'devices') {
  // talk to the running server, so its memory (pending codes) is used
  const r = await fetch(`http://127.0.0.1:${PORT}/admin/${cmd}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: arg }),
  });
  console.log(r.status, await r.text());
  process.exit(r.ok ? 0 : 1);
}

/* ---------------- HTTP ---------------- */

// the web build (dev, browser) calls from another origin; auth is a header, not a cookie, so * is safe
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
};

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS });
  res.end(JSON.stringify(body));
}

async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const ch of req) {
    size += ch.length;
    if (size > MAX_BODY) throw Object.assign(new Error('too big'), { status: 413 });
    chunks.push(ch);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('bad json'), { status: 400 });
  }
}

function device(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const h = sha(m[1]);
  for (const [id, d] of Object.entries(db.devices)) {
    if (d.hash !== h) continue;
    if (d.via && d.via !== sha(accountKey())) return null; // the account key was changed
    return { id, d };
  }
  return null;
}

// limits for unauthenticated calls, per address: starting a pairing 10 a minute; polling 120 (it needs
// the random poll token anyway, and a device asks every 2.5 s)
const hits = new Map();
function limited(req, bucket, max) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const k = bucket + ' ' + ip;
  const now = Date.now();
  const list = (hits.get(k) || []).filter((t) => now - t < 60000);
  if (list.length >= max) {
    hits.set(k, list);
    return true; // refused calls don't count, so a device that slows down gets through
  }
  list.push(now);
  hits.set(k, list);
  return false;
}

const CODE_RE = /^\d{6}$/;
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      return res.end();
    }
    if (p === '/health') return send(res, 200, { ok: true, devices: Object.keys(db.devices).length });

    // admin: only from the server itself (CLI above), never through the proxy
    if (p.startsWith('/admin/')) {
      if (!LOCAL.has(req.socket.remoteAddress) || req.headers['x-forwarded-for']) return send(res, 403, { error: 'forbidden' });
      const b = await body(req);
      if (p === '/admin/approve') {
        const name = approve(b.code);
        return name ? send(res, 200, { ok: true, name }) : send(res, 404, { error: 'no such code' });
      }
      if (p === '/admin/devices') return send(res, 200, Object.entries(db.devices).map(([id, d]) => ({ id, name: d.name, seen: d.seen })));
      return send(res, 404, { error: 'not found' });
    }

    if (req.method === 'POST' && p === '/v1/pair/key') {
      if (limited(req, 'key', 10)) return send(res, 429, { error: 'too many' });
      const b = await body(req);
      const key = accountKey();
      if (!key || !b.key || !sameSecret(b.key, key)) return send(res, 403, { error: 'wrong key' });
      const id = rand(6);
      const token = rand(32);
      db.devices[id] = { name: String(b.name || 'Пристрій').slice(0, 60), hash: sha(token), added: Date.now(), seen: 0, via: sha(key) };
      touch();
      return send(res, 200, { id, token });
    }

    if (req.method === 'POST' && p === '/v1/pair/start') {
      if (limited(req, 'start', 10)) return send(res, 429, { error: 'too many' });
      clean();
      if (pairs.size > 20) return send(res, 429, { error: 'too many' });
      const b = await body(req);
      let code;
      do code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      while (pairs.has(code));
      const poll = rand(24);
      pairs.set(code, { name: String(b.name || 'Пристрій').slice(0, 60), poll, at: Date.now() });
      if (!Object.keys(db.devices).length) console.log(`first device waiting: node server.mjs approve ${code}`);
      return send(res, 200, { code, poll, first: !Object.keys(db.devices).length });
    }

    if (req.method === 'POST' && p === '/v1/pair/poll') {
      if (limited(req, 'poll', 120)) return send(res, 429, { error: 'too many' });
      clean();
      const b = await body(req);
      for (const [code, pr] of pairs) {
        if (pr.poll !== b.poll) continue;
        if (!pr.approved) return send(res, 200, { waiting: true });
        pairs.delete(code);
        return send(res, 200, pr.approved);
      }
      return send(res, 404, { error: 'expired' });
    }

    const me = device(req);
    if (!me) return send(res, 401, { error: 'unauthorized' });
    me.d.seen = Date.now();
    touch();

    if (req.method === 'POST' && p === '/v1/pair/approve') {
      const b = await body(req);
      if (!CODE_RE.test(String(b.code))) return send(res, 400, { error: 'bad code' });
      const name = approve(b.code);
      return name ? send(res, 200, { ok: true, name }) : send(res, 404, { error: 'no such code' });
    }

    if (req.method === 'GET' && p === '/v1/devices') {
      return send(res, 200, Object.entries(db.devices).map(([id, d]) => ({ id, name: d.name, seen: d.seen, added: d.added, me: id === me.id })));
    }

    const del = /^\/v1\/devices\/([\w-]+)$/.exec(p);
    if (req.method === 'DELETE' && del) {
      if (!db.devices[del[1]]) return send(res, 404, { error: 'not found' });
      delete db.devices[del[1]];
      touch();
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && p === '/v1/sync') {
      const b = await body(req);
      const since = Number(b.since) || 0;
      const ops = Array.isArray(b.ops) ? b.ops : [];
      for (const op of ops) {
        if (!op || typeof op.c !== 'string' || typeof op.id !== 'string' || !Number.isFinite(op.t)) continue;
        const k = op.c + '\u0000' + op.id;
        const cur = db.items[k];
        // a newer change already here; on a tie the one here stays (a device's first upload has t = 1 and must
        // never overwrite what the account already has — 2026-12-09 a test browser did)
        if (cur && cur.t >= op.t) continue;
        db.seq++;
        db.items[k] = op.del ? { c: op.c, id: op.id, del: true, t: op.t, s: db.seq } : { c: op.c, id: op.id, v: op.v, t: op.t, s: db.seq };
      }
      if (ops.length) touch();
      const items = Object.values(db.items).filter((it) => it.s > since);
      return send(res, 200, { seq: db.seq, items });
    }

    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, e.status || 500, { error: e.status ? e.message : 'server error' });
    if (!e.status) console.error(e);
  }
});

backup();
setInterval(backup, 6 * 3600 * 1000).unref();
const stop = () => {
  if (dirty) save();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.listen(PORT, () => console.log(`lumo-sync on :${PORT}, ${Object.keys(db.devices).length} devices, data in ${DATA}`));
