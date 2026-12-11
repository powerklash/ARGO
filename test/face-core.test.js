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
