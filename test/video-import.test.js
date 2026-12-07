// Importazione di video da un disco esterno (server vero, cartelle temporanee): solo amministratore, solo cartelle sotto le
// radici consentite, ogni video diventa un evento (con immagine e anteprima), niente doppioni, i file di partenza restano.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 10400 + Math.floor(Math.random() * 300) * 2;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

function makeVideo(file, extra = []) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=3', '-pix_fmt', 'yuv420p', ...extra, file]);
  assert.equal(r.status, 0, String(r.stderr));
}

async function start() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-imp-'));
  const data = path.join(tmp, 'data');
  const mnt = path.join(tmp, 'mnt');
  const disk = path.join(mnt, 'usb-DISCO');
  fs.mkdirSync(path.join(disk, 'sub'), { recursive: true });
  fs.mkdirSync(data);
  makeVideo(path.join(disk, 'a.mp4'), ['-metadata', 'creation_time=2024-05-06T10:11:12Z']);
  makeVideo(path.join(disk, 'sub', 'b.mkv'));
  fs.writeFileSync(path.join(disk, 'note.txt'), 'x');
  fs.writeFileSync(path.join(disk, 'rotto.mp4'), 'non è un video');
  const outside = path.join(tmp, 'fuori');
  fs.mkdirSync(outside);
  try { fs.symlinkSync(outside, path.join(disk, 'fuga')); } catch { /* Windows senza permessi */ }
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Test-pass-1234', ARGO_IMPORT_ROOTS: mnt },
  });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* non ancora in ascolto */ }
    assert.ok(i < 100, 'il server non è partito');
    await sleep(200);
  }
  const call = async (method, url, cookie, body) => {
    const r = await fetch(B + url, { method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json', Origin: B, ...(cookie && { Cookie: cookie }) } });
    let json = null; try { json = await r.json(); } catch { /* vuoto */ }
    return { status: r.status, json };
  };
  const login = await fetch(`${B}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify({ username: 'admin', password: 'Test-pass-1234' }) });
  return { srv, call, cookie: login.headers.get('set-cookie').split(';')[0], disk, data, tmp, outside };
}

test('importazione da disco esterno', { skip: !hasFfmpeg && 'ffmpeg non installato' }, async (t) => {
  const s = await start();
  t.after(async () => {
    s.srv.kill('SIGKILL');
    await sleep(500); // su Windows i file restano bloccati finché il processo non è finito
    try { fs.rmSync(s.tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* cartella temporanea: la pulizia non deve far fallire la prova */ }
  });
  const g = (u, b) => s.call(b === undefined ? 'GET' : 'POST', u, s.cookie, b);

  // senza accesso: niente
  assert.equal((await s.call('GET', '/api/admin/import/places')).status, 401);

  // luoghi e cartelle: solo sotto le radici consentite
  const places = (await g('/api/admin/import/places')).json.places;
  assert.ok(places.some((p) => p.path === s.disk));
  const br = (await g(`/api/admin/import/browse?path=${encodeURIComponent(s.disk)}`)).json;
  assert.deepEqual(br.files.map((f) => f.name), ['a.mp4', 'rotto.mp4']);
  assert.ok(br.dirs.includes('sub'));
  for (const bad of ['/etc', '/', 'relativo', `${s.disk}/../..`, path.join(s.disk, 'fuga'), path.join(s.disk, 'non-esiste')]) {
    const r = await g(`/api/admin/import/browse?path=${encodeURIComponent(bad)}`);
    assert.equal(r.status, 400, bad);
  }
  assert.equal((await g('/api/admin/import/preview', { dir: '/etc' })).status, 400);
  assert.equal((await g('/api/admin/import/start', { dir: '/etc' })).status, 400);
  assert.equal((await g('/api/admin/import/start', { dir: s.disk, camId: 'cam_inesistente' })).status, 404);

  // controllo: 3 video (il quarto è un file rotto con estensione video)
  const pv = (await g('/api/admin/import/preview', { dir: s.disk })).json;
  assert.equal(pv.found, 3); assert.equal(pv.toImport, 3); assert.equal(pv.already, 0);
  assert.equal((await g('/api/admin/import/preview', { dir: s.disk, recursive: false })).json.found, 2);

  // importazione
  const st = await g('/api/admin/import/start', { dir: s.disk });
  assert.equal(st.status, 200, JSON.stringify(st.json));
  assert.equal((await g('/api/admin/import/start', { dir: s.disk })).status, 400); // uno alla volta
  let last;
  for (let i = 0; i < 150; i++) { last = (await s.call('GET', '/api/admin/import/status', s.cookie)).json; if (!last.running) break; await sleep(400); }
  assert.equal(last.running, false);
  assert.equal(last.imported, 2, JSON.stringify(last));
  assert.equal(last.failed, 1); // rotto.mp4

  // gli eventi ci sono, con filmato e immagine, nella telecamera d'importazione, con la data scritta nel video
  const ev = (await s.call('GET', '/api/events?limit=50', s.cookie)).json.events;
  assert.equal(ev.length, 2);
  const a = ev.find((e) => e.meta?.importName === 'a.mp4');
  assert.ok(a && a.clip && a.snapshot && a.camName === 'Importato');
  assert.equal(a.ts, Date.UTC(2024, 4, 6, 10, 11, 12));
  assert.ok(a.meta.hubEnd > a.ts);
  assert.ok(fs.existsSync(path.join(s.data, 'events', a.clip)));
  const b = ev.find((e) => e.meta?.importName === 'b.mkv');
  assert.ok(b && b.clip.endsWith('.mp4') && fs.statSync(path.join(s.data, 'events', b.clip)).size > 1000); // convertito in MP4

  // i file di partenza non sono stati toccati; il collegamento verso l'esterno non è stato seguito
  assert.ok(fs.existsSync(path.join(s.disk, 'a.mp4')) && fs.existsSync(path.join(s.disk, 'sub', 'b.mkv')));
  assert.deepEqual(fs.readdirSync(s.outside), []);

  // secondo giro: niente doppioni (il file rotto si riprova)
  const pv2 = (await g('/api/admin/import/preview', { dir: s.disk })).json;
  assert.equal(pv2.already, 2); assert.equal(pv2.toImport, 1);

  // il Registro e la ricerca per data li trovano
  const j = (await s.call('GET', '/api/journal', s.cookie)).json.items.filter((i) => i.t === 'event');
  assert.equal(j.length, 2);
  const q = (await s.call('GET', `/api/events?from=${Date.UTC(2024, 4, 6)}&to=${Date.UTC(2024, 4, 7)}`, s.cookie)).json.events;
  assert.equal(q.length, 1);

  // caricamento dal browser: a pezzi, poi diventa un evento; il secondo invio dello stesso file si salta
  const bytes = fs.readFileSync(path.join(s.disk, 'a.mp4'));
  const put = (id, offset, body, cookie = s.cookie) => fetch(`${B}/api/admin/import/upload?id=${id}&offset=${offset}`, { method: 'PUT', body, headers: { Origin: B, 'Content-Type': 'application/octet-stream', ...(cookie && { Cookie: cookie }) } });
  const upload = async (id, name) => {
    assert.equal((await put(id, 0, bytes.subarray(0, 1000))).status, 200);
    assert.equal((await put(id, 1000, bytes.subarray(1000))).status, 200);
    return g('/api/admin/import/upload/finish', { id, name, size: bytes.length, mtime: Date.UTC(2023, 0, 2) });
  };
  const uid = 'a'.repeat(32);
  assert.equal((await put(uid, 0, 'x', '')).status, 401);
  assert.equal((await put('../../x', 0, 'x')).status, 400);
  assert.equal((await put(uid, 5, 'x')).status, 400);
  assert.equal((await upload(uid, 'dal-pc.mp4')).json.imported, true);
  assert.equal((await upload(uid, 'dal-pc.mp4')).json.already, true);
  assert.equal((await upload(uid, 'script.sh')).status, 400);
  assert.deepEqual(fs.readdirSync(path.join(s.data, 'import-tmp')), []);
  const up = (await s.call('GET', '/api/events?limit=50', s.cookie)).json.events.find((e) => e.meta?.importName === 'dal-pc.mp4');
  assert.ok(up && up.clip && up.snapshot);

  // cambio telecamera: solo per i video importati; telecamera inesistente rifiutata; senza modelli l'analisi intera dà un errore chiaro
  const ids = ev.map((e) => e.id);
  assert.equal((await g('/api/events/set-camera', { ids, camId: 'cam_inesistente' })).status, 404);
  assert.equal((await g('/api/events/set-camera', { ids: [] })).status, 400);
  assert.equal((await g('/api/events/set-camera', { ids })).json.changed, 2);
  assert.equal((await g('/api/events/analyze-video', { ids })).status, 409);
});
