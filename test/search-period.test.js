// Ricerca eventi: anno da solo, mese e anno, solo il mese.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-sp-'));
const search = await import('../lib/search.js');
const p = (text) => search.parse(text, { cameras: [], usePersons: false }).filter;

test('anno e mese nella ricerca', () => {
  let f = p('2024');
  assert.equal(f.from, new Date(2024, 0, 1).getTime()); assert.equal(f.to, new Date(2025, 0, 1).getTime());
  f = p('marzo 2024');
  assert.equal(f.from, new Date(2024, 2, 1).getTime()); assert.equal(f.to, new Date(2024, 3, 1).getTime());
  f = p('03/2024');
  assert.equal(f.from, new Date(2024, 2, 1).getTime());
  f = p('2024-03');
  assert.equal(f.to, new Date(2024, 3, 1).getTime());
  f = p('persone 2024');
  assert.equal(f.from, new Date(2024, 0, 1).getTime());
  assert.ok(f.kinds.includes('person'));
  // il giorno intero resta com'era
  f = p('15 marzo 2024');
  assert.equal(f.from, new Date(2024, 2, 15).getTime()); assert.equal(f.to, new Date(2024, 2, 16).getTime());
  f = p('25/07/2024');
  assert.equal(f.from, new Date(2024, 6, 25).getTime());
  // solo il mese: l'ultimo passato
  f = p('gennaio');
  assert.ok(f.from <= Date.now() && f.to > f.from);
});
