// La chiave del filmato Eufy: formato vecchio (RSA PKCS#8) e busta ECIES con chiave ellittica.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// Le dipendenze di tools/eufy-login (node-rsa) si installano a parte: senza, la prova si salta.
const TOOL = path.resolve('tools/eufy-login');
const installed = fs.existsSync(path.join(TOOL, 'node_modules', 'node-rsa'));
const skip = installed ? false : 'tools/eufy-login non installato';
const NodeRSA = installed ? createRequire(path.join(TOOL, 'x.js'))('node-rsa') : null;
const mod = installed ? await import(pathToFileURL(path.join(TOOL, 'cipher-key.mjs')).href) : null;
const kdf = (secret) => { // stessa derivazione di eufyKDF
  const out = Buffer.alloc(64);
  let tmp = Buffer.from('ECIES');
  for (let s = 0; s < 2; s++) {
    tmp = crypto.createHmac('sha256', secret).update(tmp).digest();
    crypto.createHmac('sha256', secret).update(Buffer.concat([tmp, Buffer.from('ECIES')])).digest().copy(out, 32 * s);
  }
  return out.subarray(0, 48);
};
const rsa = installed ? new NodeRSA({ b: 1024 }) : null;
const der = installed ? rsa.exportKey('pkcs8-private-der') : null;
if (installed) rsa.setOptions({ encryptionScheme: 'pkcs1', environment: 'browser' });
const roundtrip = (k) => k.decrypt(rsa.encrypt(Buffer.from('chiave-aes-16byt'))).toString();

test('chiave RSA PKCS#8 in base64: lettura diretta', { skip }, () => {
  const r = mod.readClipKey({ private_key: der.toString('base64') });
  assert.ok(r.key);
  assert.equal(roundtrip(r.key), 'chiave-aes-16byt');
});

test('busta ECIES con chiave ellittica: si legge la RSA contenuta', { skip }, () => {
  const account = crypto.createECDH('prime256v1');
  account.generateKeys();
  for (const compressed of [true, false]) {
    const eph = crypto.createECDH('prime256v1');
    eph.generateKeys();
    const k = kdf(eph.computeSecret(account.getPublicKey()));
    const iv = crypto.randomBytes(16);
    const c = crypto.createCipheriv('aes-128-cbc', k.subarray(0, 16), iv);
    const ct = Buffer.concat([c.update(der), c.final()]);
    const tag = crypto.createHmac('sha256', k.subarray(16)).update(iv).update(ct).digest();
    // la busta è cifrata per la chiave dell'account: la chiave effimera deve poterla derivare chi ha quella privata
    const pub = eph.getPublicKey(null, compressed ? 'compressed' : 'uncompressed');
    const secretAccount = account.computeSecret(pub);
    assert.deepEqual(kdf(secretAccount), k); // coerenza dello schema (ECDH simmetrico)
    const blob = Buffer.concat([pub, iv, ct, tag]);
    const r = mod.readClipKey({ private_key: blob.toString('base64'), ecc_private_key: account.getPrivateKey('hex') });
    assert.ok(r.key, r.how);
    assert.equal(roundtrip(r.key), 'chiave-aes-16byt');
    assert.match(r.how, /ECIES/);
  }
});

test('contenuto illeggibile: nessuna chiave e un motivo, senza esporre dati', { skip }, () => {
  const r = mod.readClipKey({ private_key: crypto.randomBytes(300).toString('base64'), ecc_private_key: crypto.randomBytes(32).toString('hex') });
  assert.equal(r.key, null);
  assert.match(r.how, /non leggibile/);
});
