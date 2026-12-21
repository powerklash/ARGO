// «Raggruppa simili»: raggruppamento dei soggetti senza nome e apprendimento dalle risposte dell'utente.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clusterSubjects, learnedGroupThreshold, subjectScore, GROUP_MAX_SHIFT_UP, GROUP_MAX_SHIFT_DOWN } from '../lib/face-match.js';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-groups-'));
const db = await import('../lib/db.js');
const recognition = await import('../lib/recognition.js');

const unit = (...v) => { const n = Math.hypot(...v); return Float32Array.from(v.map((x) => x / n)); };
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

test('clusterSubjects: riunisce i simili, lascia soli gli altri, rispetta i vincoli', () => {
  const v = [unit(1, 0, 0), unit(1, 0.1, 0), unit(1, 0, 0.1), unit(0, 1, 0), unit(0.1, 1, 0), unit(0, 0, 1)];
  const scores = (i, j) => dot(v[i], v[j]);
  const g = clusterSubjects(v.length, scores, 0.9);
  assert.deepEqual(g.map((x) => [...x.members].sort()), [[0, 1, 2], [3, 4]]);
  assert.ok(g[0].score >= 0.9);
  // 0 e 1 sono stati dichiarati diversi: 1 non può entrare nel gruppo di 0, nemmeno passando da 2.
  const b = clusterSubjects(v.length, scores, 0.9, (i, j) => (i === 0 && j === 1));
  assert.ok(b.every((x) => !(x.members.includes(0) && x.members.includes(1))));
  // Una soglia più alta divide.
  assert.deepEqual(clusterSubjects(v.length, scores, 0.9999), []);
});

test('subjectScore: media dei due confronti migliori', () => {
  const a = [unit(1, 0), unit(1, 1)], b = [unit(1, 0)];
  assert.ok(Math.abs(subjectScore(a, b) - (1 + Math.SQRT1_2) / 2) < 1e-6);
  assert.equal(subjectScore([unit(1, 0)], [unit(1, 0, 0)]), -1);
});

test('learnedGroupThreshold: poche risposte non spostano nulla, tante sì, dentro limiti', () => {
  const base = 0.4;
  assert.equal(learnedGroupThreshold(base, []), base);
  assert.equal(learnedGroupThreshold(base, [{ sim: 0.45, same: false }, { sim: 0.46, same: false }]), base);
  // Tre «non è lo stesso» a 0.45-0.47: la soglia sale appena sopra.
  const up = learnedGroupThreshold(base, [0.45, 0.46, 0.47].map((sim) => ({ sim, same: false })));
  assert.ok(up > 0.46 && up <= base + GROUP_MAX_SHIFT_UP);
  // Respinti a somiglianze altissime: non si va oltre il limite.
  assert.equal(learnedGroupThreshold(base, [0.9, 0.9, 0.9].map((sim) => ({ sim, same: false }))), +(base + GROUP_MAX_SHIFT_UP).toFixed(4));
  // Confermati sotto la soglia: scende, ma non oltre il limite.
  const down = learnedGroupThreshold(base, [0.37, 0.38, 0.39, 0.4].map((sim) => ({ sim, same: true })));
  assert.ok(down < base && down >= base - GROUP_MAX_SHIFT_DOWN);
  assert.equal(learnedGroupThreshold(base, [0.1, 0.1, 0.1].map((sim) => ({ sim, same: true }))), +(base - GROUP_MAX_SHIFT_DOWN).toFixed(4));
  // Se le risposte si contraddicono, vincono i «no»: non si scende sotto ciò che è stato respinto.
  const mixed = [...[0.5, 0.5, 0.5].map((sim) => ({ sim, same: false })), ...[0.37, 0.37, 0.37].map((sim) => ({ sim, same: true }))];
  assert.ok(learnedGroupThreshold(base, mixed) >= 0.5);
});

test('db: le coppie «non lo stesso» seguono l\'unione e spariscono con l\'eliminazione; le risposte restano per tipo', () => {
  const a = db.createPerson(null), b = db.createPerson(null), c = db.createPerson(null);
  db.setApart(b, c);
  db.setApart(c, a);
  assert.ok(db.apartPairs().has(`${Math.min(b, c)}:${Math.max(b, c)}`));
  db.mergePersons(b, a); // b sparisce: la coppia (b,c) diventa (a,c)
  assert.ok(!db.apartPairs().has(`${Math.min(b, c)}:${Math.max(b, c)}`));
  assert.ok(db.apartPairs().has(`${Math.min(a, c)}:${Math.max(a, c)}`));
  db.mergePersons(c, a); // unire due soggetti già «diversi» non lascia coppie con se stessi
  assert.equal([...db.apartPairs()].filter((p) => p.split(':')[0] === p.split(':')[1]).length, 0);
  db.addGroupFeedback('people', 0.5, true);
  db.addGroupFeedback('pets', 0.9, false);
  assert.deepEqual(db.groupFeedback('people'), [{ sim: 0.5, same: true }]);
  assert.deepEqual(db.groupFeedback('pets'), [{ sim: 0.9, same: false }]);
});

test('groupSimilar: propone i gruppi, indica il soggetto con nome, e dopo «non è lo stesso» non riunisce più la coppia', async () => {
  const subject = (vecs, name = null) => {
    const id = db.createPerson(name);
    for (const v of vecs) db.insertFace({ personId: id, embedding: unit(...v), ts: Date.now() });
    return id;
  };
  const a1 = subject([[1, 0, 0], [1, 0.05, 0]]), a2 = subject([[1, 0.1, 0]]);
  const b1 = subject([[0, 1, 0]]), b2 = subject([[0.05, 1, 0]]);
  const nb = subject([[0, 1, 0.1], [0, 1, 0.2]], 'Bruno');
  recognition.invalidateFaces();
  const r = await recognition.groupSimilar('people');
  const ids = r.groups.map((g) => g.members.map((m) => m.id).sort((x, y) => x - y));
  assert.deepEqual(ids.sort((x, y) => x[0] - y[0]), [[a1, a2], [b1, b2]]);
  assert.equal(r.groups.find((g) => g.members.some((m) => m.id === b1)).into?.id, nb);
  assert.equal(r.groups.find((g) => g.members.some((m) => m.id === a1)).into, null);
  // L'utente dice che a2 non è lo stesso di a1: il gruppo non si riforma e la risposta viene ricordata.
  recognition.rejectGroup('people', [a1, a2], a2);
  const r2 = await recognition.groupSimilar('people');
  assert.ok(r2.groups.every((g) => !(g.members.some((m) => m.id === a1) && g.members.some((m) => m.id === a2))));
  assert.equal(r2.learned.apart, 1);
  // Conferma di un gruppo: la somiglianza vista si ricorda come «stesso».
  recognition.confirmGroup('people', [b1, b2]);
  assert.equal(db.groupFeedback('people').filter((f) => f.same).length, 2); // una arriva dal test precedente
});

test('clusterSubjectsAsync: stesso risultato della versione sincrona, con avanzamento', async () => {
  const { clusterSubjectsAsync } = await import('../lib/face-match.js');
  const v = Array.from({ length: 30 }, (_, i) => unit(1, (i % 3) * 5, 0.01 * i));
  const sc = (i, j) => dot(v[i], v[j]);
  const steps = [];
  const a = await clusterSubjectsAsync(30, sc, 0.99, () => false, (st) => steps.push(st.left));
  assert.deepEqual(a, clusterSubjects(30, sc, 0.99));
  assert.ok(steps.length > 0 && steps.every((x, i) => i === 0 || x < steps[i - 1]));
});
