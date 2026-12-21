// Archivio di rete: il passaggio periodico deve spostare tutto ciò che è più vecchio della soglia.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-arcrun-'));
process.env.DATA_DIR = data;
const db = await import('../lib/db.js');
const archive = await import('../lib/archive.js');

const DAY = 86400_000;
const clipRel = (ts, n) => { const d = new Date(ts); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}/cam_0000c0de_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}_${n}.mp4`; };
function addEvent(ts, n, { file = true } = {}) {
  const clip = clipRel(ts, n);
  if (file) { fs.mkdirSync(path.dirname(path.join(db.EVENTS_DIR, clip)), { recursive: true }); fs.writeFileSync(path.join(db.EVENTS_DIR, clip), 'video'); }
  return { id: db.insertEvent({ ts, camId: 'cam_0000c0de', camName: 'x', kind: 'motion', clip, bytes: 5 }), clip };
}

test('il passaggio automatico sposta tutti i filmati più vecchi della soglia, anche dopo molti eventi senza file', async () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-arcdest-'));
  try {
    archive.setConfig({ driver: 'folder', target, dir: 'cam-app', enabled: true, afterDays: 7 });
    await archive.__test.driver().probe(); // crea il marcatore
    const now = Date.now();
    // 80 eventi vecchissimi il cui filmato non c'è più nel CT (già tolto a mano, disco cambiato…)
    for (let i = 0; i < 80; i++) addEvent(now - 400 * DAY + i * 1000, `m${i}`, { file: false });
    const old = [];
    for (let i = 0; i < 5; i++) old.push(addEvent(now - 30 * DAY + i * 1000, `o${i}`));
    const recent = addEvent(now - 2 * DAY, 'r');
    for (let pass = 0; pass < 3; pass++) await archive.run();
    for (const e of old) {
      assert.equal(db.isClipArchived(e.clip), true, `${e.clip} non archiviato`);
      assert.equal(fs.existsSync(path.join(db.EVENTS_DIR, e.clip)), false);
      assert.equal(fs.readFileSync(path.join(target, 'cam-app', e.clip), 'utf8'), 'video');
    }
    assert.equal(db.isClipArchived(recent.clip), false);                 // più recente della soglia: resta nel CT
    assert.equal(fs.existsSync(path.join(db.EVENTS_DIR, recent.clip)), true);
  } finally { fs.rmSync(target, { recursive: true, force: true }); }
});
