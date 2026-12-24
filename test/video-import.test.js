// Importazione di video da un disco esterno (server vero, cartelle temporanee): solo amministratore, solo cartelle sotto le
// radici consentite, ogni video diventa un evento (con immagine e anteprima), niente doppioni, i file di partenza restano.
import './support/no-go2rtc.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.DATA_DIR ||= fs.mkdtempSync(path.join(os.tmpdir(), 'argo-vi-unit-'));
const { dateFromName } = await import('../lib/video-import.js');

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 10400 + Math.floor(Math.random() * 300) * 2;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

function makeVideo(file, extra = []) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=3', '-pix_fmt', 'yuv420p', ...extra, file]);
  assert.equal(r.status, 0, String(r.stderr));
}

test('data dal nome del file: letta nel fuso indicato, anche con l\'ora legale', () => {
  assert.equal(dateFromName('20240301081805.mp4', 'Europe/Rome'), Date.UTC(2024, 2, 1, 7, 18, 5));  // CET, UTC+1
  assert.equal(dateFromName('VID_20240701_120000.mp4', 'Europe/Rome'), Date.UTC(2024, 6, 1, 10, 0, 0)); // CEST, UTC+2
  assert.equal(dateFromName('2024-03-01_08-18-05.mkv', 'UTC'), Date.UTC(2024, 2, 1, 8, 18, 5));
  assert.equal(dateFromName('20240331023000.mp4', 'Europe/Rome') > 0, true);                          // ora inesistente (cambio ora): non si rompe
  assert.equal(dateFromName('20240301081805.mp4', 'Non/Esiste'), new Date(2024, 2, 1, 8, 18, 5).getTime()); // fuso non valido: ora del computer
  assert.equal(dateFromName('20240231081805.mp4', 'UTC'), 0);                                         // 31 febbraio
  assert.equal(dateFromName('IMG_1234.mp4', 'UTC'), 0);
});

