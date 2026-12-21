import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutTracks, tickStep, ticks, activeAt, nextStart } from '../public/timeline-layout.js';

const clip = (id, camId, sec, dur) => ({ id, camId, camName: camId, ts: sec * 1000, dur });

test('filmati sovrapposti della stessa telecamera vanno su righe distinte', () => {
  const tracks = layoutTracks([clip(3, 'B', 5, 10), clip(1, 'A', 0, 10), clip(2, 'A', 4, 10), clip(4, 'A', 20, 5)]);
  assert.deepEqual(tracks.map((t) => t.camId), ['A', 'B']);
  assert.deepEqual(tracks[0].rows.map((r) => r.map((c) => c.id)), [[1, 4], [2]]);
  // con una larghezza minima, anche due filmati vicini non si coprono
  assert.equal(layoutTracks([clip(1, 'A', 0, 1), clip(2, 'A', 2, 1)], 5000)[0].rows.length, 2);
});

test('le tacche hanno un passo leggibile', () => {
  const step = tickStep(1200 / 86400_000); // un giorno in 1200 pixel
  assert.ok(step * (1200 / 86400_000) >= 90);
  const list = ticks(0, 86400_000, step);
  assert.ok(list.length >= 2 && list.every((t) => t >= 0 && t <= 86400_000));
});

test('orologio: filmati in corso e salto dei vuoti', () => {
  const list = [clip(1, 'A', 0, 10), clip(2, 'B', 5, 10), clip(3, 'A', 8, 4), clip(4, 'A', 100, 5)];
  assert.deepEqual(activeAt(list, 9000).map((c) => c.id), [1, 2, 3]); // anche quelli della stessa telecamera, insieme
  assert.deepEqual(activeAt(list, 50_000), []);
  assert.equal(nextStart(list, 20_000), 100_000);
  assert.equal(nextStart(list, 200_000), null);
});