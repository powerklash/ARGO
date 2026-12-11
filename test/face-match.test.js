import test from 'node:test';
import assert from 'node:assert/strict';
import { matchPerson, AMBIGUITY_MARGIN } from '../lib/face-match.js';
import { yaw, sharpness, faceQuality, MIN_SHARPNESS } from '../lib/face-quality.js';

const unit = (...v) => { const n = Math.hypot(...v); return Float32Array.from(v.map((x) => x / n)); };

test('un solo campione anomalo non basta a portare via un volto', () => {
  const probe = unit(1, 0, 0);
  const samples = [
    { personId: 1, embedding: unit(0.2, 1, 0) }, { personId: 1, embedding: unit(0.1, 1, 0.2) }, // Anna: lontana
    { personId: 2, embedding: unit(1, 0.3, 0) }, { personId: 2, embedding: unit(1, 0.4, 0.1) }, // Bruno: vicino
    { personId: 1, embedding: unit(1, 0.05, 0) }, // un campione di Anna sbagliato, quasi identico alla sonda
  ];
  const m = matchPerson(probe, samples, 0.3);
  assert.equal(m.personId, 2);
});

test('due persone quasi ugualmente somiglianti: ambiguo; una sola sopra soglia: no', () => {
  const probe = unit(1, 0, 0);
  const near = [{ personId: 1, named: true, embedding: unit(1, 0.5, 0) }, { personId: 2, named: true, embedding: unit(1, 0, 0.5) }];
  assert.equal(matchPerson(probe, near, 0.3).ambiguous, true);
  const far = [{ personId: 1, embedding: unit(1, 0.5, 0) }, { personId: 2, embedding: unit(0, 1, 1) }];
  const m = matchPerson(probe, far, 0.3);
  assert.equal(m.ambiguous, false);
  assert.equal(m.personId, 1);
  assert.ok(AMBIGUITY_MARGIN > 0);
});

test('una rivale senza nome non rende ambiguo il volto', () => {
  const probe = unit(1, 0, 0);
  const mk = (named) => [{ personId: 1, named: true, embedding: unit(1, 0.5, 0) }, { personId: 2, named, embedding: unit(1, 0, 0.5) }];
  assert.equal(matchPerson(probe, mk(false), 0.3).ambiguous, false);
  assert.equal(matchPerson(probe, mk(true), 0.3).ambiguous, true);
  assert.equal(matchPerson(probe, mk(false), 0.3, undefined, { namedOnly: false }).ambiguous, true);
});

test('senza campioni o di lunghezza diversa: nessun candidato', () => {
  assert.equal(matchPerson(unit(1, 0), [], 0.3).personId, null);
  assert.equal(matchPerson(unit(1, 0), [{ personId: 1, embedding: unit(1, 0, 0) }], 0.3).personId, null);
});

test('qualità: di profilo e sfocato vengono scartati, di fronte e nitido no', () => {
  const front = [[38, 51], [73, 51], [56, 72], [41, 92], [70, 92]];
  const side = [[38, 51], [73, 51], [74, 72], [41, 92], [70, 92]];
  assert.ok(yaw(front) < 0.1);
  assert.ok(yaw(side) > 0.45);
  const plane = 112 * 112;
  const flat = new Float32Array(3 * plane).fill(128);
  const noisy = Float32Array.from({ length: 3 * plane }, (_, i) => ((i * 7919) % 97) * 2);
  assert.ok(sharpness(flat) < MIN_SHARPNESS);
  assert.ok(sharpness(noisy) > MIN_SHARPNESS);
  assert.equal(faceQuality(front, noisy).ok, true);
  assert.equal(faceQuality(front, flat).reason, 'blurry');
  assert.equal(faceQuality(side, noisy).reason, 'profile');
});

import { autoAccepts, AUTO_RELAX, MIN_AUTO_SAMPLES } from '../lib/face-match.js';

test('auto riconoscimento: accetta poco sotto soglia solo se la persona lo ha attivo e non è ambigua', () => {
  const probe = unit(1, 0, 0);
  const mk = (auto) => [{ personId: 1, named: true, auto, embedding: unit(1, 0.9, 0) }, { personId: 1, named: true, auto, embedding: unit(1, 0.9, 0.1) },
    { personId: 2, named: true, embedding: unit(0, 1, 1) }];
  const thr = 0.78; // il punteggio di Anna (~0.74) sta sotto la soglia, ma dentro AUTO_RELAX
  assert.equal(autoAccepts(matchPerson(probe, mk(true), thr), thr), true);
  assert.equal(autoAccepts(matchPerson(probe, mk(false), thr), thr), false);
  assert.equal(autoAccepts(matchPerson(probe, mk(true), thr + AUTO_RELAX + 0.1), thr + AUTO_RELAX + 0.1), false); // troppo sotto
  const rival = [...mk(true), { personId: 3, named: true, embedding: unit(1, 0.9, 0.05) }, { personId: 3, named: true, embedding: unit(1, 0.9, 0.08) }];
  assert.equal(autoAccepts(matchPerson(probe, rival, thr), thr), false); // rivale con nome quasi pari: ambiguo
  assert.ok(MIN_AUTO_SAMPLES >= 2);
});

import { learnsSample, SAMPLE_MARGIN } from '../lib/face-match.js';
test('persona con nome: un volto appena sopra la soglia non diventa un campione; senza nome sì', () => {
  assert.equal(learnsSample(0.4, 0.363, true), false);
  assert.equal(learnsSample(0.363 + SAMPLE_MARGIN, 0.363, true), true);
  assert.equal(learnsSample(0.4, 0.363, false), true);
});

test('un volto poco sicuro per il rilevatore non identifica', () => {
  const front = [[40, 50], [72, 50], [56, 60], [44, 80], [68, 80]];
  const noisy = new Float32Array(3 * 112 * 112).map((_, i) => (i * 7919) % 255);
  assert.equal(faceQuality(front, noisy, 0.7).reason, 'unsure');
  assert.equal(faceQuality(front, noisy, 0.95).ok, true);
});
