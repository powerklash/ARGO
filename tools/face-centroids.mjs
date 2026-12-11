// Read-only diagnostic: for the named people given as arguments, how close each face is to the centroid of the person's other faces and to the closest other person's centroid.
// Usage on the server: DATA_DIR=/var/lib/cam-app node tools/face-centroids.mjs Name1 Name2
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
const DATA = process.env.DATA_DIR || '/var/lib/cam-app';
const db = new DatabaseSync(path.join(DATA, 'cam-app.db'), { readOnly: true });
const vec = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const norm = (v) => { const n = Math.sqrt(dot(v, v)) || 1; return v.map((x) => x / n); };
const centroid = (vs) => { const c = new Float32Array(vs[0].length); for (const v of vs) for (let i = 0; i < c.length; i++) c[i] += v[i]; return norm(c); };
const persons = db.prepare('SELECT id, name, species FROM persons WHERE species IS NULL AND name IS NOT NULL').all();
const pName = new Map(persons.map((p) => [p.id, p.name]));
const faces = db.prepare('SELECT f.id, f.person_id pid, f.event_id eid, f.ts, e.cam_name cam FROM faces f LEFT JOIN events e ON e.id=f.event_id').all();
const emb = new Map(db.prepare('SELECT id, embedding FROM faces').all().map((r) => [r.id, vec(r.embedding)]));
const by = new Map(); for (const f of faces) if (pName.has(f.pid)) (by.get(f.pid) ?? by.set(f.pid, []).get(f.pid)).push({ ...f, v: emb.get(f.id) });
const cents = new Map([...by].map(([pid, l]) => [pid, centroid(l.map((x) => x.v))]));
const want = process.argv.slice(2).map((s) => s.toLowerCase());
for (const [pid, list] of by) {
  const name = pName.get(pid); if (want.length && !want.includes(name.toLowerCase())) continue;
  console.log(`\n=== ${name} (#${pid}) volti ${list.length}`);
  const rows = list.map((f) => {
    const rest = list.filter((x) => x.id !== f.id);
    const c = rest.length ? centroid(rest.map((x) => x.v)) : null;
    const own = c ? dot(f.v, c) : -1;
    const t2 = rest.map((x) => dot(f.v, x.v)).sort((a, b) => b - a).slice(0, 2); const top2 = t2.length ? (t2[0] + (t2[1] ?? t2[0])) / 2 : -1;
    let ob = { s: -1, n: '' }; for (const [q, cq] of cents) if (q !== pid) { const s = dot(f.v, cq); if (s > ob.s) ob = { s, n: pName.get(q) }; }
    return { id: f.id, ev: f.eid, cam: f.cam ?? '-', d: new Date(f.ts).toISOString().slice(0, 10), own, top2, other: ob.s, on: ob.n };
  }).sort((a, b) => (a.own - a.other) - (b.own - b.other));
  for (const r of rows) console.log(`face ${r.id} ev ${r.ev} ${r.d} ${r.cam} | centroide-proprio ${r.own.toFixed(2)} | 2migliori ${r.top2.toFixed(2)} | altro ${r.other.toFixed(2)} (${r.on}) | ${r.own - r.other < 0 ? 'PIÙ VICINO A ALTRO' : ''}`);
}
