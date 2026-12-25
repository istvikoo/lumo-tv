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
  const starts = new Map(); // sequential replay normally lands on exact chunk boundaries
  let held = 0, limit = 32 * MIB, total = 0, type;
  let switchingUntil = 0, parked, closed = false;
  let releaseRead, interruptedAt;

  function discard() {
    if (!parked) return;
    clearTimeout(parked.timer);
    parked.answer.destroy();
    parked = undefined;
  }

  function keep(at, data) {
    const chunk = { at, data };
    chunks.push(chunk);
    starts.set(at, chunk);
    held += data.length;
    while (held > limit) {
      const old = chunks.shift();
      held -= old.data.length;
      if (starts.get(old.at) === old) starts.delete(old.at);
    }
  }

  const server = http.createServer((req, res) => {
    const range = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    // Whatever is unusual here, the player asks the server itself.
    const direct = () => res.writeHead(302, { Location: link }).end();
    if (req.url !== path) return res.writeHead(404).end();
    if (!range) return direct();
    let at = +range[1], upstream, stream;
    // mpv retries an interrupted speculative read once before handling its
    // queued track seek. Only reject that exact retry, never the cached seek.
    const retry = at === interruptedAt && Date.now() < switchingUntil;
    interruptedAt = undefined;
    if (retry) return res.writeHead(416, { 'Content-Range': `bytes */${total}` }).end();
    res.on('close', () => {
      if (releaseRead === interrupt) releaseRead = undefined;
      if (!stream) return upstream?.destroy();
      stream.pause();
      stream.off('data', write);
      stream.off('close', finish);
      res.off('drain', resume);
      // mpv can close its old range to read another track from an earlier keyframe.
      // Keep one live response at the end of the cached bytes while it catches up.
      if (!closed && Date.now() < switchingUntil && at < total && !stream.destroyed) {
        discard();
        parked = { answer: stream, at, timer: setTimeout(discard, 5000) };
      } else stream.destroy();
    });
    res.on('error', () => {});
    const head = () => res.headersSent || res.writeHead(206, { 'Content-Range': `bytes ${at}-${total - 1}/${total}`,
      'Content-Length': total - at, 'Accept-Ranges': 'bytes', ...(type ? { 'Content-Type': type } : {}) });

    function next() {
      if (res.destroyed) return;
      if (total && at === total) return res.end();
      const known = starts.get(at) || chunks.find(c => c.at <= at && at < c.at + c.data.length);
      if (!known) {
        if (parked?.at === at && !parked.answer.destroyed) {
          const { answer, timer } = parked;
          clearTimeout(timer);
          parked = undefined;
          return forward(answer);
        }
        return download();
      }
      head();
      const data = known.data.subarray(at - known.at);
      at += data.length;
      if (res.write(data)) setImmediate(next);
      else res.once('drain', next);
    }
    let lastData = Date.now();
    function interrupt() {
      if (res.destroyed || res.writableNeedDrain || at >= total || Date.now() - lastData < 200) return;
      interruptedAt = at;
      res.destroy();
      return true;
    }
    function resume() { stream.resume(); }
    function write(data) {
      lastData = Date.now();
      keep(at, data);
      at += data.length;
      if (res.write(data)) return;
      stream.pause();
      res.once('drain', resume);
    }
    // A broken download must not look like the end of the file.
    function finish() { at === total ? res.end() : res.destroy(); }
    function forward(answer) {
      lastData = Date.now();
      releaseRead = interrupt;
      stream = answer;
      head();
      stream.on('data', write);
      stream.once('close', finish);
      resume();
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
        answer.on('error', () => {}); // close also fires on a broken connection
        if (res.destroyed) return answer.destroy();
        forward(answer);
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
    // Include the decoder's read-ahead, TCP/stream buffers and subtitle preroll.
    reserve(forwardBytes, bytesPerSecond) {
      const behind = Math.min(64 * MIB, Math.max(16 * MIB, bytesPerSecond * 12));
      limit = Math.min(256 * MIB, forwardBytes + behind);
    },
    switchTrack() { switchingUntil = Date.now() + 5000; },
    interruptRead() { return releaseRead?.(); },
    close() {
      closed = true;
      discard();
      server.close();
      server.closeAllConnections();
      chunks.length = 0;
      starts.clear();
    },
  };
};
