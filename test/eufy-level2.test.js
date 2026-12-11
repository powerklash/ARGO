// Prova del P2P di livello 2 con una busta costruita qui (lo stesso schema delle anteprime v8).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createECDH, createHmac, randomBytes } from 'node:crypto';
import {
  parseGateway, unwrapGatewayKey, describeGateway, encryptLevel2, decryptLevel2, rawPayload, liveStartValue, level1Start, level2Start,
} from '../lib/eufy-level2.js';

const hmac = (k, v) => createHmac('sha256', k).update(v).digest();

/** Busta come la manda la telecamera: chiave effimera compressa | IV | 48 byte cifrati (32 di chiave + riempimento) | MAC. */
function envelopeFor(eccKey, sessionKey, goodMac = true) {
  const acc = createECDH('prime256v1'); acc.setPrivateKey(eccKey);
  const eph = createECDH('prime256v1'); eph.generateKeys();
  const d = eciesDerive2(acc, eph);
  const iv = randomBytes(16);
  const c = createCipheriv('aes-128-cbc', d.subarray(0, 16), iv);
  const ct = Buffer.concat([c.update(sessionKey), c.final()]);
  const mac = goodMac ? hmac(d.subarray(16, 48), Buffer.concat([iv, ct])) : randomBytes(32);
  return Buffer.concat([eph.getPublicKey(null, 'compressed'), iv, ct, mac]);
}
// KDF dal lato della telecamera: segreto ECDH tra la sua chiave effimera e la chiave pubblica dell'account.
function eciesDerive2(acc, eph) {
  const shared = eph.computeSecret(acc.getPublicKey(null, 'compressed'));
  const label = Buffer.from('ECIES');
  let prev = label, out = Buffer.alloc(0);
  while (out.length < 48) { prev = hmac(shared, prev); out = Buffer.concat([out, hmac(shared, Buffer.concat([prev, label]))]); }
  return out;
}

test('gateway: dal blocco 1100 alla chiave di sessione', () => {
  const ecc = randomBytes(32), session = randomBytes(32);
  const env = envelopeFor(ecc, session);
  const plain = Buffer.concat([Buffer.from([221, 0, 0, 0]), env, Buffer.alloc(16)]);
  const g = parseGateway(plain);
  assert.equal(g.cipherId, 221);
  assert.equal(g.envelope.length, 129);
  const r = unwrapGatewayKey(plain, ecc.toString('hex'));
  assert.ok(r.verified);
  assert.equal(r.offset, 4);
  assert.deepEqual(r.key, session);
  assert.match(describeGateway(plain), /primo=0[23] .*sembra ECC/);
  assert.equal(parseGateway(Buffer.alloc(100)), null);
});

test('gateway: con il MAC non verificabile si apre lo stesso, con una chiave sbagliata no', () => {
  const ecc = randomBytes(32), session = randomBytes(32);
  const plain = Buffer.concat([Buffer.from([221, 0, 0, 0]), envelopeFor(ecc, session, false), Buffer.alloc(11)]);
  const r = unwrapGatewayKey(plain, ecc.toString('hex'));
  assert.equal(r.verified, false);
  assert.deepEqual(r.key, session);
  const wrong = unwrapGatewayKey(plain, randomBytes(32).toString('hex'));
  assert.notDeepEqual(wrong.key, session);
  assert.ok(unwrapGatewayKey(plain, 'zz').error);
  assert.ok(unwrapGatewayKey(undefined, ecc.toString('hex')).error);
});

test('gateway: la busta si trova anche se non comincia al byte 4, e un blocco RSA è riconosciuto come tale', () => {
  const ecc = randomBytes(32), session = randomBytes(32);
  const env = envelopeFor(ecc, session);
  const shifted = Buffer.concat([Buffer.from([46, 0, 0, 0, 0, 0, 0]), env, Buffer.alloc(8)]);
  const r = unwrapGatewayKey(shifted, ecc.toString('hex'));
  assert.equal(r.offset, 7);
  assert.deepEqual(r.key, session);
  const rsa = Buffer.concat([Buffer.from([46, 0, 0, 0]), randomBytes(128).fill(0x55, 0, 1), Buffer.alloc(1)]);
  assert.match(describeGateway(rsa), /sembra RSA/);
  assert.ok(unwrapGatewayKey(rsa, ecc.toString('hex')).error);
});

test('livello 2: cifra, decifra e rifiuta i dati alterati', () => {
  const key = randomBytes(32);
  const msg = Buffer.from('{"commandType":1000}');
  const enc = encryptLevel2(msg, key, 7);
  assert.equal(enc.subarray(28, 32).toString('hex'), '07030201');
  // le risposte con firma 8 hanno il cifrato a 32, come i comandi che mandiamo
  assert.deepEqual(decryptLevel2(enc, key, 8), msg);
  enc[40] ^= 1;
  assert.equal(decryptLevel2(enc, key, 8), undefined);
  assert.equal(decryptLevel2(Buffer.alloc(10), key), undefined);
});

