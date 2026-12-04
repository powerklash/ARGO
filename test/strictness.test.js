import test from 'node:test';
import assert from 'node:assert/strict';
import { vehicleVisible, animalVisible, faceVisible } from '../lib/strictness.js';

const size = { w: 1280, h: 720 };

test('una ruota al bordo non è un veicolo dal livello 3; un’auto intera sì', () => {
  const wheel = { cls: 'car', score: 0.66, x: 0, y: 500, w: 180, h: 200 };
  const car = { cls: 'car', score: 0.85, x: 400, y: 250, w: 450, h: 250 };
  const cut = { cls: 'car', score: 0.85, x: 0, y: 250, w: 500, h: 280 };
  assert.equal(vehicleVisible(wheel, size, 1), true);
  assert.equal(vehicleVisible(wheel, size, 3), false);
  for (const level of [1, 3, 5]) assert.equal(vehicleVisible(car, size, level), true);
  assert.equal(vehicleVisible(cut, size, 3), true); // tagliata ma in gran parte visibile
  assert.equal(vehicleVisible(cut, size, 5), false);
});

test('animali e volti: più alto il livello, più devono essere evidenti', () => {
  const small = { score: 0.5, x: 100, y: 100, w: 50, h: 50 };
  assert.equal(animalVisible(small, size, 1), true);
  assert.equal(animalVisible(small, size, 5), false);
  assert.equal(faceVisible({ w: 30, score: 0.9 }, 2), true);
  assert.equal(faceVisible({ w: 30, score: 0.9 }, 4), false);
});
