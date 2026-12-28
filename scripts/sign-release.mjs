import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import signatures from '../desktop/release-signature.cjs';

export function loadKey() {
  const file = join(homedir(), '.config', 'lumo', 'release-ed25519.pem');
  const key = createPrivateKey(readFileSync(file));
  if (!createPublicKey(key).equals(signatures.releaseKey)) throw new Error('Release key mismatch');
  return key;
}

export async function signFiles(files, tag, key) {
  const publicKey = createPublicKey(key);
  const outputs = [];
  for (const file of files) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    const digest = 'sha256:' + hash.digest('hex');
    const name = basename(file);
    const signature = sign(null, signatures.message(tag, name, digest), key);
    const output = file + '.sig';
    writeFileSync(output, signature, { flag: 'wx' });
    signatures.checkSignature(tag, name, digest, readFileSync(output), publicKey);
    outputs.push(output);
  }
  return outputs;
}
