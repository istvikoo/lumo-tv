const { net } = require('electron');
const { createWriteStream } = require('node:fs');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

// Limit idle time, so a slow connection can still finish a large update.
module.exports = async function download(url, file, progress, idleMs = 30000) {
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(), idleMs);
  try {
    const res = await net.fetch(url, { signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    timer.refresh();
    const total = Number(res.headers.get('content-length')) || 0;
    let done = 0;
    let last = -1;
    const meter = new Transform({
      transform(chunk, _, next) {
        timer.refresh();
        done += chunk.length;
        const pct = total ? Math.floor(done * 100 / total) : 0;
        try {
          if (pct !== last) progress(last = pct);
        } catch (error) {
          return next(error);
        }
        next(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body), meter, createWriteStream(file), { signal });
    if (!done || (total && done !== total)) throw new Error('файл обірвався');
  } catch (error) {
    if (signal.aborted) throw new Error('час очікування завантаження минув');
    controller.abort();
    throw error;
  } finally {
    clearTimeout(timer);
  }
};
