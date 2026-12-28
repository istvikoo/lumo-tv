const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync } = require('node:crypto');
const { mkdtempSync, copyFileSync, rmSync, readFileSync } = require('node:fs');
const { releaseDigest, verifyFile } = require('../desktop/release-check.cjs');

(async () => {
  const { signFiles } = await import('../scripts/sign-release.mjs');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const dir = mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'lumo-sign-'));
  const digest = 'sha256:' + createHash('sha256').update(readFileSync(__filename)).digest('hex');
  for (const name of ['Lumo-mac.zip', 'Lumo-Setup.exe']) {
    const url = 'https://github.com/istvikoo/lumo-tv/releases/download/v0.45.0/' + name;
    const asset = { name, state: 'uploaded', digest, browser_download_url: url };
    const file = require('node:path').join(dir, name);
    copyFileSync(__filename, file);
    const [sigFile] = await signFiles([file], 'v0.45.0', privateKey);
    const signature = readFileSync(sigFile);
    const check = (changes = {}, sig = signature, key = publicKey) => releaseDigest(url, name, '0.44.0', async address => {
      if (address === url + '.sig') return new Response(sig, { headers: { 'content-length': String(sig.length) } });
      assert.equal(address, 'https://api.github.com/repos/istvikoo/lumo-tv/releases/tags/v0.45.0');
      return { ok: true, json: async () => ({ tag_name: 'v0.45.0', assets: [asset], ...changes }) };
    }, key);
    await verifyFile(file, await check());
    await assert.rejects(check({}, Buffer.alloc(0)), /Підпис/);
    await assert.rejects(check({}, Buffer.alloc(64)), /Підпис/);
    await assert.rejects(check({}, signature, generateKeyPairSync('ed25519').publicKey), /Підпис/);
    await assert.rejects(check({ assets: [{ ...asset, digest: 'sha256:' + '0'.repeat(64) }] }), /Підпис/);
    await assert.rejects(check({ draft: true }), /джерело/);
    await assert.rejects(check({ assets: [{ ...asset, digest: null }] }), /джерело/);
    await assert.rejects(releaseDigest(url.replace('istvikoo', 'other'), name, '0.44.0'), /посилання/);
    await assert.rejects(releaseDigest(url, name, '0.45.0'), /Застаріла/);
    await assert.rejects(verifyFile(__filename, 'sha256:' + '0'.repeat(64)), /SHA-256/);
  }
  rmSync(dir, { recursive: true, force: true });
  console.log('Release checks passed');
})();
