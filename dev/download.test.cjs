const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const download = require('../desktop/download.cjs');

app.whenReady().then(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumo-download-test-'));
  const file = path.join(tmp, 'update');
  const server = http.createServer((req, res) => {
    if (req.url === '/headers') return;
    if (req.url === '/error') return res.writeHead(503).end();
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', 4);
    res.write('a');
    if (req.url === '/stall') return;
    if (req.url === '/slow') {
      let i = 0;
      const timer = setInterval(() => {
        if (++i === 3) res.end('d');
        else res.write('b');
      }, 150);
      res.on('close', () => clearInterval(timer));
    } else res.end('bcd');
  });
  const guard = setTimeout(() => app.exit(1), 10000);
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port;
    const ignore = () => {};
    await assert.rejects(download(url + '/error', file, ignore), /HTTP 503/);
    await assert.rejects(download(url, tmp, ignore), /EISDIR|EPERM|EACCES/);
    for (const route of ['/headers', '/stall']) {
      await assert.rejects(download(url + route, file, ignore, 300), /час очікування/);
    }
    const progress = [];
    await download(url + '/slow', file, pct => progress.push(pct), 350);
    assert.equal(fs.readFileSync(file, 'utf8'), 'abbd');
    assert.equal(progress.at(-1), 100);
    assert.ok(progress.length > 1);
    console.log('Update download passed');
  } finally {
    clearTimeout(guard);
    server.close();
    server.closeAllConnections();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