test('avvio del video: forma dei pacchetti', () => {
  const value = liveStartValue({ model: 'T8170', channel: 0, accountId: 'acc', publicKey: 'abcd', timestamp: 1700000000000 });
  const j = JSON.parse(value);
  assert.equal(j.commandType, 1000);
  assert.equal(j.data.encryptkey, 'abcd');
  assert.equal(j.data.extValue, 1000);
  const l1 = level1Start(value, 0, Buffer.from('0123456789abcdef'));
  assert.equal(l1[7], 1);
  assert.equal(l1[8], 11);
  assert.equal(l1.readUInt16LE(0), l1.length - 10);
  assert.equal(l1.length % 16, 10);
  const l2 = level2Start(value, 0, randomBytes(32), 3);
  assert.equal(l2[7], 8);
  assert.equal(l2[8], 10);
  assert.equal(l2[4], 8);
  assert.equal(rawPayload(Buffer.from([1, 2]), 5, 1, [1, 0], 9).toString('hex'), '020000000100050109000102');
});

test('sessione P2P: il blocco 1100 della telecamera diventa la chiave di livello 2 e il video parte cifrato', async () => {
  const { default: dgram } = await import('node:dgram');
  const { once } = await import('node:events');
  const { EufySession } = await import('../lib/eufy-p2p.js');
  const serial = 'T8170ABCDEFGHIJK';
  const did = 'EUS-000123-XYZAB';
  const s = new EufySession({ host: '127.0.0.1', serial, accountId: 'acc' });
  s.did = did;
  s.didRaw = Buffer.alloc(20);
  const cam = dgram.createSocket('udp4');
  await new Promise((r) => cam.bind(0, '127.0.0.1', r));
  const got = [];
  cam.on('message', (m) => got.push(m));
  s.peer = { address: '127.0.0.1', port: cam.address().port };
  const eccKey = randomBytes(32), sessionKey = randomBytes(32);
  let asked = null;
  s.eccKey = async (id) => { asked = id; return eccKey.toString('hex'); };
  const connecting = s.connect(3000);
  await new Promise((r) => setTimeout(r, 80));
  const to = s.sock.address().port;
  cam.send(Buffer.from([0xf1, 0x42, 0, 0]), to, '127.0.0.1');
  await connecting;

  // Blocco 1100: id del cifrario 221, busta ECC, cifrato a livello 1 con la chiave seriale+DID.
  const plain = Buffer.concat([Buffer.from([221, 0, 0, 0]), envelopeFor(eccKey, sessionKey), Buffer.alloc(11)]);
  assert.equal(plain.length % 16, 0);
  const c = createCipheriv('aes-128-ecb', s.commandKey, null); c.setAutoPadding(false);
  const data = Buffer.concat([c.update(plain), c.final()]);
  const block = Buffer.alloc(16 + data.length);
  Buffer.from('XZYH').copy(block); block.writeUInt16LE(1100, 4); block.writeUInt32LE(data.length, 6);
  block[12] = 255; block[13] = 1; block[14] = 1; data.copy(block, 16);
  const packet = Buffer.concat([Buffer.from([0xf1, 0xd0, 0, 0, 0xd1, 2, 0, 0]), block]); // le risposte con dati arrivano sul canale di controllo (2)
  packet.writeUInt16BE(packet.length - 4, 2);
  const ready = once(s, 'level2');
  cam.send(packet, to, '127.0.0.1');
  await ready;
  assert.equal(asked, 221);
  assert.deepEqual(s.level2Key, sessionKey);

  // L'avvio a livello 2 parte come comando 1700 con firma 8 e flusso 10, e la telecamera lo può decifrare.
  s.startLivestream({ mode: 'level2' });
  await new Promise((r) => setTimeout(r, 120));
  const cmd = got.map((m) => m.subarray(4)).find((m) => m.length > 20 && m.readUInt16LE(8) === 1700);
  assert.ok(cmd, 'comando 1700 inviato');
  const body = cmd.subarray(10 + 10);
  assert.equal(cmd[10 + 7], 8);
  assert.equal(cmd[10 + 8], 10);
  const json = JSON.parse(decryptLevel2(body, sessionKey, 8).toString());
  assert.equal(json.commandType, 1000);
  assert.equal(json.data.encryptkey, s.rsaModulus);
  assert.ok(/livello 2: chiave pronta/.test(s.summary()));

  // Segnale di vita: comando 1139 con il canale, senza riempire la traccia.
  got.length = 0;
  s.heartbeat();
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(got.some((m) => m.length > 14 && m.readUInt16LE(8 + 4) === 1139), 'comando 1139 inviato');
  assert.ok(!/tx 1139/.test(s.summary()));
  s.close();
  cam.close();
});
