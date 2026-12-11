import test from 'node:test';
import assert from 'node:assert/strict';
import { outliersByMajority } from '../lib/recognition.js';

const unit = (v) => { const n = Math.hypot(...v); return Float32Array.from(v.map((x) => x / n)); };
const mk = (id, personId, v) => ({ faceId: id, personId, species: 'cat', embedding: unit(v), eventId: id, name: null });
// Soggetto 1: cinque immagini vicine a [1,0,0] e una intrusa vicina a [0,1,0]; soggetto 2: quattro immagini vicine a [0,1,0].
const entries = [
  mk(1, 1, [1, 0.02, 0]), mk(2, 1, [1, 0, 0.03]), mk(3, 1, [1, 0.04, 0]), mk(4, 1, [1, 0, 0.01]), mk(5, 1, [1, 0.03, 0.02]), mk(6, 1, [0.02, 1, 0]),
  mk(11, 2, [0, 1, 0.02]), mk(12, 2, [0.02, 1, 0]), mk(13, 2, [0, 1, 0.04]), mk(14, 2, [0.01, 1, 0.01]),
];

test('l\'immagine che non somiglia alla maggioranza va nel soggetto che le somiglia', () => {
  const out = outliersByMajority(entries, 0.82);
  assert.deepEqual(out.map((o) => [o.faceId, o.to]), [[6, 2]]);
});
test('senza un soggetto che le somigli, l\'intrusa va fra quelle da riconoscere', () => {
  const alone = entries.filter((e) => e.personId === 1).map((e) => (e.faceId === 6 ? mk(6, 1, [0, 0, 1]) : e));
  const out = outliersByMajority(alone, 0.82);
  assert.deepEqual(out.map((o) => [o.faceId, o.to]), [[6, 'new']]);
});
