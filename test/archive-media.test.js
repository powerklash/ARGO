// Archived media stay available: after the archive pass moved clip, image and preview out of the CT, the server still serves
// them (read back from the archive, Range included) and Events and Timeline still list the event.
import './support/no-go2rtc.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 9500 + Math.floor(Math.random() * 400) * 2;
const B = `http://127.0.0.1:${PORT}`;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-arcmedia-'));
const target = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-arcmedia-dest-'));
process.env.DATA_DIR = data;
const db = await import('../lib/db.js');

test('archived clip, image and preview are still served, listed in Events and in Timeline', async (t) => {
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Test-pass-1234' },
  });
  t.after(async () => {
    if (srv.exitCode === null) { const exited = new Promise((r) => srv.once('exit', r)); srv.kill('SIGKILL'); await exited; }
    // On Windows the database opened by this process (and the server's files) can keep the folder busy: cleanup is best effort.
    for (const dir of [data, target]) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left in the temp folder */ } }
  });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* not listening yet */ }
    assert.ok(i < 100, 'server did not start');
    await new Promise((r) => setTimeout(r, 200));
  }
  const call = (method, url, cookie, body) => fetch(B + url, { method, headers: { 'Content-Type': 'application/json', Origin: B, ...(cookie && { Cookie: cookie }) }, body: body && JSON.stringify(body) });
  const admin = (await call('POST', '/api/auth/login', null, { username: 'admin', password: 'Test-pass-1234' })).headers.get('set-cookie').split(';')[0];
  const cam = await (await call('POST', '/api/cameras', admin, { name: 'C', brand: 'onvif', params: { host: '127.0.0.9', port: 9, username: 'a', password: 'b' } })).json();
  assert.equal((await call('PUT', '/api/admin/archive', admin, { driver: 'folder', target, dir: 'cam-app', enabled: true, afterDays: 7 })).status, 200);
  assert.equal((await call('POST', '/api/admin/archive/test', admin)).status, 200);

  const ts = Date.now() - 20 * 86400_000;
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  const base = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}/${cam.id}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_motion`;
  const clip = `${base}.mp4`, snapshot = `${base}.jpg`, preview = `${base}_p.mp4`;
  const content = { [clip]: '0123456789', [snapshot]: 'JPEGDATA', [preview]: 'PREVIEWDATA' };
  fs.mkdirSync(path.join(db.EVENTS_DIR, path.dirname(clip)), { recursive: true });
  for (const [rel, text] of Object.entries(content)) fs.writeFileSync(path.join(db.EVENTS_DIR, rel), text);
  const id = db.insertEvent({ ts, camId: cam.id, camName: 'C', kind: 'motion', clip, snapshot, bytes: 20 });
  db.updateEvent(id, { preview });

  await call('POST', '/api/admin/archive/run', admin);
  for (let i = 0; ; i++) {
    const st = await (await call('GET', '/api/admin/archive', admin)).json();
    if (db.getEvent(id).archivedAll && !st.status?.running) break;
    assert.ok(i < 100, 'archive pass did not finish');
    await new Promise((r) => setTimeout(r, 200));
  }
  for (const rel of Object.keys(content)) assert.equal(fs.existsSync(path.join(db.EVENTS_DIR, rel)), false, `${rel} still in the CT`);

  // Served from the archive
  for (const [rel, text] of Object.entries(content)) {
    const r = await fetch(`${B}/media/${rel}`, { headers: { Cookie: admin } });
    assert.equal(r.status, 200, rel);
    assert.equal(await r.text(), text, rel);
  }
  const range = await fetch(`${B}/media/${clip}`, { headers: { Cookie: admin, Range: 'bytes=2-5' } });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), '2345');
  assert.equal((await fetch(`${B}/media/${base.replace(/_motion$/, '_nope')}.jpg`, { headers: { Cookie: admin } })).status, 404); // not in the database: no archive access

  // Still listed
  const events = await (await call('GET', '/api/events', admin)).json();
  const ev = (events.events || events).find((e) => e.id === id);
  assert.ok(ev, 'archived event missing from Events');
  assert.equal(ev.archived, true);
  assert.equal(ev.snapshot, snapshot);
  const tl = await (await call('GET', `/api/events/timeline?from=${ts - 1000}&to=${ts + 1000}`, admin)).json();
  const c = tl.clips.find((x) => x.id === id);
  assert.ok(c, 'archived clip missing from Timeline');
  assert.equal(c.preview, preview);
});
