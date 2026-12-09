// Confronta il vecchio e il nuovo criterio di riconoscimento dei volti sui campioni già nel database (sola lettura).
// Per ogni campione di una persona con nome si toglie il campione e si chiede: a chi lo assegnerebbe il criterio?
//   node tools/face-check.mjs            (usa DATA_DIR come l'app; sul CT: DATA_DIR=/var/lib/cam-app)
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { DATA } from '../lib/paths.js';
import { matchPerson, dot } from '../lib/face-match.js';

const threshold = Number(process.argv[2]) || 0.363;
const db = new DatabaseSync(path.join(DATA, 'cam-app.db'), { readOnly: true });
const rows = db.prepare('SELECT f.id, f.person_id AS personId, f.embedding, p.name FROM faces f JOIN persons p ON p.id = f.person_id WHERE p.species IS NULL').all()
  .map((r) => ({ ...r, embedding: new Float32Array(r.embedding.buffer.slice(r.embedding.byteOffset, r.embedding.byteOffset + r.embedding.byteLength)) }));

const stats = { old: { right: 0, wrong: 0, none: 0 }, next: { right: 0, wrong: 0, none: 0, ambiguous: 0 } };
let tested = 0;
for (const probe of rows) {
  if (!probe.name) continue;
  const others = rows.filter((r) => r.id !== probe.id);
  if (!others.some((r) => r.personId === probe.personId)) continue; // l'unico campione della persona: niente da ritrovare
  tested++;
  let best = { sim: -1, personId: null };
  for (const o of others) { const sim = dot(probe.embedding, o.embedding); if (sim > best.sim) best = { sim, personId: o.personId }; }
  stats.old[best.sim < threshold ? 'none' : best.personId === probe.personId ? 'right' : 'wrong']++;
  const m = matchPerson(probe.embedding, others, threshold);
  if (m.sim < threshold) stats.next.none++;
  else if (m.ambiguous) stats.next.ambiguous++;
  else stats.next[m.personId === probe.personId ? 'right' : 'wrong']++;
}
console.log(`Campioni di persone con nome provati: ${tested} (soglia ${threshold}). Persone con nome: ${new Set(rows.filter((r) => r.name).map((r) => r.personId)).size}.`);
console.log('Criterio vecchio (campione più simile):', stats.old);
console.log('Criterio nuovo (due migliori + margine):', stats.next);
console.log('«wrong» = assegnato a un\'altra persona; «none» = sotto soglia (nascerebbe una persona nuova); «ambiguous» = proposto come suggerimento.');
