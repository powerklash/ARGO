// Permessi di tutte le rotte (anonimo, utente che vede, utente che controlla, amministratore), revoca delle connessioni
// aperte, limiti ai tentativi di accesso e cache dei file statici. Avvia il server vero su una cartella dati temporanea,
// con un finto go2rtc (porta propria) al posto di quello vero.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 10400 + Math.floor(Math.random() * 400) * 2; // pari: la porta successiva è quella interna del server
const B = `http://127.0.0.1:${PORT}`;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(800, 1)]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let srv;
let fake;
const S = {}; // sessioni: admin, l1, l2
let A; // telecamera con accesso per gli utenti
let Bcam; // telecamera senza accesso per gli utenti
const ids = {};

async function call(method, url, who, body, extra = {}) {
  const headers = { Origin: B, ...(who && S[who] ? { Cookie: S[who] } : {}), ...extra };
  let payload;
  if (Buffer.isBuffer(body)) { payload = body; headers['Content-Type'] = 'image/jpeg'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
  const r = await fetch(B + url, { method, headers, body: payload, redirect: 'manual' });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non JSON */ }
  return { status: r.status, error: json?.error, json, headers: r.headers };
}

async function login(username, password, extra = {}) {
  const r = await fetch(`${B}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B, ...extra }, body: JSON.stringify({ username, password }) });
  const c = r.headers.get('set-cookie');
  return { status: r.status, cookie: c ? c.split(';')[0] : null };
}

before(async () => {
  // Finto go2rtc: risponde alle richieste HTTP e accetta i WebSocket tenendoli aperti.
  fake = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); res.end(JPEG); });
  fake.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));

  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-authz-'));
  srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: {
      ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Admin-pass-1234',
      GO2RTC_API_PORT: String(fake.address().port), GO2RTC_BIN: path.join(data, 'nessun-go2rtc'), TRUST_PROXY: '127.0.0.1',
    },
  });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* non ancora in ascolto */ }
    assert.ok(i < 150, 'il server non è partito');
    await sleep(200);
  }
  S.admin = (await login('admin', 'Admin-pass-1234')).cookie;
  const cam = (name) => call('POST', '/api/cameras', 'admin', { name, brand: 'onvif', params: { host: '127.0.0.9', port: 9, username: 'a', password: 'b' } });
  A = (await cam('A')).json.id;
  Bcam = (await cam('B')).json.id;
  for (const [name, level] of [['vede', 1], ['comanda', 2]]) {
    const u = (await call('POST', '/api/admin/users', 'admin', { username: name, role: 'user', password: `${name}-pass-98765`, mustChange: false })).json;
    ids[name] = u.id;
    await call('PUT', `/api/admin/users/${u.id}/cameras`, 'admin', { levels: { [A]: level } });
  }
  S.l1 = (await login('vede', 'vede-pass-98765')).cookie;
  S.l2 = (await login('comanda', 'comanda-pass-98765')).cookie;
  assert.ok(S.admin && S.l1 && S.l2, 'accessi di prova');
  assert.equal((await call('PUT', `/api/cameras/${A}/lastframe`, 'admin', JPEG)).status, 200);
});

after(() => { srv?.kill('SIGKILL'); fake?.close(); });

// ---------- matrice ----------
const ok = (r) => r.status !== 401 && r.status !== 403 && !(r.status === 404 && r.error === 'Telecamera non trovata');
const CHECK = {
  allow: ok,
  401: (r) => r.status === 401,
  403: (r) => r.status === 403,
  hidden: (r) => r.status === 404 && r.error === 'Telecamera non trovata',
  login: (r) => r.status === 302 && /\/login\.html/.test(r.headers.get('location') || ''),
};
const ADMIN = { anon: '401', l1: '403', l2: '403', admin: 'allow' };
const USER = { anon: '401', l1: 'allow', l2: 'allow', admin: 'allow' };
const CONTROL = { anon: '401', l1: '403', l2: 'allow', admin: 'allow' };
const HIDDEN = { anon: '401', l1: 'hidden', l2: 'hidden', admin: 'allow' };
const ADMIN_NO_RUN = { anon: '401', l1: '403', l2: '403', admin: 'skip' }; // per l'admin avrebbe effetti (scansione, cancellazione)

const routes = () => [
  ['GET', '/api/auth/me', USER],
  ['GET', '/api/admin/users', ADMIN],
  ['POST', '/api/admin/generate-password', ADMIN],
  ['GET', '/api/admin/usage', ADMIN],
  ['GET', '/api/admin/archive', ADMIN],
  ['GET', '/api/admin/system', ADMIN],
  ['GET', '/api/admin/backup', ADMIN],
  ['POST', '/api/admin/backup/run', ADMIN],
  ['PUT', '/api/admin/backup/config', ADMIN, { dest: '/etc' }],
  ['POST', '/api/admin/backup/restore', ADMIN, {}],
  ['GET', '/api/admin/network', ADMIN],
  ['PUT', '/api/admin/network', ADMIN, { mode: 'dhcp' }],
  ['POST', '/api/admin/network/confirm', ADMIN, {}],
  ['POST', '/api/admin/network/revert', ADMIN, {}],
  ['GET', '/api/admin/usb', ADMIN],
  ['POST', '/api/admin/usb/mount', ADMIN, { device: 'sdb1' }],
  ['POST', '/api/admin/usb/umount', ADMIN, { device: 'sdb1' }],
  ['GET', '/api/admin/cert-password', ADMIN],
  ['GET', '/api/admin/recovery', ADMIN],
  ['GET', '/api/admin/hazard-learn', ADMIN],
  ['GET', '/api/brands', ADMIN],
  ['GET', '/api/settings', USER],
  ['PUT', '/api/settings', ADMIN, {}],
  ['GET', '/api/battery', USER],
  ['GET', '/api/ha/states', USER],
  ['GET', '/api/ha/config', ADMIN],
  ['GET', '/api/eufy/discover?scan=0', ADMIN],
  ['GET', '/api/eufy/cloud', ADMIN],
  ['POST', '/api/reolink/channels', ADMIN, { host: 'host non valido' }],
  ['POST', '/api/discovery', ADMIN_NO_RUN, {}],
  ['GET', '/api/recognition/progress', ADMIN],
  ['GET', '/api/persons', ADMIN],
  ['GET', '/api/persons/pending', ADMIN],
  ['GET', '/api/attire/status', ADMIN],
  ['POST', '/api/attire/scan', ADMIN],
  ['GET', '/api/events', USER],
  ['GET', '/api/events?limit=-1', USER],
  ['GET', '/api/events/unseen', USER],
  ['GET', '/api/events/timeline', USER],
  ['GET', '/api/events/999999', USER],
  ['POST', '/api/events/test', ADMIN, { camId: A, kind: 'person' }],
  ['POST', '/api/events/delete-many', ADMIN, { ids: [999999] }],
  ['DELETE', '/api/events/999999', ADMIN],
  ['GET', '/api/cameras', USER],
  ['PUT', '/api/cameras/order', ADMIN, { ids: [] }],
  ['POST', '/api/cameras', ADMIN_NO_RUN, { name: 'X', brand: 'onvif', params: { host: '127.0.0.9' } }],
  // telecamera con accesso
  ['GET', `/api/cameras/${A}/lastframe`, USER],
  ['PUT', `/api/cameras/${A}/lastframe`, CONTROL, JPEG],
  ['POST', `/api/cameras/${A}/wake`, USER],
  ['GET', `/api/cameras/${A}/network`, ADMIN],
  ['POST', `/api/cameras/${A}/reboot`, ADMIN],
  ['PUT', `/api/cameras/${A}/ha`, ADMIN, { items: [] }],
  ['POST', `/api/cameras/${A}/ha/0/power`, CONTROL, { on: true }],
  ['POST', `/api/cameras/${A}/privacy`, CONTROL, { enable: false }],
  ['GET', `/api/cameras/${A}/eufy/settings`, CONTROL],
  ['GET', `/api/cameras/${A}/reolink/settings`, CONTROL],
  ['GET', `/api/cameras/${A}/reolink/channels`, ADMIN],
  ['PUT', `/api/cameras/${A}`, ADMIN, { name: 'A', params: { host: '127.0.0.9', port: 9 } }],
  ['DELETE', `/api/cameras/${A}`, ADMIN_NO_RUN],
  // telecamera senza accesso: per gli utenti non esiste
  ['GET', `/api/cameras/${Bcam}/lastframe`, HIDDEN],
  ['PUT', `/api/cameras/${Bcam}/lastframe`, HIDDEN, JPEG],
  ['POST', `/api/cameras/${Bcam}/wake`, HIDDEN],
  ['POST', `/api/cameras/${Bcam}/privacy`, HIDDEN, { enable: true }],
  ['GET', `/api/cameras/${Bcam}/reolink/settings`, HIDDEN],
  ['POST', `/api/cameras/${Bcam}/ha/0/power`, HIDDEN, { on: true }],
  // proxy verso go2rtc
  ['GET', `/go2rtc/api/frame.jpeg?src=${A}_sub`, USER],
  ['GET', `/go2rtc/api/frame.jpeg?src=${Bcam}_sub`, { anon: '401', l1: '403', l2: '403', admin: 'allow' }],
  ['GET', `/go2rtc/api/frame.jpeg?src=${A}_talk`, CONTROL],
  ['GET', `/go2rtc/api/frame.jpeg?src=${A}_main_h264`, USER],
  ['GET', `/go2rtc/api/frame.jpeg?src=${Bcam}_sub_h264`, { anon: '401', l1: '403', l2: '403', admin: 'allow' }],
  ['POST', `/go2rtc/api/webrtc?src=${A}_sub`, { anon: '401', l1: '403', l2: '403', admin: '403' }],
  ['GET', '/go2rtc/api/streams', { anon: '401', l1: '403', l2: '403', admin: '403' }],
  ['GET', '/go2rtc/api/frame.jpeg?src=rtsp://127.0.0.1/x', { anon: '401', l1: '403', l2: '403', admin: '403' }],
  // pagine
  ['GET', '/admin.html', { anon: 'login', l1: '403', l2: '403', admin: 'allow' }],
];

describe('permessi delle rotte', () => {
  it('ogni rotta risponde secondo il ruolo', async () => {
    const wrong = [];
    for (const [method, url, exp, body] of routes()) {
      for (const who of ['anon', 'l1', 'l2', 'admin']) {
        if (exp[who] === 'skip') continue;
        const r = await call(method, url, who === 'anon' ? null : who, body);
        if (!CHECK[exp[who]](r)) wrong.push(`${who} ${method} ${url} → ${r.status} ${r.error || ''} (atteso ${exp[who]})`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  it('la versione installata la vede solo l\'amministratore', async () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal((await call('GET', '/api/admin/system', 'admin')).json.version, version);
    assert.equal((await call('GET', '/api/admin/system', 'l2')).json.version, undefined);
  });

  it('la ricerca non accetta un limite negativo (= tutti gli eventi)', async () => {
    const r = await call('GET', '/api/events?limit=-1', 'l1');
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json.events));
  });
});

describe('Home Assistant: serrature e cancelli', () => {
  it('di norma solo l\'amministratore li comanda; si può cambiare per icona', async () => {
    const items = [{ entity: 'lock.porta', label: 'P', icon: '🔒' }, { entity: 'switch.luce', label: 'L', icon: '💡' }, { entity: 'cover.cancello', label: 'C', icon: '🚧' }];
    assert.equal((await call('PUT', `/api/cameras/${A}/ha`, 'admin', { items })).status, 200);
    const mine = (await call('GET', '/api/cameras', 'l2')).json.find((c) => c.id === A);
    assert.deepEqual(mine.ha.map((h) => h.control), [false, true, false]);
    assert.equal((await call('POST', `/api/cameras/${A}/ha/0/power`, 'l2', { on: true })).status, 403);
    assert.equal((await call('POST', `/api/cameras/${A}/ha/2/power`, 'l2', { on: true })).status, 403);
    assert.notEqual((await call('POST', `/api/cameras/${A}/ha/1/power`, 'l2', { on: true })).status, 403); // HA non configurato: 400
    assert.notEqual((await call('POST', `/api/cameras/${A}/ha/0/power`, 'admin', { on: true })).status, 403);
    await call('PUT', `/api/cameras/${A}/ha`, 'admin', { items: [{ ...items[0], adminOnly: false }] });
    const again = (await call('GET', '/api/cameras', 'l2')).json.find((c) => c.id === A);
    assert.equal(again.ha[0].control, true);
    assert.equal((await call('GET', '/api/cameras', 'admin')).json.find((c) => c.id === A).ha[0].adminOnly, false);
    await call('PUT', `/api/cameras/${A}/ha`, 'admin', { items: [] });
  });
});

describe('percorsi sconosciuti', () => {
  it('un sotto-percorso inesistente non ricade sulla telecamera intera (eliminazione, modifica)', async () => {
    assert.equal((await call('DELETE', `/api/cameras/${A}/qualcosa`, 'admin')).status, 404);
    assert.equal((await call('PUT', `/api/cameras/${A}/qualcosa`, 'admin', { name: 'Z' })).status, 404);
    assert.equal((await call('PUT', '/api/persons/1/faces/2', 'admin', { name: 'Z' })).status, 404);
    assert.equal((await call('GET', '/api/cameras', 'admin')).json.find((c) => c.id === A)?.name, 'A');
  });

  it('anonimo: 401 ovunque; con accesso: 404', async () => {
    assert.equal((await call('GET', '/api/nulla', null)).status, 401);
    assert.equal((await call('GET', '/api/nulla', 'l1')).status, 404);
  });
});

// ---------- revoca delle connessioni aperte ----------
function openEvents(who) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${B}/api/events/stream`, { headers: { Cookie: S[who], Origin: B } }, (res) => {
      assert.equal(res.statusCode, 200);
      const ended = new Promise((r) => { res.on('end', r); res.on('close', r); res.on('error', r); });
      res.resume();
      resolve({ ended, close: () => req.destroy() });
    });
    req.on('error', reject);
  });
}

