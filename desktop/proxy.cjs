const http = require('node:http');
const https = require('node:https');
const { SocksProxyAgent } = require('socks-proxy-agent');
const { HttpProxyAgent } = require('http-proxy-agent');
const { HttpsProxyAgent } = require('https-proxy-agent');

function makeAgent(p, password, secure, timeout) {
  if (!/^[\w.-]+$/.test(p.host) || !/^\d+$/.test(p.port) || +p.port < 1 || +p.port > 65535) throw Error('Invalid proxy');
  const protocol = { socks5: 'socks5h', socks4: 'socks4', http: 'http' }[p.type];
  const addr = new URL(protocol + '://' + p.host + ':' + p.port);
  addr.username = encodeURIComponent(p.user);
  if (p.type !== 'socks4') addr.password = encodeURIComponent(password);
  if (p.type === 'http') return secure ? new HttpsProxyAgent(addr) : new HttpProxyAgent(addr);
  return new SocksProxyAgent(addr, { timeout });
}

/** API keys stay with their server. It may only move from http to https. */
function redirectAllowed(from, to, image) {
  if (from.protocol === 'https:' && to.protocol !== 'https:') return false;
  // An empty port is the default one of the protocol.
  const secured = from.protocol === 'http:' && to.protocol === 'https:' && !from.port && !to.port;
  return !!image || to.origin === from.origin || (secured && to.hostname === from.hostname);
}

function send(input, password, signal, hops = 0) {
  const { url, headers, body, method, image, proxy, timeout } = input;
  const target = new URL(url);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw Error('Invalid URL');
  const secure = target.protocol === 'https:';
  const agent = makeAgent(proxy, password, secure, timeout);
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request(target, {
      method, headers: { ...headers, 'Accept-Encoding': 'identity' }, agent, signal,
      // SOCKS4 accepts only IPv4. The agent calls lookup with its own options.
      lookup: proxy.type === 'socks4' ? (host, _, cb) => require('node:dns').lookup(host, 4, cb) : undefined,
    }, res => {
      const status = res.statusCode;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.destroy();
        try {
          const next = new URL(res.headers.location, target);
          if (hops >= 4 || !redirectAllowed(target, next, image))
            throw Error('Redirect rejected');
          resolve(send({ ...input, url: next.href }, password, signal, hops + 1));
        } catch (e) { reject(e); }
        return;
      }
      const chunks = [];
      let size = 0;
      res.on('error', reject);
      res.on('data', chunk => {
        if ((size += chunk.length) > 12 * 1024 * 1024) res.destroy(Error('Response too large'));
        else chunks.push(chunk);
      });
      res.on('end', () => {
        const data = Buffer.concat(chunks);
        const mime = (res.headers['content-type'] || '').split(';')[0];
        if (image && !/^image\/(jpeg|png|webp|gif|avif)$/i.test(mime)) return reject(Error('Not an image'));
        resolve({ status, text: image ? 'data:' + mime + ';base64,' + data.toString('base64') : data.toString() });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

function install({ ipcMain, safeStorage }) {
  const pending = new Map();
  ipcMain.handle('proxy:seal', async (_, { password, binding }) => {
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw Error('Storage unavailable');
    return { secret: (await safeStorage.encryptStringAsync(JSON.stringify({ password, binding }))).toString('base64') };
  });
  ipcMain.on('proxy:cancel', (event, { id }) => pending.get(event.sender.id + ':' + id)?.abort());
  ipcMain.handle('proxy:send', async (event, input) => {
    const p = input.proxy;
    const key = event.sender.id + ':' + input.id;
    const ctrl = new AbortController();
    pending.set(key, ctrl);
    const timer = setTimeout(() => ctrl.abort(), input.timeout);
    try {
      let password = '';
      if (p.secret) {
        const saved = JSON.parse((await safeStorage.decryptStringAsync(Buffer.from(p.secret, 'base64'))).result);
        if (saved.binding !== [p.type, p.host, p.port, p.user].join('\n')) throw Error('Proxy changed');
        password = saved.password;
      }
      return await send(input, password, ctrl.signal);
    } catch {
      return { status: 0, text: '' };
    } finally {
      clearTimeout(timer);
      pending.delete(key);
    }
  });
}

module.exports = { install, send, redirectAllowed };
