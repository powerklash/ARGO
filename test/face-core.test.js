import test from 'node:test';
import assert from 'node:assert/strict';
import { personCore, coreSim } from '../lib/face-match.js';

const unit = (a) => { const n = Math.hypot(...a); return Float32Array.from(a.map((x) => x / n)); };
const mk = (id, a) => ({ id, embedding: unit(a) });

test('the core of a person ignores many wrong faces that look alike', () => {
  const mine = Array.from({ length: 12 }, (_, i) => mk(i, [1, 0.05 * i, 0, 0]));
  const wrong = Array.from({ length: 4 }, (_, i) => mk(100 + i, [0.1, 0, 1, 0.02 * i])); // another person, more than a few
  const core = personCore([...mine, ...wrong]);
  assert.ok(mine.every((f) => core.ids.has(f.id)));
  assert.ok(wrong.every((f) => !core.ids.has(f.id)));
  assert.ok(coreSim(mine[0], core) > 0.9);
  assert.ok(coreSim(wrong[0], core) < 0.2);
});

import { profileOutliers } from '../lib/face-match.js';

test('a profile is judged by the majority of its images: wrong ones go to the right profile or to "to identify"', () => {
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const A = Array.from({ length: 6 }, (_, i) => ({ id: i, personId: 1, embedding: unit([1, 0.02 * i, 0, 0]) }));
  const B = Array.from({ length: 6 }, (_, i) => ({ id: 10 + i, personId: 2, embedding: unit([0, 0, 1, 0.02 * i]) }));
  const stray = { id: 99, personId: 1, embedding: unit([0.02, 0, 1, 0]) };   // a B image saved in A
  const lost = { id: 98, personId: 1, embedding: unit([0, 1, 0, 1]) };       // nobody's
  const out = profileOutliers([...A, ...B, stray, lost], dot, { margin: 0.03, floor: 0.8, isolatedBelow: 0.3 });
  const byId = Object.fromEntries(out.map((o) => [o.id, o]));
  assert.equal(byId[99].reason, 'other');
  assert.equal(byId[99].to, 2);
  assert.ok(byId[98], 'the unrelated image is flagged');
  assert.equal(byId[98].to, null);
  assert.equal(out.filter((o) => o.id < 6).length, 0, 'the good images are untouched');
});
