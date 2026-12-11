import test from 'node:test';
import assert from 'node:assert/strict';
import { vehicleWhole } from '../lib/strictness.js';

const size = { w: 1000, h: 600 };
test('veicolo intero: lontano dal bordo, sicuro e abbastanza grande', () => {
  assert.equal(vehicleWhole({ cls: 'car', score: 0.8, x: 200, y: 200, w: 300, h: 150 }, size), true);
});
test('veicolo tagliato dal bordo, piccolo o poco sicuro: non è intero', () => {
  assert.equal(vehicleWhole({ cls: 'car', score: 0.8, x: 0, y: 200, w: 300, h: 150 }, size), false);
  assert.equal(vehicleWhole({ cls: 'car', score: 0.8, x: 800, y: 200, w: 200, h: 150 }, size), false);
  assert.equal(vehicleWhole({ cls: 'car', score: 0.8, x: 200, y: 200, w: 40, h: 40 }, size), false);
  assert.equal(vehicleWhole({ cls: 'car', score: 0.5, x: 200, y: 200, w: 300, h: 150 }, size), false);
});