function openVideo(who, src) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${B}/go2rtc/api/ws?src=${src}`, {
      headers: { Cookie: S[who], Origin: B, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' },
    });
    req.on('upgrade', (res, socket) => {
      const closed = new Promise((r) => { socket.on('close', r); socket.on('end', r); socket.on('error', r); });
      resolve({ closed, socket });
    });
    req.on('response', (res) => reject(new Error(`nessun upgrade: HTTP ${res.statusCode}`)));
    req.on('error', reject);
    req.end();
  });
}

const within = (p, ms, what) => Promise.race([p.then(() => true), sleep(ms).then(() => false)]).then((done) => assert.ok(done, what));

describe('revoca delle connessioni aperte', () => {
  it('disabilitare un utente chiude il suo canale eventi', async () => {
    const ev = await openEvents('l1');
    assert.equal((await call('PUT', `/api/admin/users/${ids.vede}`, 'admin', { disabled: true })).status, 200);
    await within(ev.ended, 3000, 'il canale eventi doveva chiudersi');
    await call('PUT', `/api/admin/users/${ids.vede}`, 'admin', { disabled: false });
    S.l1 = (await login('vede', 'vede-pass-98765')).cookie;
  });

  it('togliere la telecamera chiude il video in corso, e il nuovo accesso è rifiutato', async () => {
    const v = await openVideo('l2', `${A}_main`);
    assert.equal((await call('PUT', `/api/admin/users/${ids.comanda}/cameras`, 'admin', { levels: {} })).status, 200);
    await within(v.closed, 3000, 'il video doveva chiudersi');
    await assert.rejects(openVideo('l2', `${A}_main`));
    await call('PUT', `/api/admin/users/${ids.comanda}/cameras`, 'admin', { levels: { [A]: 2 } });
  });

  it('revocare le sessioni e uscire chiudono video ed eventi', async () => {
    const v = await openVideo('l2', `${A}_sub`);
    const ev = await openEvents('l2');
    assert.equal((await call('POST', `/api/admin/users/${ids.comanda}/revoke`, 'admin')).status, 200);
    await within(v.closed, 3000, 'video ancora aperto dopo la revoca');
    await within(ev.ended, 3000, 'eventi ancora aperti dopo la revoca');
    S.l2 = (await login('comanda', 'comanda-pass-98765')).cookie;
    const v2 = await openVideo('l2', `${A}_sub`);
    await call('POST', '/api/auth/logout', 'l2');
    await within(v2.closed, 3000, 'video ancora aperto dopo l\'uscita');
    S.l2 = (await login('comanda', 'comanda-pass-98765')).cookie;
  });
});

// ---------- tentativi di accesso ----------
describe('limiti ai tentativi di accesso', () => {
  const fail = (user, xff) => login(user, 'sbagliata', { 'X-Forwarded-For': xff });

  it('per account: tanti indirizzi diversi non aggirano il limite', async () => {
    for (let i = 1; i <= 10; i++) assert.equal((await fail('bersaglio', `192.168.10.${i}`)).status, 401);
    assert.equal((await fail('bersaglio', '192.168.10.99')).status, 429);
  });

  it('X-Forwarded-For: conta l\'indirizzo aggiunto dal proxy, non quello scritto dal client', async () => {
    for (let i = 1; i <= 5; i++) assert.equal((await fail('altro', `6.6.6.${i}, 192.168.20.1`)).status, 401);
    assert.equal((await fail('altro', '7.7.7.7, 192.168.20.1')).status, 429);
  });

  it('IPv6: gli indirizzi della stessa rete /64 contano insieme', async () => {
    for (let i = 1; i <= 5; i++) assert.equal((await fail('terzo', `2001:db8:1:2::${i}`)).status, 401);
    assert.equal((await fail('terzo', '2001:db8:1:2::ffff')).status, 429);
    assert.equal((await fail('terzo', '2001:db8:1:3::1')).status, 401);
  });

  it('account sotto attacco: il proprietario entra dal suo browser, un browser nuovo aspetta', async () => {
    assert.equal((await call('POST', '/api/admin/users', 'admin', { username: 'tablet', role: 'user', password: 'tablet-pass-98765', mustChange: false })).status, 201);
    const first = await fetch(`${B}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B, 'X-Forwarded-For': '192.168.30.1' }, body: JSON.stringify({ username: 'tablet', password: 'tablet-pass-98765' }) });
    assert.equal(first.status, 200);
    const dev = first.headers.getSetCookie().find((c) => c.startsWith('argo_dev='));
    assert.match(dev, /Path=\/api\/auth\/login; HttpOnly; SameSite=Strict/);
    for (let i = 1; i <= 10; i++) assert.equal((await fail('tablet', `192.168.31.${i}`)).status, 401);
    assert.equal((await fail('tablet', '192.168.31.99')).status, 429);
    assert.equal((await login('tablet', 'tablet-pass-98765', { 'X-Forwarded-For': '192.168.32.1' })).status, 429);
    assert.equal((await login('tablet', 'tablet-pass-98765', { 'X-Forwarded-For': '192.168.33.1', Cookie: dev.split(';')[0] })).status, 200);
    // un cookie alterato non vale
    const forged = dev.split(';')[0].replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    assert.equal((await login('tablet', 'tablet-pass-98765', { 'X-Forwarded-For': '192.168.34.1', Cookie: forged })).status, 429);
  });

  it('un accesso riuscito non è toccato dai blocchi degli altri', async () => {
    assert.equal((await login('admin', 'Admin-pass-1234')).status, 200);
  });
});

