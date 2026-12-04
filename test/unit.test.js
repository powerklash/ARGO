import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// I moduli leggono la cartella dati all'import: va scelta prima.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-test-'));
const { safeRel, parseRange } = await import('../lib/http-files.js');
const db = await import('../lib/db.js');
const hazard = await import('../lib/hazard.js');
const learn = await import('../lib/hazard-learn.js');
const { remoteSession } = await import('../lib/onnx-client.js');

test('percorsi: niente risalite di cartella', () => {
  assert.equal(safeRel('2026-01-01/cam_aaaaaaaa_x.jpg'), '2026-01-01/cam_aaaaaaaa_x.jpg');
  for (const bad of ['2026-01-01/cam_aaaaaaaa_a/../../faces/x.jpg', '..\\x', '/etc/passwd', 'C:/x', 'a/./b', 'a\0b', '']) assert.equal(safeRel(bad), null, bad);
});

test('Range: fuori dal file è rifiutata, non lancia errori', () => {
  assert.equal(parseRange(undefined, 10), null);
  assert.equal(parseRange('bytes=999999-', 10), 'invalid');
  assert.equal(parseRange('bytes=5-2', 10), 'invalid');
  assert.equal(parseRange('bytes=-0', 10), 'invalid');
  assert.deepEqual(parseRange('bytes=2-4', 10), { start: 2, end: 4 });
  assert.deepEqual(parseRange('bytes=-3', 10), { start: 7, end: 9 });
  assert.deepEqual(parseRange('bytes=0-100', 10), { start: 0, end: 9 });
});

function eventWithFace(personId, ts, crop) {
  const id = db.insertEvent({ ts, camId: 'cam_aaaaaaaa', camName: 'C', kind: 'person' });
  db.insertFace({ personId, eventId: id, embedding: new Float32Array(4), crop, ts });
  db.linkSubject(id, personId);
  return id;
}

test('eliminare un evento cancella volti e miniature', () => {
  const who = db.createPerson(null, null);
  const id = eventWithFace(who, Date.now(), 'faces/a.jpg');
  assert.deepEqual(db.deleteEvent(id).crops, ['faces/a.jpg']);
  assert.equal(db.personExists(who), false); // senza nome e senza più nulla: sparisce
});

test('alla scadenza restano solo i campioni recenti di chi ha un nome', () => {
  const named = db.createPerson('Anna', null);
  const unnamed = db.createPerson(null, null);
  const old = Date.now() - 40 * 86400_000;
  for (let i = 0; i < db.NAMED_SAMPLES_KEPT + 3; i++) eventWithFace(named, old + i, `faces/n${i}.jpg`);
  eventWithFace(unnamed, old, 'faces/u.jpg');
  const { local } = db.purgeEvents(30);
  assert.equal(db.facesOfPerson(named).length, db.NAMED_SAMPLES_KEPT);
  assert.equal(db.personExists(unnamed), false);
  assert.ok(local.includes('faces/u.jpg') && local.includes('faces/n0.jpg'));
});

test('unendo due soggetti il nome non si perde', () => {
  const a = db.createPerson('Fido', 'dog');
  const b = db.createPerson(null, 'cat');
  db.mergePersons(a, b);
  assert.equal(db.personByName('Fido').id, b);
});

const flame = (k) => {
  const { W, H } = hazard;
  const b = Buffer.alloc(W * H * 3, 60);
  for (let y = 20; y < 40; y++) for (let x = 30; x < 60; x++) if ((x + y + k) % 3) b.set([240, 150, 30], (y * W + x) * 3);
  return b;
};
const firstAlert = (a, seconds) => {
  for (let i = 0; i < seconds * 2; i++) {
    const c = a.feed(flame(i), i * 0.5);
    if (c) return { at: i * 0.5, c };
  }
  return null;
};

test('una zona di falso allarme ritarda l’allerta ma non la spegne', () => {
  const cfg = { fire: true, flood: false, sensitivity: 2 };
  const before = firstAlert(hazard.makeAnalyzer(cfg), 30);
  assert.ok(before);
  learn.report('cam_x', 'fire', before.c.bbox);
  const a = hazard.makeAnalyzer(cfg);
  a.setLearn(learn.get('cam_x'));
  const after = firstAlert(a, 200);
  assert.ok(after, 'una fiamma che dura deve comunque dare l’allerta');
  assert.ok(after.at >= hazard.DOUBT_SEC.fire);
  assert.deepEqual(learn.get('cam_x', Date.now() + 200 * 86400_000).fire, { level: 0, regions: [] }); // scade
});

test('il thread di riconoscimento riporta gli errori senza fermare il processo', async () => {
  await assert.rejects(remoteSession(path.join(process.env.DATA_DIR, 'manca.onnx'), { threads: 1, options: {} }));
});

test('i guasti interni non escono nella risposta', async () => {
  const { describeError } = await import('../lib/api-errors.js');
  assert.deepEqual(describeError(new Error('Inserisci un nome')), { status: 400, message: 'Inserisci un nome', internal: false });
  const bug = describeError(new TypeError("Cannot read properties of undefined (reading 'x')"));
  assert.equal(bug.status, 500);
  assert.ok(!bug.message.includes('undefined'));
  const file = describeError(Object.assign(new Error("ENOENT: no such file, open '/var/lib/cam-app/x'"), { code: 'ENOENT', syscall: 'open', path: '/var/lib/cam-app/x' }));
  assert.equal(file.status, 500);
  assert.ok(!file.message.includes('/var'));
  assert.equal(describeError(Object.assign(new Error('SQL logic error'), { code: 'ERR_SQLITE_ERROR' })).status, 500);
  assert.equal(describeError(Object.assign(new Error('connect ECONNREFUSED 192.168.1.30:80'), { code: 'ECONNREFUSED', syscall: 'connect' })).status, 502);
});
