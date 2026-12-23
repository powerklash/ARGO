// Rotte del cambio di indirizzo IP (server vero, cartelle temporanee): l'app non sceglie la scheda, convalida ogni campo,
// scrive una sola richiesta alla volta e la conferma vale solo se arriva dal nuovo indirizzo.
import './support/no-go2rtc.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 9600 + Math.floor(Math.random() * 300) * 2;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function start(extraEnv) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-netapi-'));
  const status = path.join(data, 'net-status');
  fs.mkdirSync(status);
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Test-pass-1234', NETCONFIG_STATUS_DIR: status, ...extraEnv },
  });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* non ancora in ascolto */ }
    assert.ok(i < 100, 'il server non è partito');
    await sleep(200);
  }
  const call = async (method, url, cookie, body, lang) => {
    const r = await fetch(B + url, {
      method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Origin: B, ...(cookie && { Cookie: cookie }), ...(lang && { 'X-Lang': lang }) },
    });
    let json = null; try { json = await r.json(); } catch { /* vuoto */ }
    return { status: r.status, json, headers: r.headers };
  };
  const cookie = (await call('POST', '/api/auth/login', null, { username: 'admin', password: 'Test-pass-1234' })).headers.get('set-cookie').split(';')[0];
  const setStatus = (obj) => fs.writeFileSync(path.join(status, 'network-status.json'), JSON.stringify(obj));
  const req = path.join(data, 'netconfig-request');
  return { srv, call, cookie, setStatus, req, data };
}
const STATIC = { mode: 'static', address: '192.168.1.50', prefix: 24, gateway: '192.168.1.1', dns: ['1.1.1.1'] };

test('senza argo-netconfig (container, aggiornamento mancante) la sezione è "non disponibile" e nulla viene scritto', async (t) => {
  const s = await start({});
  t.after(() => s.srv.kill('SIGKILL'));
  const g = await s.call('GET', '/api/admin/network', s.cookie);
  assert.equal(g.status, 200); assert.equal(g.json.available, false); assert.equal(g.json.pending, null);
  const p = await s.call('PUT', '/api/admin/network', s.cookie, STATIC);
  assert.equal(p.status, 400);
  assert.ok(!fs.existsSync(s.req));
  assert.equal((await s.call('POST', '/api/admin/network/confirm', s.cookie, {})).status, 400);
});

test('richiesta: scheda scelta dal sistema, campi convalidati, una alla volta', async (t) => {
  const s = await start({ NETCONFIG_HELPER: '1' });
  t.after(() => s.srv.kill('SIGKILL'));
  s.setStatus({ backend: 'ifupdown', iface: 'enp1s0', mode: 'dhcp', pending: null, last: null });
  let g = (await s.call('GET', '/api/admin/network', s.cookie)).json;
  assert.equal(g.available, true); assert.equal(g.iface, 'enp1s0'); assert.equal(g.mode, 'dhcp'); assert.equal(g.requestPending, false);

  // indirizzi non validi: 400 e nessun file (con la lingua dell'interfaccia)
  for (const bad of [{ ...STATIC, address: '8.8.8.8', gateway: '8.8.8.1' }, { ...STATIC, address: '192.168.1.5\nauto lo' }, { ...STATIC, prefix: 31 }, { ...STATIC, gateway: '192.168.9.1' }, { mode: 'manual' }]) {
    const r = await s.call('PUT', '/api/admin/network', s.cookie, bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.ok(!fs.existsSync(s.req));
  }
  const en = await s.call('PUT', '/api/admin/network', s.cookie, { ...STATIC, address: '8.8.8.8', gateway: '8.8.8.1' }, 'en');
  assert.match(en.json.error, /Invalid IP address/);

  // la scheda indicata dal browser viene ignorata; il resto è quello convalidato
  const ok = await s.call('PUT', '/api/admin/network', s.cookie, { ...STATIC, iface: 'eth0; reboot', extra: '$(x)' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(JSON.parse(fs.readFileSync(s.req, 'utf8')), { action: 'apply', iface: 'enp1s0', mode: 'static', address: '192.168.1.50', prefix: 24, gateway: '192.168.1.1', dns: ['1.1.1.1'] });
  if (process.platform !== 'win32') assert.equal(fs.statSync(s.req).mode & 0o777, 0o600); // Windows non ha i permessi unix
  assert.equal(ok.json.requestPending, true);

  // finché la richiesta non è stata raccolta, un'altra viene rifiutata
  assert.equal((await s.call('PUT', '/api/admin/network', s.cookie, { mode: 'dhcp' })).status, 409);
  assert.equal((await s.call('POST', '/api/admin/network/revert', s.cookie, {})).status, 409);
  assert.equal(JSON.parse(fs.readFileSync(s.req, 'utf8')).mode, 'static');
});

test('conferma: solo se la modifica è in attesa e arriva dal nuovo indirizzo', async (t) => {
  const s = await start({ NETCONFIG_HELPER: '1' });
  t.after(() => s.srv.kill('SIGKILL'));
  s.setStatus({ backend: 'ifupdown', iface: 'enp1s0', mode: 'dhcp', pending: null, last: null });
  assert.equal((await s.call('POST', '/api/admin/network/confirm', s.cookie, {})).status, 409);   // niente da confermare
  assert.ok(!fs.existsSync(s.req));

  const inFuture = Math.floor(Date.now() / 1000) + 200;
  s.setStatus({ backend: 'ifupdown', iface: 'enp1s0', mode: 'static', pending: { deadline: inFuture, iface: 'enp1s0', mode: 'static', address: '192.168.1.77' }, last: null });
  let g = (await s.call('GET', '/api/admin/network', s.cookie)).json;
  assert.equal(g.pending.address, '192.168.1.77'); assert.ok(g.pending.secondsLeft > 150 && g.pending.secondsLeft <= 200); assert.equal(g.viaNew, false);
  // la richiesta arriva da 127.0.0.1, non dal nuovo indirizzo: rifiutata
  let r = await s.call('POST', '/api/admin/network/confirm', s.cookie, {});
  assert.equal(r.status, 409); assert.match(r.json.error, /nuovo indirizzo/);
  assert.ok(!fs.existsSync(s.req));
  assert.equal((await s.call('PUT', '/api/admin/network', s.cookie, { mode: 'dhcp' })).status, 409);   // una modifica è già in attesa

  // annullare è sempre possibile
  r = await s.call('POST', '/api/admin/network/revert', s.cookie, {});
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(s.req, 'utf8')), { action: 'revert' });
  fs.rmSync(s.req);

  // se il nuovo indirizzo è proprio quello su cui si è collegati, la conferma passa
  s.setStatus({ backend: 'ifupdown', iface: 'enp1s0', mode: 'static', pending: { deadline: inFuture, iface: 'enp1s0', mode: 'static', address: '127.0.0.1' }, last: null });
  g = (await s.call('GET', '/api/admin/network', s.cookie)).json;
  assert.equal(g.viaNew, true);
  r = await s.call('POST', '/api/admin/network/confirm', s.cookie, {});
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(s.req, 'utf8')), { action: 'confirm' });
});
