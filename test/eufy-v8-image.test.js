// Prova del formato "v8_eufysecurity:" con una busta costruita qui (lo stesso schema che usa Eufy).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createECDH, createHmac, randomBytes } from 'node:crypto';
import { isV8, parseV8, decodeV8 } from '../lib/eufy-v8-image.js';

const hmac = (k, v) => createHmac('sha256', k).update(v).digest();
function make(jpeg, accountKey = randomBytes(32), keyId = 221) {
  const acc = createECDH('prime256v1'); acc.setPrivateKey(accountKey);
  const eph = createECDH('prime256v1'); eph.generateKeys();
  const shared = eph.computeSecret(acc.getPublicKey(null, 'compressed'));
  const label = Buffer.from('ECIES');
  let prev = label, derived = Buffer.alloc(0);
  while (derived.length < 48) { prev = hmac(shared, prev); derived = Buffer.concat([derived, hmac(shared, Buffer.concat([prev, label]))]); }
  const mediaKey = randomBytes(32), iv = randomBytes(16);
  const c = createCipheriv('aes-128-cbc', derived.subarray(0, 16), iv);
  const ct = Buffer.concat([c.update(mediaKey), c.final()]);
  const envelope = Buffer.concat([eph.getPublicKey(null, 'compressed'), iv, ct, hmac(derived.subarray(16, 48), Buffer.concat([iv, ct]))]);
  const nonce = randomBytes(12);
  const g = createCipheriv('aes-256-gcm', mediaKey, nonce); g.setAAD(Buffer.from('eufy security'));
  const body = Buffer.concat([g.update(jpeg), g.final()]);
  const data = Buffer.concat([Buffer.from('v8_eufysecurity:T8170ABCDEFGH123:'), Buffer.from([keyId]), envelope.subarray(0, 129), nonce, g.getAuthTag(), body]);
  // la busta ha 129 byte: il primo byte dell'intestazione dopo l'id è già quello della chiave compressa
  return { data, accountKey };
}

test('v8: decifra l\'anteprima con la chiave ellittica dell\'account', () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), randomBytes(2000)]);
  const { data, accountKey } = make(jpeg);
  assert.ok(isV8(data));
  assert.equal(parseV8(data).keyId, 221);
  assert.deepEqual(decodeV8(data, accountKey.toString('hex')), jpeg);
});

test('v8: una chiave sbagliata non apre la busta e un testo qualunque non è v8', () => {
  const { data } = make(Buffer.concat([Buffer.from([0xff, 0xd8]), randomBytes(1000)]));
  assert.throws(() => decodeV8(data, randomBytes(32).toString('hex')), /non apre la busta/);
  assert.equal(parseV8(Buffer.from('ffd8ffe0'.repeat(100), 'hex')), null);
});
