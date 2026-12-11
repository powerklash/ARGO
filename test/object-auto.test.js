import test from 'node:test';
import assert from 'node:assert/strict';
import { objectAutoAccepts } from '../lib/face-match.js';

test('auto recognition for pets and vehicles: only slightly below the threshold and not ambiguous', () => {
  const thr = 0.82;
  assert.equal(objectAutoAccepts({ auto: true, personId: 1, sim: 0.80, rivalSim: -1 }, thr), true);
  assert.equal(objectAutoAccepts({ auto: true, personId: 1, sim: 0.78, rivalSim: -1 }, thr), false); // too far below
  assert.equal(objectAutoAccepts({ auto: false, personId: 1, sim: 0.80, rivalSim: -1 }, thr), false); // option off
  assert.equal(objectAutoAccepts({ auto: true, personId: 1, sim: 0.80, rivalSim: 0.79 }, thr), false); // a named rival is as close
  assert.equal(objectAutoAccepts({ auto: true, personId: 1, sim: 0.82, rivalSim: 0.70 }, thr), true);
});
