// "Estrai video 24 ore": i filmati di un giorno diventano un solo MP4, uno dopo l'altro in ordine di orario, anche quando
// si sovrappongono nel tempo, hanno misure diverse o uno è illeggibile. I file originali restano.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-dx-'));
const db = await import('../lib/db.js');
const dx = await import('../lib/day-export.js');
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeClip(rel, size, seconds) {
  const abs = path.join(db.EVENTS_DIR, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=10:duration=${seconds}`, '-pix_fmt', 'yuv420p', abs]);
  assert.equal(r.status, 0, String(r.stderr));
}
const duration = (file) => Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).stdout.toString());
const ev = (ts, camId, clip) => db.insertEvent({ ts, camId, camName: camId, kind: 'motion', clip });

test('clipsBetween: solo il giorno scelto, in ordine di orario', () => {
  const day = Date.UTC(2030, 0, 5);
  db.insertEvent({ ts: day + 5000, camId: 'cam_aaaaaaaa', camName: 'A', kind: 'motion', clip: 'b.mp4' });
  db.insertEvent({ ts: day + 1000, camId: 'cam_bbbbbbbb', camName: 'B', kind: 'motion', clip: 'a.mp4' });
  db.insertEvent({ ts: day - 1, camId: 'cam_aaaaaaaa', camName: 'A', kind: 'motion', clip: 'prima.mp4' });
  db.insertEvent({ ts: day + 86400_000, camId: 'cam_aaaaaaaa', camName: 'A', kind: 'motion', clip: 'dopo.mp4' });
  db.insertEvent({ ts: day + 2000, camId: 'cam_aaaaaaaa', camName: 'A', kind: 'motion' }); // senza filmato
  assert.deepEqual(db.clipsBetween(day, day + 86400_000).map((c) => c.clip), ['a.mp4', 'b.mp4']);
  assert.deepEqual(db.clipsBetween(day, day + 86400_000, ['cam_aaaaaaaa']).map((c) => c.clip), ['b.mp4']);
  assert.deepEqual(db.clipsBetween(day, day + 86400_000, []), []);
});

test('estrazione 24 ore: un solo MP4, sovrapposti in fila, illeggibili saltati', { skip: !hasFfmpeg && 'ffmpeg non installato' }, async () => {
  const day = Date.UTC(2031, 5, 1);
  makeClip('2031-06-01/cam_11111111_a.mp4', '320x240', 3);
  makeClip('2031-06-01/cam_22222222_b.mp4', '640x360', 2); // si sovrappone al primo, misure diverse
  fs.writeFileSync(path.join(db.EVENTS_DIR, '2031-06-01/cam_11111111_rotto.mp4'), 'non è un video');
  ev(day + 3_600_000, 'cam_11111111', '2031-06-01/cam_11111111_a.mp4');
  ev(day + 3_601_000, 'cam_22222222', '2031-06-01/cam_22222222_b.mp4');
  ev(day + 7_200_000, 'cam_11111111', '2031-06-01/cam_11111111_rotto.mp4');

  assert.throws(() => dx.start({ from: day, to: day + 30 * 3600_000 }), /Giorno non valido/);
  assert.throws(() => dx.start({ from: day + 86400_000 * 3, to: day + 86400_000 * 4 }), /Nessun video/);
  dx.start({ from: day, to: day + 86400_000 });
  assert.throws(() => dx.start({ from: day, to: day + 86400_000 }), /già in corso/);
  for (let i = 0; dx.status().state === 'running'; i++) { assert.ok(i < 300, 'troppo lento'); await sleep(200); }
  const s = dx.status();
  assert.equal(s.state, 'done');
  assert.equal(s.total, 3);
  assert.equal(s.skipped, 1);
  const out = dx.outputFile();
  assert.ok(out && out.endsWith('.mp4'));
  const d = duration(out);
  assert.ok(d > 4.5 && d < 5.6, `durata ${d}: deve essere la somma (3 s + 2 s), non la sovrapposizione`);
  assert.ok(fs.existsSync(path.join(db.EVENTS_DIR, '2031-06-01/cam_11111111_a.mp4')), 'gli originali restano');
  assert.equal(fs.readdirSync(dx.EXPORT_DIR).filter((f) => f.startsWith('work-')).length, 0, 'niente file temporanei');
});

test('video 24 ore temporaneo: scade dopo 24 ore e un nuovo lavoro toglie il precedente', { skip: !hasFfmpeg && 'ffmpeg non installato' }, async () => {
  const day = Date.UTC(2032, 2, 1);
  makeClip('2032-03-01/cam_33333333_a.mp4', '320x240', 1);
  ev(day + 1000, 'cam_33333333', '2032-03-01/cam_33333333_a.mp4');
  const wait = async () => { for (let i = 0; dx.status().state === 'running'; i++) { assert.ok(i < 300, 'troppo lento'); await sleep(200); } };
  dx.start({ from: day, to: day + 86400_000 });
  await wait();
  const first = dx.outputFile();
  assert.ok(first);
  const st = dx.status();
  assert.ok(Math.abs(st.expiresAt - Date.now() - dx.TTL) < 60_000, 'scade fra 24 ore');
  // un nuovo video toglie subito il precedente
  dx.start({ from: day, to: day + 86400_000 });
  assert.equal(fs.existsSync(first), false, 'il vecchio file è già stato tolto');
  assert.equal(dx.outputFile(), null);
  await wait();
  const second = dx.outputFile();
  assert.ok(second);
  // dopo 24 ore non è più scaricabile e il file sparisce
  const realNow = Date.now;
  Date.now = () => realNow() + dx.TTL + 1000;
  try { assert.equal(dx.outputFile(), null); } finally { Date.now = realNow; }
  assert.equal(fs.existsSync(second), false, 'file scaduto cancellato');
  assert.equal(dx.status().available, false);
});
