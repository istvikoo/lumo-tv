const assert = require('node:assert/strict');
const net = require('node:net');
const { createInterface } = require('node:readline');
const { test } = require('node:test');
const { socketPath, watchMpv } = require('../desktop/watch.cjs');

test('IINA keeps start until the delayed stream has a playback position', { timeout: 5000 }, async (t) => {
  const sock = socketPath();
  const resets = [];
  let poll = 0;
  const server = net.createServer((client) => {
    t.after(() => client.destroy());
    createInterface({ input: client }).on('line', (line) => {
      const { command, request_id } = JSON.parse(line);
      if (command[0] === 'set_property') {
        resets.push([poll, ...command.slice(1)]);
        return;
      }
      if (request_id === 1) poll++;
      const data = [null, 'video.mp4', poll === 1 ? null : 60, 120, false][request_id];
      client.write(JSON.stringify({ request_id, data, error: data === null ? 'property unavailable' : 'success' }) + '\n');
      if (poll === 3 && request_id === 4) client.end();
    });
  });
  await new Promise((resolve) => server.listen(sock, resolve));
  t.after(() => server.close());
  const progress = [];
  await watchMpv(sock, (p) => progress.push(p.position));
  assert.deepEqual(progress, [60000, 60000]);
  assert.deepEqual(resets, [[2, 'start', 'none'], [2, 'resume-playback', 'yes']]);
});
