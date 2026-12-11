// Prova dell'avvio del video delle telecamere Eufy recenti e del segnale di vita, con una telecamera simulata.
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { createDecipheriv } from 'node:crypto';
import { rawPayload, liveStartValue, level1Start } from '../lib/eufy-start.js';
import { EufySession } from '../lib/eufy-p2p.js';

test('avvio del video: forma dei pacchetti', () => {
  const value = liveStartValue({ model: 'T8170', channel: 0, accountId: 'acc', publicKey: 'abcd', timestamp: 1700000000000 });
  const j = JSON.parse(value);
  assert.equal(j.commandType, 1000);
  assert.equal(j.data.encryptkey, 'abcd');
  assert.equal(j.data.extValue, 1000);
  const l1 = level1Start(value, 0, Buffer.from('0123456789abcdef'));
  assert.equal(l1[7], 1);   // firma: livello 1
  assert.equal(l1[8], 11);  // flusso 11
  assert.equal(l1.readUInt16LE(0), l1.length - 10);
  assert.equal((l1.length - 10) % 16, 0);
  assert.equal(rawPayload(Buffer.from([1, 2]), 5, 1, [1, 0], 9).toString('hex'), '020000000100050109000102');
});

test('sessione P2P: avvio "standalone", segnale di vita e traccia senza segreti', async () => {
  const serial = 'T8170ABCDEFGHIJK';
  const s = new EufySession({ host: '127.0.0.1', serial, accountId: 'acc' });
  s.did = 'EUS-000123-XYZAB';
  s.didRaw = Buffer.alloc(20);
  const cam = dgram.createSocket('udp4');
  await new Promise((r) => cam.bind(0, '127.0.0.1', r));
  const got = [];
  cam.on('message', (m) => got.push(m));
  s.peer = { address: '127.0.0.1', port: cam.address().port };
  const connecting = s.connect(3000);
  await new Promise((r) => setTimeout(r, 80));
  cam.send(Buffer.from([0xf1, 0x42, 0, 0]), s.sock.address().port, '127.0.0.1');
  await connecting;

  s.startLivestream({ mode: 'standalone' });
  await new Promise((r) => setTimeout(r, 120));
  // datagramma: F1 D0 len | D1 00 seq | XZYH | comando (LE) | busta di 10 byte | JSON cifrato
  const cmd = got.find((m) => m.length > 30 && m.readUInt16LE(12) === 1700);
  assert.ok(cmd, 'comando 1700 inviato');
  const env = cmd.subarray(14);
  assert.equal(env[7], 1);
  assert.equal(env[8], 11);
  const d = createDecipheriv('aes-128-ecb', s.commandKey, null);
  d.setAutoPadding(false);
  const json = JSON.parse(Buffer.concat([d.update(env.subarray(10)), d.final()]).toString().replace(/\0+$/, ''));
  assert.equal(json.data.encryptkey, s.rsaModulus);
  assert.equal(json.data.accountId, 'acc');

  // Segnale di vita: comando 1139 con il canale, senza riempire la traccia.
  got.length = 0;
  s.heartbeat();
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(got.some((m) => m.length > 14 && m.readUInt16LE(12) === 1139), 'comando 1139 inviato');
  assert.match(s.summary(), /avvio video standalone/);
  assert.doesNotMatch(s.summary(), /tx 1139/);
  s.close();
  cam.close();
});
