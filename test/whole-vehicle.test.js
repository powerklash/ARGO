import test from 'node:test';
import assert from 'node:assert/strict';
import { isWholeVehicle } from '../lib/strictness.js';

const size = { w: 1000, h: 500 };
test('only whole, big enough vehicles are recognised', () => {
  assert.equal(isWholeVehicle({ x: 300, y: 200, w: 250, h: 150 }, size), true);
  assert.equal(isWholeVehicle({ x: 0, y: 200, w: 250, h: 150 }, size), false);   // cut by the left edge
  assert.equal(isWholeVehicle({ x: 700, y: 400, w: 250, h: 100 }, size), false); // touches the bottom edge
  assert.equal(isWholeVehicle({ x: 300, y: 200, w: 60, h: 40 }, size), false);   // under 1% of the image
});
