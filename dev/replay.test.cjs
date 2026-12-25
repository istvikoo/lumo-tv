// node dev/replay.test.cjs — the bytes kept between the desktop player and TorrServer
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const replay = require('../desktop/replay.cjs');

(async () => {
  const film = randomBytes(6 << 20);
  const asked = [];
  let mode = 'ok', resume;
  const server = http.createServer((req, res) => {
    const at = Number(/=(\d+)/.exec(req.headers.range)[1]);
    asked.push([at, req.headers.authorization]);
    if (mode === 'missing') return res.writeHead(404).end();
    if (mode === 'dead') return req.socket.destroy();
    res.writeHead(206, { 'Content-Range': `bytes ${at}-${film.length - 1}/${film.length}` });
    if (mode === 'stream') {
      res.write(film.subarray(at, 128 * 1024));
      resume = () => res.end(film.subarray(128 * 1024));
      return;
    }
    if (mode === 'cut') return res.write(film.subarray(at, at + 1000), () => res.destroy());
    res.end(film.subarray(at));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const link = `http://user:p%40ss@127.0.0.1:${server.address().port}/stream/a%20b.mkv`;
  const local = await replay(link);
  const get = (at, url = local.url) => fetch(url, { headers: { Range: `bytes=${at}-` }, redirect: 'manual' });
  const body = async res => Buffer.from(await res.arrayBuffer());

  assert(local.url.endsWith('/a%20b.mkv'));
  assert.equal((await get(0, new URL('/guess/a%20b.mkv', local.url))).status, 404);
  assert((await body(await get(0))).equals(film));
  assert.deepEqual(asked, [[0, 'Basic ' + Buffer.from('user:p@ss').toString('base64')]]);
  // Again from the middle: nothing is asked from the server.
  const again = await get(1234567);
  assert.equal(again.headers.get('content-range'), `bytes 1234567-${film.length - 1}/${film.length}`);
  assert((await body(again)).equals(film.subarray(1234567)));
  assert.equal(asked.length, 1);

  // A track change closes the first range before the rest of the film arrives.
  // The new decoder starts earlier and then consumes the same live response.
  mode = 'stream';
  const live = await replay(link);
  const start = await get(0, live.url);
  const reader = start.body.getReader();
  await reader.read();
  live.switchTrack();
  await reader.cancel();
  const reread = await get(1024, live.url);
  resume();
  assert((await body(reread)).equals(film.subarray(1024)));
  assert.equal(asked.length, 2, 'no second upstream request after a track switch');
  live.close();

  // A break is an error, not a short film. What did arrive is kept, and the rest follows it.
  const second = await replay(link);
  mode = 'cut';
  await assert.rejects(get(5000, second.url).then(body));
  mode = 'ok';
  assert((await body(await get(5500, second.url))).equals(film.subarray(5500)));
  assert.equal(asked.at(-1)[0], 6000);
  second.close();

  const third = await replay(link);
  for (mode of ['missing', 'dead']) {
    const res = await get(0, third.url);
    assert.deepEqual([res.status, res.headers.get('location')], [302, link], mode);
  }
  third.close();
  local.close();
  await assert.rejects(get(0));
  server.close();
  console.log('OK: replay');
})().catch(error => { console.error(error); process.exit(1); });