async function start() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'argo-imp-'))); // on macOS the temp folder is behind a symlink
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

  // lo stesso file in un'altra cartella o su un altro disco è un doppione: non si importa e finisce nel report
  fs.mkdirSync(path.join(s.disk, 'copia'));
  fs.copyFileSync(path.join(s.disk, 'a.mp4'), path.join(s.disk, 'copia', 'a.mp4'));
  const mt = fs.statSync(path.join(s.disk, 'a.mp4')).mtime;
  fs.utimesSync(path.join(s.disk, 'copia', 'a.mp4'), mt, mt);
  const pv3 = (await g('/api/admin/import/preview', { dir: s.disk })).json;
  assert.equal(pv3.already, 3); assert.equal(pv3.toImport, 1);
  assert.equal((await g('/api/admin/import/start', { dir: s.disk })).status, 200);
  for (let i = 0; i < 150; i++) { last = (await s.call('GET', '/api/admin/import/status', s.cookie)).json; if (!last.running) break; await sleep(400); }
  assert.equal(last.imported, 0); assert.equal(last.failed, 1); assert.equal(last.skipped, 3); assert.equal(last.duplicatesTotal, 3);
  assert.deepEqual(last.duplicates.map((d) => [d.path, d.reason]).sort(), [['a.mp4', 'imported'], ['copia/a.mp4', 'imported'], ['sub/b.mkv', 'imported']]);
  const dupA = last.duplicates.find((d) => d.path === 'a.mp4');
  assert.equal(dupA.eventTs, Date.UTC(2024, 4, 6, 10, 11, 12)); // il report dice con che data sta il video già importato
  assert.ok(dupA.eventId);
  fs.rmSync(path.join(s.disk, 'copia'), { recursive: true });

  // il Registro e la ricerca per data li trovano
  const j = (await s.call('GET', '/api/journal', s.cookie)).json.items.filter((i) => i.t === 'event');
  assert.equal(j.length, 2);
  const q = (await s.call('GET', `/api/events?from=${Date.UTC(2024, 4, 6)}&to=${Date.UTC(2024, 4, 7)}`, s.cookie)).json.events;
  assert.equal(q.length, 1);

  // cambio telecamera: solo per i video importati; telecamera inesistente rifiutata; senza modelli l'analisi intera dà un errore chiaro
  const ids = ev.map((e) => e.id);
  assert.equal((await g('/api/events/set-camera', { ids, camId: 'cam_inesistente' })).status, 404);
  assert.equal((await g('/api/events/set-camera', { ids: [] })).status, 400);
  assert.equal((await g('/api/events/set-camera', { ids })).json.changed, 2);
  assert.equal((await g('/api/events/analyze-video', { ids })).status, 409);

  // caricamento dal browser (trascinando i file): importato, poi "già importato"; nomi e tipi non validi rifiutati
  const up = (name, body, extra = {}) => fetch(`${B}/api/admin/import/upload`, { method: 'POST', headers: { Origin: B, Cookie: s.cookie, 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name), 'X-File-Modified': '1700000000000', ...extra }, body });
  const bytes = fs.readFileSync(path.join(s.disk, 'a.mp4'));
  const u1 = await up('prova.mp4', bytes);
  assert.equal(u1.status, 200); assert.equal((await u1.json()).status, 'imported');
  assert.equal((await (await up('prova.mp4', bytes)).json()).status, 'duplicate');
  const same = await up('a.mp4', bytes, { 'X-File-Modified': String(Math.round(fs.statSync(path.join(s.disk, 'a.mp4')).mtimeMs)) }); // già importato dal disco
  assert.equal((await same.json()).status, 'duplicate');
  assert.equal((await up('../x.mp4', bytes)).status, 400);
  assert.equal((await up('note.txt', bytes)).status, 400);
  assert.equal((await up('rotto.mp4', Buffer.from('non è un video'))).status, 400);
  assert.equal((await fetch(`${B}/api/admin/import/upload`, { method: 'POST', headers: { Origin: B, 'X-File-Name': 'a.mp4' }, body: bytes })).status, 401);
  assert.deepEqual(fs.existsSync(path.join(s.data, 'import-tmp')) ? fs.readdirSync(path.join(s.data, 'import-tmp')) : [], []); // niente resti

  // la data si ricava anche dal nome del file; in Timeline l'amministratore vede i video senza telecamera
  const named = await up('VID_20240301_081805.mkv', fs.readFileSync(path.join(s.disk, 'sub', 'b.mkv')));
  assert.equal((await named.json()).status, 'imported');
  const want = new Date(2024, 2, 1, 8, 18, 5).getTime();
  const all = (await s.call('GET', '/api/events?limit=50', s.cookie)).json.events;
  const ne = all.find((e) => e.meta?.importName === 'VID_20240301_081805.mkv');
  assert.equal(ne.ts, want);
  const tl = (await s.call('GET', `/api/events/timeline?from=${want - 1000}&to=${want + 1000}`, s.cookie)).json.clips;
  assert.equal(tl.length, 1);
  // rimette la data dal nome ai video già importati con la data del file
  const old = all.find((e) => e.meta?.importName === 'b.mkv');
  assert.equal((await g('/api/events/redate-imported', { ids: [old.id, ne.id] })).json.changed, 0); // b.mkv non ha data nel nome

  // correzione delle date nel fuso del browser: un video preso come UTC si sposta all'ora italiana
  const utc = await up('20240302081805.mkv', fs.readFileSync(path.join(s.disk, 'sub', 'b.mkv')), { 'X-Time-Zone': 'UTC' });
  assert.equal((await utc.json()).status, 'imported');
  const e1 = (await s.call('GET', '/api/events?limit=50', s.cookie)).json.events.find((e) => e.meta?.importName === '20240302081805.mkv');
  assert.equal(e1.ts, Date.UTC(2024, 2, 2, 8, 18, 5));
  const rd = (await g('/api/events/redate-imported', { ids: [e1.id], tz: 'Europe/Rome' })).json;
  assert.equal(rd.changed, 1);
  assert.deepEqual(rd.events.map((x) => [x.id, x.ts]), [[e1.id, Date.UTC(2024, 2, 2, 7, 18, 5)]]);
  const e2 = (await s.call('GET', `/api/events/${e1.id}`, s.cookie)).json;
  assert.equal(e2.ts, Date.UTC(2024, 2, 2, 7, 18, 5));
  assert.ok(e2.meta.hubEnd > e2.ts);

  // controllo dei video scelti sul computer: solo nome, dimensione e data; i già importati si riconoscono, i nuovi no
  const ck = (await g('/api/admin/import/check-files', { files: [
    { name: 'a.mp4', size: fs.statSync(path.join(s.disk, 'a.mp4')).size, modified: Math.round(fs.statSync(path.join(s.disk, 'a.mp4')).mtimeMs), path: 'cartella/a.mp4' },
    { name: 'nuovo.mp4', size: 123, modified: 1700000000000, path: 'cartella/nuovo.mp4' },
    { name: 'nuovo.mp4', size: 123, modified: 1700000000000, path: 'altra/nuovo.mp4' },
    { name: 'note.txt', size: 1, modified: 1 },
  ] })).json;
  assert.equal(ck.found, 3); assert.deepEqual(ck.fresh, [1]); assert.equal(ck.duplicatesTotal, 2);
  assert.deepEqual(ck.duplicates.map((d) => [d.path, d.reason]), [['cartella/a.mp4', 'imported'], ['altra/nuovo.mp4', 'repeated']]);

  // l'archivio di Argo (cartella locale) non si può importare: i suoi video sono già in Argo
  const arch = path.join(path.dirname(s.disk), 'arch');
  fs.mkdirSync(path.join(arch, 'cam-app', '2024-04-04'), { recursive: true });
  makeVideo(path.join(arch, 'cam-app', '2024-04-04', 'cam_0000c0de_125529_motion.mp4'));
  makeVideo(path.join(arch, 'altro.mp4'));
  const put = await s.call('PUT', '/api/admin/archive', s.cookie, { driver: 'folder', target: arch, dir: 'cam-app', enabled: false });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  // tutto il percorso scelto per l'archivio è escluso: non si sfoglia, non si controlla, non è tra i luoghi
  assert.equal((await g(`/api/admin/import/browse?path=${encodeURIComponent(arch)}`)).status, 400);
  assert.equal((await g(`/api/admin/import/browse?path=${encodeURIComponent(path.join(arch, 'cam-app'))}`)).status, 400);
  assert.equal((await g('/api/admin/import/preview', { dir: arch })).status, 400);
  assert.equal((await g('/api/admin/import/start', { dir: path.join(arch, 'cam-app', '2024-04-04') })).status, 400);
  assert.ok(!(await g('/api/admin/import/places')).json.places.some((p) => p.path === arch));
  assert.equal((await s.call('PUT', '/api/admin/archive', s.cookie, { driver: 'folder', target: arch, dir: 'cam-app/../x', enabled: false })).status, 400);

  // con l'archivio attivo, un video importato più vecchio di "archivia dopo N giorni" passa subito in archivio, a analisi finita
  assert.equal((await s.call('PUT', '/api/admin/archive', s.cookie, { driver: 'folder', target: arch, dir: 'cam-app', enabled: true, afterDays: 1 })).status, 200);
  assert.equal((await s.call('POST', '/api/admin/archive/test', s.cookie)).status, 200); // crea il marcatore della cartella
  const old2 = await up('archiviami.mp4', bytes, { 'X-File-Modified': '1600000000000' });
  assert.equal((await old2.json()).status, 'imported');
  let moved;
  for (let i = 0; i < 100; i++) {
    moved = (await s.call('GET', '/api/events?limit=200', s.cookie)).json.events.find((e) => e.meta?.importName === 'archiviami.mp4');
    if (moved?.archived) break;
    await sleep(300);
  }
  assert.ok(moved?.archived, 'il video importato vecchio non è andato in archivio');
  assert.ok(fs.existsSync(path.join(arch, 'cam-app', moved.clip)));
  assert.ok(!fs.existsSync(path.join(s.data, 'events', moved.clip))); // tolto dal CT
});
