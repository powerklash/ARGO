// Utente "schermo del server" (kiosk): accesso automatico solo da localhost senza proxy, solo visione, niente accesso
// con password da altri indirizzi. Avvia il server vero su una cartella dati temporanea.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 11400 + Math.floor(Math.random() * 400) * 2;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let srv;
let fake;
let adminCookie;

async function call(method, url, cookie, body, extra = {}) {
  const headers = { Origin: B, ...(cookie ? { Cookie: cookie } : {}), ...extra };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(B + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non JSON */ }
  const c = r.headers.get('set-cookie');
  return { status: r.status, json, cookie: c ? c.split(';')[0] : null };
}

before(async () => {
  fake = http.createServer((req, res) => res.writeHead(200).end());
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-kiosk-'));
  srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: {
      ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Admin-pass-1234',
      GO2RTC_API_PORT: String(fake.address().port), GO2RTC_BIN: path.join(data, 'nessun-go2rtc'),
    },
  });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* non ancora in ascolto */ }
    assert.ok(i < 150, 'il server non è partito');
    await sleep(200);
  }
  adminCookie = (await call('POST', '/api/auth/login', null, { username: 'admin', password: 'Admin-pass-1234' })).cookie;
  assert.ok(adminCookie);
});

after(() => { srv?.kill('SIGKILL'); fake?.close(); });

