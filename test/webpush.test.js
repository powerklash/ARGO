// Web Push (lib/webpush.js): cifratura RFC 8291 (con il vettore di prova dell'RFC), firma VAPID, servizi ammessi, invio.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-test-'));
const wp = await import('../lib/webpush.js');
const b = (s) => Buffer.from(s, 'base64url');

/** Il lato del browser: decifra un messaggio aes128gcm con la propria chiave privata (RFC 8291, 3.4), indipendentemente da encrypt(). */
function decrypt(body, uaEcdh, authSecret) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const data = body.subarray(21 + idlen);
  const hmac = (key, msg) => crypto.createHmac('sha256', key).update(msg).digest();
  const prkKey = hmac(authSecret, uaEcdh.computeSecret(asPublic));
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, 'delimitatore dell\'ultimo blocco');
  return plain.subarray(0, plain.length - 1);
}

test('cifratura: coincide con l\'esempio dell\'RFC 8291 (appendice A)', () => {
  const out = wp.encrypt(
    Buffer.from('When I grow up, I want to be a watermelon'),
    b('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'),
    b('BTBZMqHH6r4Tts7J_aSIgg'),
    { ephemeral: { private: b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') }, salt: b('DGv6ra1nlYgDCS1FRnbzlw') },
  );
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('cifratura: il browser (con la sua chiave) legge il messaggio; un altro no', () => {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const msg = { title: 'Giardino', body: 'Persona rilevata — è già qui ✓' };
  const body = wp.encrypt(Buffer.from(JSON.stringify(msg)), ua.getPublicKey(), auth);
  assert.deepEqual(JSON.parse(decrypt(body, ua, auth)), msg);
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(body[20], 65);
  const other = crypto.createECDH('prime256v1');
  other.generateKeys();
  assert.throws(() => decrypt(body, other, auth));
  assert.throws(() => decrypt(body, ua, crypto.randomBytes(16)), 'senza il segreto di autenticazione giusto');
  assert.throws(() => wp.encrypt(Buffer.alloc(4100), ua.getPublicKey(), auth), /troppo lungo/);
});

test('VAPID: la firma si verifica con la chiave pubblica e i campi sono quelli attesi', () => {
  const auth = wp.vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', Date.UTC(2026, 11, 4, 12));
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(auth);
  assert.ok(m, auth);
  assert.equal(m[4], wp.publicKey());
  assert.equal(b(m[4]).length, 65);
  const [, head, body, sig] = m;
  assert.deepEqual(JSON.parse(b(head)), { typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(b(body));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.exp, Math.floor(Date.UTC(2026, 11, 4, 12) / 1000) + 12 * 3600);
  assert.match(claims.sub, /^https:\/\/github\.com\//); // nessun dato personale
  const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b(m[4]).subarray(1, 33).toString('base64url'), y: b(m[4]).subarray(33).toString('base64url') }, format: 'jwk' });
  assert.equal(crypto.verify('sha256', Buffer.from(`${head}.${body}`), { key: pub, dsaEncoding: 'ieee-p1363' }, b(sig)), true);
  assert.equal(b(sig).length, 64);
});

test('le chiavi del server si salvano cifrate e si ritrovano', () => {
  const file = path.join(process.env.DATA_DIR, 'push-vapid.json');
  assert.ok(fs.existsSync(file));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'solo il proprietario'); // Windows non ha i permessi unix
  assert.ok(!fs.readFileSync(file, 'utf8').includes(wp.publicKey()), 'il file non è in chiaro');
});

test('servizi di notifica ammessi: solo quelli dei browser, mai indirizzi interni', () => {
  const ok = [
    'https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QGx', 'https://wns2-par02p.notify.windows.com/w/?token=abc', 'https://fcm.googleapis.com:443/wp/xyz',
  ];
  for (const e of ok) assert.equal(wp.endpointAllowed(e), true, e);
  const bad = [
    'http://fcm.googleapis.com/fcm/send/abc', 'https://192.168.1.1/x', 'https://[::1]/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.example/x',
    'https://evilfcm.googleapis.com/x', 'https://user:pw@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'ftp://fcm.googleapis.com/x',
    'https://example.com/x', 'non un indirizzo', '', null, undefined, `https://fcm.googleapis.com/${'a'.repeat(1100)}`,
    'https://push.services.mozilla.com.attacker.net/x', 'https://notify.windows.com.evil.io/x',
  ];
  for (const e of bad) assert.equal(wp.endpointAllowed(e), false, String(e));
  process.env.PUSH_ALLOWED_HOSTS = 'ntfy.example.org, Other.Host';
  assert.equal(wp.endpointAllowed('https://ntfy.example.org/up'), true);
  assert.equal(wp.endpointAllowed('https://other.host/up'), true);
  assert.equal(wp.endpointAllowed('https://sub.ntfy.example.org/up'), false, 'solo il nome indicato');
  delete process.env.PUSH_ALLOWED_HOSTS;
});

test('chiavi di un\'iscrizione: lunghezza e punto sulla curva', () => {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const pub = ua.getPublicKey().toString('base64url');
  const auth = crypto.randomBytes(16).toString('base64url');
  assert.equal(wp.keysValid(pub, auth), true);
  assert.equal(wp.keysValid(pub, crypto.randomBytes(8).toString('base64url')), false);
  assert.equal(wp.keysValid(pub.slice(0, 40), auth), false);
  const offCurve = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url');
  assert.equal(wp.keysValid(offCurve, auth), false);
  assert.equal(wp.keysValid(undefined, undefined), false);
});

test('invio: intestazioni, corpo leggibile solo dal destinatario, esiti', async () => {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const authSecret = crypto.randomBytes(16);
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/xyz', p256dh: ua.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') };
  const calls = [];
  let status = 201;
  wp.setTransport(async (url, options, body) => { calls.push({ url, options, body }); if (status === 0) throw new Error('rete assente'); return { status, text: '' }; });

  const r = await wp.send(sub, { title: 'T', body: 'B' }, { ttl: 900, urgency: 'high', topic: 'cam_ab12/person!' });
  assert.deepEqual([r.ok, r.status, r.gone], [true, 201, false]);
  const c = calls[0];
  assert.equal(c.url, sub.endpoint);
  assert.equal(c.options.method, 'POST');
  assert.equal(c.options.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(c.options.headers.TTL, '900');
  assert.equal(c.options.headers.Urgency, 'high');
  assert.equal(c.options.headers.Topic, 'cam_ab12person', 'solo caratteri ammessi');
  assert.equal(c.options.headers['Content-Length'], c.body.length);
  assert.match(c.options.headers.Authorization, /^vapid t=.+, k=/);
  assert.deepEqual(JSON.parse(decrypt(c.body, ua, authSecret)), { title: 'T', body: 'B' });

  status = 410;
  assert.deepEqual(await wp.send(sub, { a: 1 }), { ok: false, status: 410, gone: true });
  status = 404;
  assert.equal((await wp.send(sub, { a: 1 })).gone, true);
  status = 403;
  assert.deepEqual(await wp.send(sub, { a: 1 }), { ok: false, status: 403, gone: false });
  status = 0;
  const err = await wp.send(sub, { a: 1 });
  assert.deepEqual([err.ok, err.gone, err.error], [false, false, 'rete assente']);

  const before = calls.length;
  const refused = await wp.send({ ...sub, endpoint: 'https://192.168.1.10/x' }, { a: 1 });
  assert.equal(refused.ok, false);
  assert.equal(calls.length, before, 'verso un indirizzo non ammesso non parte nulla');
});
