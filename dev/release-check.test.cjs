const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { releaseDigest, verifyFile } = require('../desktop/release-check.cjs');

(async () => {
  const digest = 'sha256:' + createHash('sha256').update(readFileSync(__filename)).digest('hex');
  for (const name of ['Lumo-mac.zip', 'Lumo-Setup.exe']) {
    const url = 'https://github.com/istvikoo/lumo-tv/releases/download/v0.45.0/' + name;
    const asset = { name, state: 'uploaded', digest, browser_download_url: url };
    const check = (changes = {}) => releaseDigest(url, name, '0.44.0', async address => {
      assert.equal(address, 'https://api.github.com/repos/istvikoo/lumo-tv/releases/tags/v0.45.0');
      return { ok: true, json: async () => ({ tag_name: 'v0.45.0', assets: [asset], ...changes }) };
    });
    await verifyFile(__filename, await check());
    await assert.rejects(check({ draft: true }), /джерело/);
    await assert.rejects(check({ assets: [{ ...asset, digest: null }] }), /джерело/);
    await assert.rejects(releaseDigest(url.replace('istvikoo', 'other'), name, '0.44.0'), /посилання/);
    await assert.rejects(releaseDigest(url, name, '0.45.0'), /Застаріла/);
    await assert.rejects(verifyFile(__filename, 'sha256:' + '0'.repeat(64)), /SHA-256/);
  }
  console.log('Release checks passed');
})();
