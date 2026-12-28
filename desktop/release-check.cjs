const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');

const { checkSignature } = require('./release-signature.cjs');
const repo = 'istvikoo/lumo-tv';

// Resolve the trusted digest in the main process, independently of renderer data.
async function releaseDigest(url, asset, current, fetchRelease, key) {
  const prefix = 'https://github.com/' + repo + '/releases/download/';
  if (typeof url !== 'string' || !url.startsWith(prefix)) throw new Error('Невідоме посилання на оновлення');
  const tag = url.slice(prefix.length).split('/')[0];
  if (!/^v?\d+\.\d+\.\d+$/.test(tag) || url !== prefix + tag + '/' + asset)
    throw new Error('Невідоме посилання на оновлення');
  const parts = current.split('.').map(Number);
  const delta = tag.replace(/^v/, '').split('.').map((n, i) => Number(n) - parts[i]);
  if (!(delta.find(n => n !== 0) > 0)) throw new Error('Застаріла версія');
  const res = await fetchRelease('https://api.github.com/repos/' + repo + '/releases/tags/' + tag,
    { signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!res.ok) throw new Error('GitHub HTTP ' + res.status);
  const release = await res.json();
  const entry = release.assets?.find(a => a.name === asset && a.browser_download_url === url && a.state === 'uploaded');
  if (release.tag_name !== tag || release.draft || release.prerelease || !/^sha256:[a-f0-9]{64}$/.test(entry?.digest))
    throw new Error('Не вдалося підтвердити джерело оновлення');
  const sig = await fetchRelease(url + '.sig', { signal: AbortSignal.timeout(15000) });
  if (!sig.ok || Number(sig.headers.get('content-length')) !== 64)
    throw new Error('Підпис оновлення не збігається');
  checkSignature(tag, asset, entry.digest, Buffer.from(await sig.arrayBuffer()), key);
  return entry.digest;
}

async function verifyFile(file, digest) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if ('sha256:' + hash.digest('hex') !== digest) throw new Error('Не збігається SHA-256 оновлення');
}

module.exports = { releaseDigest, verifyFile };
