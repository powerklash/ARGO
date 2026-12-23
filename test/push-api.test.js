// Rotte delle notifiche push (server vero, cartella temporanea): servizi ammessi, chiavi, limite di dispositivi,
// ogni utente vede e cambia solo i propri dispositivi.
import './support/no-go2rtc.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 10600 + Math.floor(Math.random() * 300) * 2;
const B = `http://127.0.0.1:${PORT}`;

const keys = () => {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  return { p256dh: ua.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
};

test('notifiche push: iscrizione, scelte, limiti e separazione tra utenti', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-pushapi-'));
  const srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Test-pass-1234' } });
  t.after(() => srv.kill('SIGKILL'));
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* non ancora in ascolto */ }
    assert.ok(i < 100, 'il server non è partito');
    await new Promise((r) => setTimeout(r, 200));
  }
  const call = async (method, url, cookie, body, lang) => {
    const r = await fetch(B + url, { method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json', Origin: B, ...(cookie && { Cookie: cookie }), ...(lang && { 'X-Lang': lang }) } });
    let json = null; try { json = await r.json(); } catch { /* vuoto */ }
    return { status: r.status, json };
  };
  const login = async (username, password) => (await fetch(`${B}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify({ username, password }) })).headers.get('set-cookie').split(';')[0];
  const admin = await login('admin', 'Test-pass-1234');
  const cam = (await call('POST', '/api/cameras', admin, { name: 'C', brand: 'onvif', params: { host: '127.0.0.9', port: 9, username: 'a', password: 'b' } })).json;
  const u = (await call('POST', '/api/admin/users', admin, { username: 'ospite', role: 'user', password: 'Ospite-pass-98765', mustChange: false })).json;
  await call('PUT', `/api/admin/users/${u.id}/cameras`, admin, { levels: { [cam.id]: 1 } });
  const guest = await login('ospite', 'Ospite-pass-98765');

  // senza accesso
  for (const [m, url] of [['GET', '/api/push/config'], ['POST', '/api/push/state'], ['PUT', '/api/push/subscription'], ['DELETE', '/api/push/subscription'], ['POST', '/api/push/test']]) {
    assert.equal((await call(m, url, null, m === 'GET' ? undefined : {})).status, 401, `${m} ${url}`);
  }

  // chiave pubblica del server: 65 byte, la stessa a ogni richiesta
  const cfg = (await call('GET', '/api/push/config', guest)).json;
  assert.equal(Buffer.from(cfg.publicKey, 'base64url').length, 65);
  assert.equal((await call('GET', '/api/push/config', admin)).json.publicKey, cfg.publicKey);

  const sub = (n, k = keys()) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: k });
  // servizi non ammessi (nessuna richiesta in uscita verso la rete di casa) e chiavi sbagliate
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://192.168.1.1/x', 'https://localhost/x', 'https://example.com/x', 'https://fcm.googleapis.com.evil.example/x', 42, undefined]) {
    const r = await call('PUT', '/api/push/subscription', guest, { subscription: { endpoint, keys: keys() }, lang: 'it' });
    assert.equal(r.status, 400, String(endpoint));
  }
  assert.equal((await call('PUT', '/api/push/subscription', guest, { subscription: { endpoint: sub('a').endpoint, keys: { p256dh: 'AAAA', auth: 'AAAA' } } })).status, 400);
  assert.equal((await call('PUT', '/api/push/subscription', guest, { subscription: { endpoint: sub('a').endpoint } })).status, 400);
  assert.equal((await call('PUT', '/api/push/subscription', guest, {})).status, 400);
  const refused = await call('PUT', '/api/push/subscription', guest, { subscription: { endpoint: 'https://example.com/x', keys: keys() } }, 'en');
  assert.equal(refused.json.error, 'Notification service not recognised', 'il messaggio è tradotto');

  // stato prima di iscriversi: predefiniti; un utente normale parte senza allarmi di sistema
  const before = (await call('POST', '/api/push/state', guest, { endpoint: sub('g1').endpoint })).json;
  assert.equal(before.subscribed, false);
  assert.deepEqual(before.prefs.alerts, []);
  assert.deepEqual((await call('POST', '/api/push/state', admin, { endpoint: sub('g1').endpoint })).json.prefs.alerts.slice(0, 2), ['disk-host', 'disk-archive']);

  // iscrizione dell'ospite: scelte ripulite (nessun soggetto, nessun allarme di sistema)
  const g1 = sub('g1');
  const saved = await call('PUT', '/api/push/subscription', guest, { subscription: g1, prefs: { kinds: ['person', 'boh'], muted: [1, 2], alerts: ['disk-host', 'cam-offline'], excludeCams: [cam.id] }, lang: 'fr' });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json.prefs, { kinds: ['person'], excludeCams: [cam.id], muted: [], alerts: ['cam-offline'] });
  const state = (await call('POST', '/api/push/state', guest, { endpoint: g1.endpoint })).json;
  assert.equal(state.subscribed, true);
  assert.deepEqual(state.prefs, saved.json.prefs);

  // l'amministratore non vede né cambia il dispositivo dell'ospite (e viceversa)
  assert.equal((await call('POST', '/api/push/state', admin, { endpoint: g1.endpoint })).json.subscribed, false);
  assert.equal((await call('POST', '/api/push/test', admin, { endpoint: g1.endpoint })).status, 404);
  assert.equal((await call('DELETE', '/api/push/subscription', admin, { endpoint: g1.endpoint })).json.removed, false);
  assert.equal((await call('POST', '/api/push/state', guest, { endpoint: g1.endpoint })).json.subscribed, true);

  // aggiornare le scelte: stessa chiamata
  const upd = await call('PUT', '/api/push/subscription', guest, { subscription: g1, prefs: { kinds: ['vehicle', 'pet'] } });
  assert.deepEqual(upd.json.prefs.kinds, ['vehicle', 'pet']);
  assert.deepEqual(upd.json.prefs.excludeCams, [], 'ciò che non si manda torna al valore di partenza');

  // l'amministratore può tenere i soggetti silenziati e gli allarmi di sistema
  const a1 = sub('a1');
  const adm = await call('PUT', '/api/push/subscription', admin, { subscription: a1, prefs: { muted: [7, 9], alerts: ['disk-host', 'error'] } });
  assert.deepEqual([adm.json.prefs.muted, adm.json.prefs.alerts], [[7, 9], ['disk-host', 'error']]);

  // limite di dispositivi per utente
  for (let i = 2; i <= 20; i++) assert.equal((await call('PUT', '/api/push/subscription', guest, { subscription: sub(`g${i}`) })).status, 200, `dispositivo ${i}`);
  assert.equal((await call('PUT', '/api/push/subscription', guest, { subscription: sub('g21') })).status, 409);
  assert.equal((await call('PUT', '/api/push/subscription', guest, { subscription: g1, prefs: { kinds: ['person'] } })).status, 200, 'chi è già iscritto può sempre aggiornare le scelte');

  // togliere l'iscrizione
  assert.equal((await call('DELETE', '/api/push/subscription', guest, { endpoint: g1.endpoint })).json.removed, true);
  assert.equal((await call('POST', '/api/push/state', guest, { endpoint: g1.endpoint })).json.subscribed, false);
  assert.equal((await call('PUT', '/api/push/subscription', guest, { subscription: sub('g21') })).status, 200, 'si è liberato un posto');

  // chiudere tutte le sessioni dell'ospite (dispositivo perso) toglie anche i suoi dispositivi
  assert.equal((await call('POST', `/api/admin/users/${u.id}/revoke`, admin, {})).status, 200);
  const again = await login('ospite', 'Ospite-pass-98765');
  assert.equal((await call('POST', '/api/push/state', again, { endpoint: sub('g2').endpoint })).json.subscribed, false);
  assert.equal((await call('POST', '/api/push/state', admin, { endpoint: a1.endpoint })).json.subscribed, true, 'quelli degli altri restano');
});

test('il service worker e la pagina sono serviti solo a chi ha fatto l\'accesso', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-pushsw-'));
  const port = PORT + 1;
  const srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, DATA_DIR: data, PORT: String(port), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Test-pass-1234' } });
  t.after(() => srv.kill('SIGKILL'));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* non ancora in ascolto */ }
    assert.ok(i < 100, 'il server non è partito');
    await new Promise((r) => setTimeout(r, 200));
  }
  const anon = await fetch(`${base}/sw.js`, { redirect: 'manual' });
  assert.equal(anon.status, 302, 'senza accesso si va alla pagina di ingresso');
  // il tocco su una notifica con la sessione scaduta: dopo l'accesso si torna all'evento
  assert.equal((await fetch(`${base}/?event=12`, { redirect: 'manual' })).headers.get('location'), `/login.html?next=${encodeURIComponent('/?event=12')}`);
  assert.equal((await fetch(`${base}/`, { redirect: 'manual' })).headers.get('location'), '/login.html');
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ username: 'admin', password: 'Test-pass-1234' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const sw = await fetch(`${base}/sw.js`, { headers: { Cookie: cookie } });
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('content-type'), /javascript/);
  const text = await sw.text();
  assert.match(text, /addEventListener\('push'/);
  assert.match(text, /notificationclick/);
  assert.ok(!/fetch\(|caches\./.test(text), 'il service worker non mette nulla in cache e non intercetta le richieste');
});
