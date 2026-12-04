import test from 'node:test';
import assert from 'node:assert/strict';
import { recordDecision, cleanSkipKinds } from '../lib/record-policy.js';

test('campanello senza movimenti: registra persone, animali e veicoli', () => {
  const cam = { skipKinds: ['motion'] };
  for (const k of ['person', 'pet', 'vehicle', 'visitor', 'fire']) assert.equal(recordDecision(cam, k, true), 'store', k);
  assert.equal(recordDecision(cam, 'motion', false), 'skip');
  assert.equal(recordDecision(cam, 'motion', true), 'review'); // l'analisi può ancora riconoscerlo
  assert.equal(recordDecision({ skipKinds: ['motion', 'person', 'pet', 'vehicle'] }, 'motion', true), 'skip');
  assert.deepEqual(cleanSkipKinds(['motion', 'fire', 'x']), ['motion']);
});
