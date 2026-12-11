// Read-only diagnostic of "Check faces": for the named people given as arguments, each face's similarity to its own cleaned
// profile (core) and to the closest other person's core, and whether "Check faces" would flag it.
// Usage on the server: DATA_DIR=/var/lib/cam-app node tools/face-centroids.mjs Name1 Name2   (no name = everybody)
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { personCore, coreSim, CENTROID_MARGIN, CENTROID_ISOLATED } from '../lib/face-match.js';
const DATA = process.env.DATA_DIR || '/var/lib/cam-app';
const db = new DatabaseSync(path.join(DATA, 'cam-app.db'), { readOnly: true });
const vec = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const persons = db.prepare('SELECT id, name FROM persons WHERE species IS NULL AND name IS NOT NULL').all();
const pName = new Map(persons.map((p) => [p.id, p.name]));
const faces = db.prepare('SELECT f.id, f.person_id pid, f.event_id eid, f.ts, e.cam_name cam, f.embedding FROM faces f LEFT JOIN events e ON e.id=f.event_id').all()
  .filter((f) => pName.has(f.pid)).map((f) => ({ ...f, embedding: vec(f.embedding) }));
const by = new Map(); for (const f of faces) (by.get(f.pid) ?? by.set(f.pid, []).get(f.pid)).push(f);
const cores = new Map([...by].filter(([, l]) => l.length >= 3).map(([pid, l]) => [pid, personCore(l)]));
const want = process.argv.slice(2).map((s) => s.toLowerCase());
let flaggedAll = 0;
for (const [pid, list] of by) {
  const name = pName.get(pid); if (want.length && !want.includes(name.toLowerCase())) continue;
  const core = cores.get(pid);
  const rows = list.map((f) => {
    const own = core ? coreSim(f, core) : -1;
    let ob = { s: -1, n: '' }; for (const [q, c] of cores) if (q !== pid) { const s = coreSim(f, c); if (s > ob.s) ob = { s, n: pName.get(q) }; }
    const flag = core && core.size >= 3 ? (ob.s > own + CENTROID_MARGIN ? 'other' : own < CENTROID_ISOLATED ? 'isolated' : '') : '';
    return { f, own, ob, flag };
  }).sort((a, b) => (a.own - a.ob.s) - (b.own - b.ob.s));
  const n = rows.filter((r) => r.flag).length; flaggedAll += n;
  console.log(`\n=== ${name} (#${pid}) faces ${list.length}, core ${core?.size ?? '-'}, would flag ${n}`);
  for (const r of rows) console.log(`face ${r.f.id} ev ${r.f.eid} ${new Date(r.f.ts).toISOString().slice(0, 10)} ${r.f.cam ?? '-'} | own ${r.own.toFixed(2)} | other ${r.ob.s.toFixed(2)} (${r.ob.n}) | ${r.flag}`);
}
console.log(`\nTotal would flag: ${flaggedAll}`);
