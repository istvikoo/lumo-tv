// Loopback fixtures terminate each connection locally, without forwarding traffic.
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { send, redirectAllowed } = require('../desktop/proxy.cjs');

for (const [allowed, from, to, image] of [
  [true, 'http://pr.example/api', 'https://pr.example/api'],
  [true, 'http://pr.example:9696/a', 'http://pr.example:9696/b'],
  [false, 'https://pr.example/api', 'http://pr.example/api'],
  [false, 'http://pr.example/api', 'https://other.example/api'],
  [false, 'http://pr.example/api', 'https://pr.example:8443/api'],
  [false, 'http://pr.example:9696/api', 'https://pr.example/api'],
  [true, 'https://img.example/a', 'https://cdn.example/a', true],
  [false, 'https://img.example/a', 'http://img.example/a', true],
]) assert.equal(redirectAllowed(new URL(from), new URL(to), image), allowed, from + ' -> ' + to);

async function fixture(type, probe) {
  const target = type === 'socks4' ? '127.0.0.1' : 'catalog.invalid';
  const url = 'http://' + target + ':8123/test';
  let verified = false;
  const server = net.createServer(socket => {
    socket.setTimeout(5000, () => socket.destroy());
    let phase = type, data = Buffer.alloc(0);
    socket.on('data', chunk => {
      data = Buffer.concat([data, chunk]);
      const reply = bytes => { socket.write(Buffer.from(bytes)); data = Buffer.alloc(0); };
      if (phase === 'socks5') {
        if (data.length < 2 || data.length < data[1] + 2) return;
        assert.equal(data[0], 5);
        assert(data.subarray(2).includes(2));
        phase = 'login';
        return reply([5, 2]);
      }
      if (phase === 'login') {
        if (data.length < 11) return;
        assert.equal(data.toString(), '\x01\x04demo\x04test');
        phase = 'connect';
        return reply([1, 0]);
      }
      if (phase === 'connect') {
        if (data.length < 7 + target.length) return;
        assert.deepEqual([...data.subarray(0, 5)], [5, 1, 0, 3, target.length]);
        assert.equal(data.subarray(5, -2).toString(), target);
        assert.equal(data.readUInt16BE(data.length - 2), 8123);
        phase = 'get';
        return reply([5, 0, 0, 1, 127, 0, 0, 1, 0, 80]);
      }
      if (phase === 'socks4') {
        if (data.length < 13) return;
        assert.deepEqual([...data.subarray(0, 8)], [4, 1, 31, 187, 127, 0, 0, 1]);
        assert.equal(data.subarray(8).toString(), 'demo\0');
        phase = 'get';
        return reply([0, 90, 0, 80, 127, 0, 0, 1]);
      }
      const req = data.toString();
      if (!req.includes('\r\n\r\n')) return;
      if (type === 'http' && !/proxy-authorization:/i.test(req)) {
        return socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="test"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      }
      if (type === 'http') assert.match(req, /proxy-authorization: Basic ZGVtbzp0ZXN0/i);
      assert(req.startsWith('GET ' + (type === 'http' ? url : '/test') + ' HTTP/1.1'));
      verified = true;
      socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK');
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await probe(type, server.address().port, url);
    assert(verified);
    console.log(type, 'OK');
  } finally { server.close(); }
}

async function test(probe) {
  for (const type of ['http', 'socks4', 'socks5']) await fixture(type, probe);
}
module.exports = test;
if (require.main === module) test(async (type, port, url) => {
  const proxy = { type, host: '127.0.0.1', port: String(port), user: 'demo' };
  const result = await send({ proxy, url, method: 'GET', headers: {}, timeout: 3000 }, 'test', AbortSignal.timeout(5000));
  assert.deepEqual(result, { status: 200, text: 'OK' });
});
