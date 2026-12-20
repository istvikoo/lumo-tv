// Players on Mac / Windows that say where the video was stopped (0.34.0).
//   mpv and IINA (its core is mpv): mpv's JSON socket, asked once a second.
//   VLC: its own web page on 127.0.0.1 with a random port and password, asked once a second.
// A watcher reports { position, duration } (ms) and at the end the same answer as an Android player:
//   { code: -1, position, duration, endBy? } | { code: 4 } nothing was played | null = it can't be asked.
// No Electron here, so it can be run alone: node dev/watch.mjs
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const EVERY = 1000;
/** The player doesn't let itself be asked: give up, as if it were one that never answers. */
const CONNECT = 30000;

const rand = () => crypto.randomBytes(8).toString('hex');
const socketPath = () =>
  process.platform === 'win32' ? '\\\\.\\pipe\\lumo-' + rand() : path.join(os.tmpdir(), 'lumo-' + rand() + '.sock');

/** Common end of both: one answer, the last place known. */
function session(progress, resolve) {
  const last = { position: 0, duration: 0 };
  let over = false;
  return {
    get over() {
      return over;
    },
    last,
    at(position, duration) {
      if (over || !(position >= 0) || !(duration > 0)) return;
      last.position = Math.round(position * 1000);
      last.duration = Math.round(duration * 1000);
      progress({ ...last });
    },
    end(completed) {
      if (over) return;
      over = true;
      resolve(last.duration ? { code: -1, ...last, ...(completed ? { endBy: 'playback_completion' } : {}) } : { code: 4 });
    },
    unknown() {
      if (over) return;
      over = true;
      resolve(null);
    },
  };
}

/** `gone()`: the player's process is known to have ended (then there is no need to wait for the socket). */
function watchMpv(sock, progress, gone = () => false) {
  return new Promise((resolve) => {
    const s = session(progress, (r) => {
      if (process.platform !== 'win32') fs.rm(sock, { force: true }, () => {}); // mpv leaves it behind
      resolve(r);
    });
    const began = Date.now();
    const connect = () => {
      const c = net.connect(sock);
      let open = false;
      let timer = null;
      let buf = '';
      let file = null; // what it plays for us
      let pos = -1;
      const ask = (name, id) => c.write(JSON.stringify({ command: ['get_property', name], request_id: id }) + '\n');
      const finish = (completed) => {
        clearInterval(timer);
        s.end(completed);
        c.destroy();
      };
      c.on('connect', () => {
        open = true;
        const poll = () => {
          ask('path', 1);
          ask('time-pos', 2);
          ask('duration', 3);
          ask('eof-reached', 4);
        };
        timer = setInterval(poll, EVERY);
        poll();
      });
      c.on('data', (d) => {
        buf += d;
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          let m;
          try {
            m = JSON.parse(line);
          } catch {
            continue;
          }
          if (s.over) return;
          if (m.event === 'end-file' && file && m.reason !== 'redirect') return finish(m.reason === 'eof');
          if (m.request_id === 1) {
            const now = m.error === 'success' ? m.data : null;
            if (file && now !== file) return finish(false); // closed, or something else was opened there
            if (!file && now) file = now;
          }
          if (m.request_id === 2) pos = m.error === 'success' && Number.isFinite(m.data) ? m.data : -1;
          if (m.request_id === 3 && m.error === 'success' && pos >= 0 && m.data > 0) {
            // IINA exposes path while the stream is still loading. Clearing start then cancels the seek.
            if (file && !s.last.duration) {
              for (const [k, v] of [['start', 'none'], ['resume-playback', 'yes']])
                c.write(JSON.stringify({ command: ['set_property', k, v], request_id: 9 }) + '\n');
            }
            s.at(pos, m.data);
          }
          if (m.request_id === 4 && m.data === true && s.last.duration) return finish(true); // it stays open on the last frame
        }
      });
      c.on('error', () => {});
      c.on('close', () => {
        clearInterval(timer);
        if (open) return s.end(false);
        if (gone()) return s.end(false);
        if (Date.now() - began > CONNECT) return s.unknown();
        setTimeout(connect, 300);
      });
    };
    connect();
  });
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

/** Arguments that make VLC answer, and how to ask it. */
async function vlcAccess() {
  const port = await freePort();
  const password = rand();
  return {
    port,
    password,
    args: ['--extraintf=http', '--http-host=127.0.0.1', '--http-port=' + port, '--http-password=' + password],
  };
}

function watchVlc({ port, password }, progress, gone = () => false) {
  const status = () =>
    new Promise((resolve) => {
      const req = http.get(
        { host: '127.0.0.1', port, path: '/requests/status.json', auth: ':' + password, timeout: 3000 },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (d) => (text += d));
          res.on('end', () => {
            try {
              resolve(res.statusCode === 200 ? JSON.parse(text) : null);
            } catch {
              resolve(null);
            }
          });
        },
      );
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve(null));
    });
  return new Promise((resolve) => {
    const s = session(progress, resolve);
    const began = Date.now();
    let answered = false;
    const poll = async () => {
      const x = await status();
      if (x) {
        answered = true;
        if (x.state !== 'stopped' && x.length > 0) s.at(x.time, x.length);
        // stopped by itself at the end, or its window was closed (VLC itself stays in the Dock)
        else if (x.state === 'stopped' && s.last.duration) return s.end(s.last.duration - s.last.position < 3000);
      }
      if (gone()) return s.end(s.last.duration > 0 && s.last.duration - s.last.position < 3000);
      if (!answered && Date.now() - began > CONNECT) return s.unknown();
      setTimeout(poll, EVERY);
    };
    poll();
  });
}

module.exports = { socketPath, watchMpv, vlcAccess, watchVlc };
