// Avvia il server vero su una cartella dati temporanea e prova i controlli di accesso.
import './support/no-go2rtc.mjs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8900 + Math.floor(Math.random() * 500) * 2;
const B = `http://127.0.0.1:${PORT}`;

test('permessi su media e pagine, Range fuori file', async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-srv-'));
  fs.mkdirSync(path.join(data, 'events', 'faces'), { recursive: true });
  fs.writeFileSync(path.join(data, 'events', 'faces', 'x.jpg'), 'SEGRETO');
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Test-pass-1234' },
  });
  t.after(() => srv.kill('SIGKILL'));
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* non ancora in ascolto */ }
    assert.ok(i < 100, 'il server non è partito');
    await new Promise((r) => setTimeout(r, 200));
  }
  const headers = (cookie) => ({ 'Content-Type': 'application/json', Origin: B, ...(cookie && { Cookie: cookie }) });
  const call = (method, url, cookie, body) => fetch(B + url, { method, headers: headers(cookie), body: body && JSON.stringify(body), redirect: 'manual' });
  const login = async (username, password) => (await call('POST', '/api/auth/login', null, { username, password })).headers.get('set-cookie').split(';')[0];

  const admin = await login('admin', 'Test-pass-1234');
  const cam = await (await call('POST', '/api/cameras', admin, { name: 'C', brand: 'onvif', params: { host: '127.0.0.9', port: 9, username: 'a', password: 'b' } })).json();
  const user = await (await call('POST', '/api/admin/users', admin, { username: 'ospite', role: 'user', password: 'Ospite-pass-98765', mustChange: false })).json();
  await call('PUT', `/api/admin/users/${user.id}/cameras`, admin, { levels: { [cam.id]: 1 } });
  const guest = await login('ospite', 'Ospite-pass-98765');

  for (const url of ['/media/faces/x.jpg', `/media/2026-01-01/${cam.id}_a%2F..%2F..%2Ffaces%2Fx.jpg`, `/media/2026-01-01/${cam.id}_a%5C..%5C..%5Cfaces%5Cx.jpg`]) {
    assert.equal((await call('GET', url, guest)).status, 403, url);
  }
  assert.equal((await call('GET', '/admin%2Ehtml', guest)).status, 403);
  const range = await fetch(`${B}/media/faces/x.jpg`, { headers: { Cookie: admin, Range: 'bytes=999999-' } });
  assert.equal(range.status, 416);
  assert.equal((await fetch(`${B}/healthz`)).status, 200);
});
