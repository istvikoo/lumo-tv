// node dev/mac-network.cjs <80-second MKV> [--fixed] — run after scripts/mac-player.sh.
const { createServer } = require('node:http');
const { openSync, readSync, fstatSync } = require('node:fs');
const { spawn } = require('node:child_process');
const fd = openSync(process.argv[2], 'r');
const size = fstatSync(fd).size;
const startup = process.argv.includes('--startup');
let start;
const server = createServer((req, res) => {
  let offset = Number(req.headers.range?.match(/^bytes=(\d+)-/)?.[1] || 0);
  if (req.headers.range) res.setHeader('Content-Range', `bytes ${offset}-${size - 1}/${size}`);
  res.writeHead(req.headers.range ? 206 : 200, { 'Content-Length': size - offset, 'Accept-Ranges': 'bytes' });
  start ??= performance.now();
  const timer = setInterval(() => {
    if (res.writableNeedDrain) return;
    const t = (performance.now() - start) / 1000;
    const rate = startup ? (t < 6 ? 0.7 : 3) : t < 5 ? 1.15 : t < 13 ? 10 : t < 57 ? 0.1 : 3;
    const chunk = Buffer.alloc(Math.min(size - offset, Math.ceil(size / 80 * rate / 50)));
    offset += readSync(fd, chunk, 0, chunk.length, offset);
    res.write(chunk);
    if (offset >= size) { clearInterval(timer); res.end(); }
  }, 20);
  res.on('close', () => clearInterval(timer));
});
server.listen(0, '127.0.0.1', () => {
  const child = spawn('node_modules/.bin/electron', ['dev/mac-buffer.cjs', ...process.argv.slice(3)], {
    stdio: ['pipe', 'inherit', 'inherit'], env: { ...process.env, LUMO_TEST_SECONDS: startup ? '12' : '61' }
  });
  child.stdin.end('http://127.0.0.1:' + server.address().port + '/video.mkv\n');
  child.on('exit', code => process.exit(code ?? 1));
});