describe('utente kiosk', () => {
  it('senza utente kiosk l\'accesso automatico non fa nulla', async () => {
    const r = await call('POST', '/api/auth/kiosk');
    assert.equal(r.status, 200);
    assert.equal(r.json.user, null);
    assert.equal(r.cookie, null);
  });

  it('un amministratore non può essere kiosk', async () => {
    const r = await call('POST', '/api/admin/users', adminCookie, { username: 'monitor2', role: 'admin', password: 'monitor-pass-98765', kiosk: true });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, 'ROLE_BAD');
  });

  let cam;
  let uid;
  it('si crea, entra da localhost senza password ed è solo visione', async () => {
    cam = (await call('POST', '/api/cameras', adminCookie, { name: 'A', brand: 'onvif', params: { host: '127.0.0.9', port: 9, username: 'a', password: 'b' } })).json.id;
    const u = await call('POST', '/api/admin/users', adminCookie, { username: 'monitor', role: 'user', password: 'monitor-pass-98765', kiosk: true });
    assert.equal(u.status, 201, JSON.stringify(u.json));
    assert.equal(u.json.kiosk, true);
    assert.equal(u.json.mustChange, false);
    uid = u.json.id;
    await call('PUT', `/api/admin/users/${uid}/cameras`, adminCookie, { levels: { [cam]: 2 } }); // anche se assegnato "controlla"
    const k = await call('POST', '/api/auth/kiosk');
    assert.equal(k.json.user.username, 'monitor');
    assert.ok(k.cookie);
    const me = await call('GET', '/api/auth/me', k.cookie);
    assert.equal(me.json.user.kiosk, true);
    const talk = await call('POST', `/api/cameras/${cam}/privacy`, k.cookie, { enable: false });
    assert.equal(talk.status, 403, 'il kiosk non comanda le telecamere');
    const admin = await call('GET', '/api/admin/users', k.cookie);
    assert.equal(admin.status, 403);
    for (const [m, u] of [['GET', '/api/events'], ['GET', '/api/events/timeline'], ['GET', '/api/journal'], ['GET', '/api/push/config'], ['POST', '/api/auth/password']]) {
      assert.equal((await call(m, u, k.cookie, m === 'POST' ? {} : undefined)).status, 403, `${m} ${u} negato al kiosk`);
    }
    const media = await fetch(`${B}/media/x/y.jpg`, { headers: { Cookie: k.cookie } });
    assert.equal(media.status, 403, 'niente immagini degli eventi al kiosk');
    for (const [u, expected] of [['/api/cameras', 200], ['/api/settings', 200], ['/api/events/unseen?since=0', 403]]) {
      assert.equal((await call('GET', u, k.cookie)).status, expected, u);
    }
  });

  it('da un altro indirizzo (proxy) non entra, né con l\'accesso automatico né con la password', async () => {
    const k = await call('POST', '/api/auth/kiosk', null, undefined, { 'X-Forwarded-For': '192.0.2.50' });
    assert.equal(k.json.user, null);
    const l = await call('POST', '/api/auth/login', null, { username: 'monitor', password: 'monitor-pass-98765' }, { 'X-Forwarded-For': '192.0.2.50' });
    assert.equal(l.status, 401);
    const own = await call('POST', '/api/auth/login', null, { username: 'monitor', password: 'monitor-pass-98765' });
    assert.equal(own.status, 401, 'nemmeno dal server stesso: l\'utente kiosk non entra con la password');
  });

  it('con un nome di sito diverso da localhost (DNS rebinding) non entra', async () => {
    const status = await new Promise((resolve, reject) => {
      const rq = http.request({ host: '127.0.0.1', port: PORT, path: '/api/auth/kiosk', method: 'POST', headers: { Host: 'evil.example', Origin: 'http://evil.example' } }, (res) => {
        let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(d), cookie: res.headers['set-cookie'] }));
      });
      rq.on('error', reject); rq.end();
    });
    assert.equal(status.body.user, null);
    assert.equal(status.cookie, undefined);
  });

  it('se lo si disabilita, o lo si fa amministratore, l\'accesso automatico finisce', async () => {
    await call('PUT', `/api/admin/users/${uid}`, adminCookie, { role: 'admin' });
    assert.equal((await call('POST', '/api/auth/kiosk')).json.user, null);
    const me = (await call('GET', '/api/admin/users', adminCookie)).json.users.find((u) => u.id === uid);
    assert.equal(me.kiosk, false);
  });

  it('trasformare in kiosk un utente che doveva cambiare la password non blocca lo schermo', async () => {
    const c = await call('POST', '/api/admin/users', adminCookie, { username: 'vecchio', role: 'user', password: 'vecchio-pass-98765', mustChange: true });
    assert.equal(c.status, 201, JSON.stringify(c.json));
    assert.equal(c.json.mustChange, true);
    const up = await call('PUT', `/api/admin/users/${c.json.id}`, adminCookie, { kiosk: true });
    assert.equal(up.status, 200, JSON.stringify(up.json));
    assert.equal(up.json.mustChange, false);
    await call('PUT', `/api/admin/users/${c.json.id}/cameras`, adminCookie, { levels: { [cam]: 1 } });
    const k = await call('POST', '/api/auth/kiosk');
    assert.equal(k.json.user.username, 'vecchio');
    assert.equal((await call('GET', '/api/cameras', k.cookie)).status, 200);
    const again = await call('PUT', `/api/admin/users/${c.json.id}`, adminCookie, { mustChange: true });
    assert.equal(again.json.mustChange, false, 'nemmeno chiedendolo a parte');
    assert.equal((await call('POST', `/api/cameras/${cam}/wake`, k.cookie, {})).status, 403, 'il kiosk non sveglia le telecamere a batteria');
  });

  it('Origin null o richiesta da un altro sito non danno l\'accesso automatico', async () => {
    for (const extra of [{ Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
      const r = await call('POST', '/api/auth/kiosk', null, undefined, extra);
      assert.ok(!r.json?.user && !r.cookie, JSON.stringify(extra)); // rifiutata o senza utente
    }
  });

  it('gli accessi automatici sono limitati (20 al minuto)', async () => {
    let refused = 0;
    for (let i = 0; i < 30; i++) if ((await call('POST', '/api/auth/kiosk')).json.user === null) refused++;
    assert.ok(refused >= 5, `rifiutati ${refused}`);
  });
});