// ---------- file statici ----------
describe('file dell\'interfaccia', () => {
  it('ETag e 304, compressione', async () => {
    const r1 = await fetch(`${B}/login.html`);
    const etag = r1.headers.get('etag');
    assert.ok(etag);
    await r1.arrayBuffer();
    const r2 = await fetch(`${B}/login.html`, { headers: { 'If-None-Match': etag } });
    assert.equal(r2.status, 304);
    const raw = await new Promise((resolve) => http.get(`${B}/i18n.js`, { headers: { 'Accept-Encoding': 'gzip' } }, (res) => { res.resume(); resolve(res); }));
    assert.equal(raw.headers['content-encoding'], 'gzip');
  });
});

describe('embedding Argo in another page', () => {
  const headers = async () => (await fetch(`${B}/login.html`)).headers;
  it('is blocked by default', async () => {
    const h = await headers();
    assert.equal(h.get('x-frame-options'), 'DENY');
    assert.match(h.get('content-security-policy'), /frame-ancestors 'none'/);
  });
  it('only an administrator can allow it, and bad addresses are refused', async () => {
    assert.equal((await call('PUT', '/api/settings', 'l2', { embed: { origins: ['http://ha.test:8123'] } })).status, 403);
    assert.equal((await call('PUT', '/api/settings', 'admin', { embed: { origins: ['http://ha.test; script-src *'] } })).status, 400);
  });
  it('allows only the listed addresses, and can be turned off again', async () => {
    const r = await call('PUT', '/api/settings', 'admin', { embed: { origins: ['http://ha.test:8123/lovelace'] } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.embed.origins, ['http://ha.test:8123']);
    assert.deepEqual((await call('PUT', '/api/settings', 'admin', { embed: { origins: ['ha.test:8123'] } })).json.embed.origins, ['http://ha.test:8123', 'https://ha.test:8123']);
    await call('PUT', '/api/settings', 'admin', { embed: { origins: ['http://ha.test:8123'] } });
    const h = await headers();
    assert.equal(h.get('x-frame-options'), null);
    assert.match(h.get('content-security-policy'), /frame-ancestors 'self' http:\/\/ha\.test:8123;/);
    // saving other settings does not lose the list
    assert.equal((await call('PUT', '/api/settings', 'admin', { wakeLimit: 30 })).json.embed.origins.length, 1);
    assert.equal((await call('PUT', '/api/settings', 'admin', { embed: { origins: [] } })).status, 200);
    assert.equal((await headers()).get('x-frame-options'), 'DENY');
  });
});
