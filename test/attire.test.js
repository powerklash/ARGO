// Ricerca «costume / nudo»: parole, filtro nel database e analisi su richiesta. Il modello vero non c'è nei test
// (~90 MB): è stato misurato a mano su foto COCO, vedi la descrizione della PR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-attire-'));
const db = await import('../lib/db.js');
const search = await import('../lib/search.js');
const attire = await import('../lib/attire.js');

const event = (over) => db.insertEvent({ ts: Date.now(), camId: 'c1', camName: 'Cortile', kind: 'person', snapshot: '2026-12-01/a.jpg', meta: {}, ...over });
const meta = (id) => db.getEvent(id).meta;
const settle = async () => { while (attire.status().running) await new Promise((r) => setTimeout(r, 10)); };

test('le parole di costume e nudo valgono nelle cinque lingue, solo per chi può usarle', () => {
  for (const q of ['costume', 'nudo', 'persone in costume', 'nude', 'swimsuit', 'bikini', 'maillot', 'badehose', 'bañador', 'undressed', 'nu', 'badekleidung']) {
    const { filter, summary } = search.parse(q, { usePersons: false, attire: true });
    assert.equal(filter.attire, true, q);
    assert.equal(filter.kinds, undefined, `${q}: «persone» non deve escludere il movimento`);
    assert.deepEqual(summary.filter((c) => c.k === 'attire'), [{ k: 'attire', v: 'swim' }], q);
  }
  assert.equal(search.parse('costume', { usePersons: false }).filter.attire, undefined);
  assert.equal(search.parse('persone numerose', { usePersons: false, attire: true }).filter.attire, undefined);
});

test('il filtro tiene solo gli eventi con punteggio sopra la soglia', () => {
  const high = event({ meta: { attire: 0.9 } });
  const low = event({ meta: { attire: 0.1 } });
  const none = event({});
  const ids = db.queryEvents({ attire: true }).map((e) => e.id);
  assert.ok(ids.includes(high));
  assert.ok(!ids.includes(low) && !ids.includes(none));
});

test('nel Registro la ricerca dei costumi non porta con sé gli allarmi di sistema', () => {
  db.insertAlert({ key: 'cam-offline:c1', type: 'cam-offline', level: 'warn', camId: 'c1', camName: 'Cortile' });
  assert.ok(db.journal({ system: true }).some((i) => i.t !== 'event'));
  assert.ok(db.journal({ system: true, search: { attire: true } }).every((i) => i.t === 'event'));
});

test('l’analisi dà un punteggio agli eventi che mancano e non ripete gli altri', async () => {
  const person = event({ kind: 'person' });
  const motion = event({ kind: 'motion' });
  const car = event({ kind: 'vehicle', meta: { analysedAt: 1, objects: [{ cls: 'car', score: 0.9 }] } });
  const broken = event({ kind: 'person', snapshot: '2026-12-01/broken.jpg' });
  const asked = [];
  attire.scan({ score: async (e) => { asked.push(e.id); if (e.id === broken) throw new Error('illeggibile'); return 0.7; } });
  await settle();
  assert.ok(asked.includes(person) && asked.includes(motion));
  assert.ok(!asked.includes(car));
  assert.equal(meta(person).attire, 0.7);
  assert.equal(meta(broken).attire, undefined);
  assert.equal(attire.status().failed, 1);
  asked.length = 0;
  attire.scan({ score: async (e) => { asked.push(e.id); return 0; } });
  await settle();
  assert.deepEqual(asked, [broken]);
});

test('la probabilità di «svestito» è la somma sui testi di quel gruppo', () => {
  const dim = attire.__test.text.vectors[0].length;
  for (const [i, v] of attire.__test.text.vectors.entries()) {
    assert.equal(v.length, dim);
    const p = attire.probability(Float32Array.from(v));
    assert.ok(i < attire.__test.text.positive ? p > 0.5 : p < 0.5, `testo ${i}: ${p}`);
  }
});
