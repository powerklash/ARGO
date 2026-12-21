import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSlots, withRetry, MAX_CLIPS } from '../lib/clip-slots.js';

test('slots: more than two clips can run together, up to the limit', () => {
  const slots = createSlots();
  assert.ok(MAX_CLIPS > 2);
  const taken = [];
  for (let i = 0; i < MAX_CLIPS; i++) taken.push(slots.take());
  assert.ok(taken.every(Boolean));
  assert.equal(slots.take(), null);
  taken[0]();
  taken[0](); // releasing twice frees only one slot
  assert.equal(slots.running, MAX_CLIPS - 1);
  assert.ok(slots.take());
});

test('withRetry: retries once after a failure, not after a success', async () => {
  let n = 0;
  assert.equal(await withRetry(async () => ++n === 2, 1), true);
  assert.equal(n, 2);
  let m = 0;
  assert.equal(await withRetry(async () => { m++; return true; }, 1), true);
  assert.equal(m, 1);
  let k = 0;
  assert.equal(await withRetry(async () => { k++; return false; }, 1), false);
  assert.equal(k, 2);
});
