// Aggiornamento da GitHub: numeri di versione, controllo (contro un finto GitHub locale), richiesta con il solo tag e
// convalida del servizio di root (argo-update in modalità di prova).
import './support/no-go2rtc.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseVersion, isNewer, highestTag, nextEvening } from '../lib/updates.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 10400 + Math.floor(Math.random() * 300) * 2;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

test('versioni a calendario: confronto numerico, non alfabetico', () => {
  assert.deepEqual(parseVersion('v2026.12.2'), [2026, 12, 2]);
  assert.deepEqual(parseVersion('2026.1.10'), [2026, 1, 10]);
  for (const bad of ['', '0.4.0', '2026.12', '2026.12.2-rc1', 'latest', '2026.12.2.1', null]) assert.equal(parseVersion(bad), null);
  assert.equal(isNewer('v2026.12.10', '2026.12.9'), true);
  assert.equal(isNewer('2026.12.2', '2026.12.2'), false);
  assert.equal(isNewer('2026.12.1', '2026.12.2'), false);
  assert.equal(isNewer('2027.1.1', '2026.12.30'), true);
  assert.equal(isNewer('2026.12.1', '0.4.0'), true);   // dalle vecchie 0.x a quelle a calendario
  assert.equal(isNewer('nightly', '2026.12.2'), false);
  assert.equal(highestTag([{ name: 'v0.3.3' }, { name: 'v2026.12.2' }, { name: 'v2026.12.10' }, { name: 'v2026.11.30' }, { name: 'beta' }]), 'v2026.12.10');
  assert.equal(highestTag([{ name: 'v0.3.3' }]), null);
  assert.equal(highestTag(null), null);
});

test('controllo serale: le 21 locali, con qualche minuto a caso, mai nel passato', () => {
  const at = (h, m = 0) => new Date(2026, 11, 11, h, m, 0, 0);
  assert.equal(nextEvening(at(15), 0), 6 * 3600_000);
  assert.equal(nextEvening(at(21), 0), 24 * 3600_000);          // alle 21 in punto si aspetta la sera dopo
  assert.equal(nextEvening(at(22, 30), 0), 22.5 * 3600_000);
  assert.equal(nextEvening(at(15), 600_000), 6 * 3600_000 + 600_000);
});

