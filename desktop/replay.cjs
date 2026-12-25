// Keeps the downloaded bytes of the film between libmpv and TorrServer. libmpv demuxes the same place again
// after an audio switch, and its own stream buffer would slow down forward seeks.
const http = require('node:http');
const https = require('node:https');
const { randomUUID } = require('node:crypto');

const MIB = 1 << 20;

module.exports = async function replay(link) {
  const source = new URL(link);
  const path = `/${randomUUID()}/${source.pathname.split('/').pop()}`;
  const chunks = []; // {at, data}, the oldest first
  let held = 0, limit = 32 * MIB, total = 0, type;

  function keep(at, data) {
    chunks.push({ at, data });
    held += data.length;
    while (held > limit) held -= chunks.shift().data.length;
  }

  const server = http.createServer((req, res) => {
    const range = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    // Whatever is unusual here, the player asks the server itself.
    const direct = () => res.writeHead(302, { Location: link }).end();
    if (req.url !== path) return res.writeHead(404).end();
    if (!range) return direct();
    let at = +range[1], upstream;
    res.on('close', () => upstream?.destroy());
    res.on('error', () => {});
    const head = () => res.headersSent || res.writeHead(206, { 'Content-Range': `bytes ${at}-${total - 1}/${total}`,
      'Content-Length': total - at, 'Accept-Ranges': 'bytes', ...(type ? { 'Content-Type': type } : {}) });

    function next() {
      if (res.destroyed) return;
      if (total && at === total) return res.end();
      const known = chunks.find(c => c.at <= at && at < c.at + c.data.length);
      if (!known) return download();
      head();
      const data = known.data.subarray(at - known.at);
      at += data.length;
      if (res.write(data)) setImmediate(next);
      else res.once('drain', next);
    }
    function download() {
      const { 'user-agent': agent = 'Lumo' } = req.headers;
      upstream = (source.protocol === 'https:' ? https : http).get(source, { agent: false,
        headers: { Range: `bytes=${at}-`, 'User-Agent': agent } }, answer => {
        const place = /^bytes (\d+)-\d+\/(\d+)$/.exec(answer.headers['content-range'] || '');
        if (answer.statusCode !== 206 || !place || +place[1] !== at) {
          upstream.destroy();
          return res.headersSent ? res.destroy() : direct();
        }
        total = +place[2];
        type = answer.headers['content-type'];
        head();
        answer.on('data', data => {
          keep(at, data);
          at += data.length;
          if (res.write(data)) return;
          answer.pause();
          res.once('drain', () => answer.resume());
        });
        answer.on('error', () => res.destroy());
        // A broken download must not look like the end of the file.
        answer.on('close', () => at === total ? res.end() : res.destroy());
      });
      upstream.on('error', () => {
        if (res.destroyed) return;
        if (res.headersSent) res.destroy();
        else direct();
      });
    }
    next();
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}${path}`,
    /** Enough for the longest forward cache (60 s, 192 MiB in Player.m) and a little behind it. */
    fit(duration) { if (total && duration > 0) limit = Math.min(208 * MIB, Math.max(32 * MIB, total / duration * 66000)); },
    close() {
      server.close();
      server.closeAllConnections();
      chunks.length = 0;
    },
  };
};
