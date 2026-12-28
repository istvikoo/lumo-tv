const { createPublicKey, verify } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const hex = readFileSync(join(__dirname, 'release-key.hex'), 'utf8').trim();
if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('Invalid release key');
const releaseKey = createPublicKey({
  format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(hex, 'hex').toString('base64url') },
});

function message(tag, name, digest) {
  return Buffer.from('istvikoo/lumo-tv/v1\n' + tag + '\n' + name + '\n' + digest + '\n');
}

function checkSignature(tag, name, digest, signature, key = releaseKey) {
  if (signature.length !== 64 || !verify(null, message(tag, name, digest), key, signature))
    throw new Error('Підпис оновлення не збігається');
}

module.exports = { message, checkSignature, releaseKey };