async function fakeGitHub(tags) {
  const hits = [];
  const srv = http.createServer((req, res) => {
    hits.push(req.url);
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url.startsWith('/repos/powerklash/ARGO/tags')) return send(200, tags.map((name) => ({ name })));
    if (req.url === '/repos/powerklash/ARGO/releases/tags/v2026.12.10') return send(200, { body: '### Added\n- Update from GitHub\n\u0007bell', published_at: '2026-12-12T10:00:00Z' });
    return send(404, { message: 'Not Found' });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { srv, hits, url: `http://127.0.0.1:${srv.address().port}` };
}

async function start(extraEnv) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-upd-'));
  const status = path.join(data, 'update-status');
  fs.mkdirSync(status);
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Test-pass-1234', UPDATE_STATUS_DIR: status, ARGO_UPDATES: 'off', ...extraEnv },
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
    return { status: r.status, json };
  };
  const login = await fetch(`${B}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify({ username: 'admin', password: 'Test-pass-1234' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  return { srv, call, cookie, data, status, req: path.join(data, 'update-request') };
}

test('rotte: controllo, richiesta con il solo tag trovato, una alla volta, esito del servizio', async (t) => {
  const gh = await fakeGitHub(['v0.4.0', 'v2026.12.2', 'v2026.12.10', 'v2026.12.9', 'nightly']);
  const s = await start({ UPDATE_HELPER: '1', ARGO_UPDATE_API: gh.url });
  t.after(() => { s.srv.kill('SIGKILL'); gh.srv.close(); });

  assert.equal((await s.call('GET', '/api/admin/update')).status, 401);               // senza accesso
  const g0 = (await s.call('GET', '/api/admin/update', s.cookie)).json;
  assert.equal(g0.current, VERSION); assert.equal(g0.available, false); assert.equal(g0.latest, null); assert.equal(g0.helper, true);
  assert.equal(gh.hits.length, 0);                                                      // niente rete finché non si controlla

  // senza una versione trovata non si può chiedere nulla
  assert.equal((await s.call('POST', '/api/admin/update/apply', s.cookie, { tag: 'v2026.12.10' })).status, 409);
  assert.ok(!fs.existsSync(s.req));

  const c = (await s.call('POST', '/api/admin/update/check', s.cookie)).json;
  assert.equal(c.available, true); assert.equal(c.latest.tag, 'v2026.12.10'); assert.equal(c.latest.version, '2026.12.10');
  assert.equal(c.latest.url, 'https://github.com/powerklash/ARGO/releases/tag/v2026.12.10');
  assert.match(c.latest.notes, /Update from GitHub/); assert.ok(!c.latest.notes.includes('\u0007'));
  assert.ok(c.checkedAt > 0); assert.equal(c.checkError, null);

  // il tag lo ha trovato il server: quello che dice il browser deve coincidere
  for (const tag of ['v2026.12.9', 'v2026.12.11', '../../etc/passwd', '', 'v2026.12.10; reboot']) {
    assert.equal((await s.call('POST', '/api/admin/update/apply', s.cookie, { tag })).status, 409, tag);
    assert.ok(!fs.existsSync(s.req));
  }
  const ok = await s.call('POST', '/api/admin/update/apply', s.cookie, { tag: 'v2026.12.10', url: 'https://evil.example/x.tgz', repo: 'evil/evil' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(fs.readFileSync(s.req, 'utf8'), 'v2026.12.10');                          // solo il tag, nient'altro
  if (process.platform !== 'win32') assert.equal(fs.statSync(s.req).mode & 0o777, 0o600);
  assert.equal(ok.json.requestPending, true);
  const again = await s.call('POST', '/api/admin/update/apply', s.cookie, { tag: 'v2026.12.10' }, 'en');
  assert.equal(again.status, 409); assert.match(again.json.error, /already in progress/);

  // esito scritto dal servizio di root: l'app lo mostra solo con parole note
  fs.rmSync(s.req);
  fs.writeFileSync(path.join(s.status, 'update-status.json'), JSON.stringify({ state: 'failed', step: 'install', tag: 'v2026.12.10', from: '2026.12.2', at: new Date().toISOString(), error: 'health', rolledBack: true, extra: 'x' }));
  const f = (await s.call('GET', '/api/admin/update', s.cookie)).json;
  assert.deepEqual(f.status, { state: 'failed', step: 'install', tag: 'v2026.12.10', from: '2026.12.2', at: f.status.at, error: 'health', rolledBack: true });
  // "in corso" da più di 40 minuti = interrotto: non blocca una nuova richiesta
  fs.writeFileSync(path.join(s.status, 'update-status.json'), JSON.stringify({ state: 'running', step: 'download', tag: 'v2026.12.10', from: '2026.12.2', at: new Date(Date.now() - 41 * 60_000).toISOString() }));
  assert.equal((await s.call('GET', '/api/admin/update', s.cookie)).json.status.state, 'failed');
  fs.writeFileSync(path.join(s.status, 'update-status.json'), JSON.stringify({ state: 'running', step: 'backup', tag: 'v2026.12.10', from: '2026.12.2', at: new Date().toISOString() }));
  assert.equal((await s.call('POST', '/api/admin/update/apply', s.cookie, { tag: 'v2026.12.10' })).status, 409);
});

test('controllo senza rete: nessun avviso e nessun errore', async (t) => {
  const s = await start({ UPDATE_HELPER: '1', ARGO_UPDATE_API: 'http://127.0.0.1:9' });   // porta chiusa = host offline
  t.after(() => s.srv.kill('SIGKILL'));
  const c = (await s.call('POST', '/api/admin/update/check', s.cookie)).json;
  assert.equal(c.available, false); assert.equal(c.latest, null); assert.ok(c.checkError); assert.ok(c.checkedAt > 0);
});

test('senza il servizio di sistema (PC, container senza aggiornamento) si vede l\'avviso ma non si può installare', async (t) => {
  const gh = await fakeGitHub(['v2099.1.1']);
  const s = await start({ ARGO_UPDATE_API: gh.url });
  t.after(() => { s.srv.kill('SIGKILL'); gh.srv.close(); });
  const c = (await s.call('POST', '/api/admin/update/check', s.cookie)).json;
  assert.equal(c.available, true); assert.equal(c.helper, false);
  const p = await s.call('POST', '/api/admin/update/apply', s.cookie, { tag: 'v2099.1.1' });
  assert.equal(p.status, 400);
  assert.ok(!fs.existsSync(s.req));
});

test('il controllo serale si può spegnere dalle Impostazioni', async (t) => {
  const s = await start({});
  t.after(() => s.srv.kill('SIGKILL'));
  assert.equal((await s.call('GET', '/api/admin/update', s.cookie)).json.enabled, true);
  const put = await s.call('PUT', '/api/settings', s.cookie, { updates: { check: false } });
  assert.equal(put.json.updates.check, false);
  assert.equal((await s.call('GET', '/api/admin/update', s.cookie)).json.enabled, false);
});

// ---- argo-update (root) in modalità di prova: convalida del tag e della richiesta, senza scaricare né installare ----
const bash = process.platform !== 'win32' && spawnSync('bash', ['-c', 'true']).status === 0;
test('argo-update: accetta solo vANNO.MESE.NUMERO più nuovo di quello installato', { skip: !bash }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-updsh-'));
  const app = path.join(dir, 'app'); fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ version: '2026.12.2' }));
  const run = (...args) => spawnSync('bash', [path.join(ROOT, 'deploy', 'argo-update'), ...args], {
    encoding: 'utf8', env: { ...process.env, ARGO_UPDATE_DRY: '1', APP_DIR: app, DATA_DIR: dir, ARGO_ENV_FILE: path.join(dir, 'nope.env'), ARGO_UPDATE_STATUS_DIR: path.join(dir, 'st') },
  });
  assert.equal(run('v2026.12.3').status, 0);
  assert.equal(run('v2026.12.10').status, 0);
  assert.equal(run('v2027.1.1').status, 0);
  for (const bad of ['v2026.12.2', 'v2026.12.1', 'v2025.12.9', 'v2026.12.3-rc1', 'v2026.12', '2026.12.3', 'v0.4.0', 'v2026.12.3;id', '../v2026.12.3']) assert.notEqual(run(bad).status, 0, bad);
  // dalla richiesta dell'app: il file si consuma sempre; il contenuto lo decide l'app, quindi si riconvalida
  const req = path.join(dir, 'update-request');
  fs.writeFileSync(req, 'v2026.12.3\n');
  assert.equal(run('--request').status, 0);
  assert.ok(!fs.existsSync(req));
  fs.writeFileSync(req, 'v2026.12.3 && reboot');
  assert.notEqual(run('--request').status, 0);
  assert.ok(!fs.existsSync(req));
  fs.symlinkSync('/etc/hostname', req);                                  // un collegamento non si legge né si segue
  assert.equal(run('--request').status, 0);
  assert.equal(run('--request').status, 0);                              // senza richiesta non fa nulla
});
