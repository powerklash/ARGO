// Elenco ordinabile e "video senza eventi": movimento senza soggetti, senza i video importati da USB (salvo richiesta).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-empty-'));
const db = await import('../lib/db.js');

const mk = (ts, over = {}) => db.insertEvent({ ts, camId: 'cam_00000001', camName: 'X', kind: 'motion', clip: `c/${ts}.mp4`, ...over });

test('ordine per data e filtro dei video senza eventi', () => {
  const a = mk(1000);
  const b = mk(2000, { kind: 'person' });
  const c = mk(3000, { vehicleType: 'car' });
  const d = mk(4000, { meta: { source: 'usb-import', importKey: 'k' } });
  const e = mk(5000);
  assert.deepEqual(db.queryEvents({}).map((x) => x.id), [e, d, c, b, a]);
  assert.deepEqual(db.queryEvents({ order: 'asc' }).map((x) => x.id), [a, b, c, d, e]);
  assert.deepEqual(db.queryEvents({ empty: true }).map((x) => x.id), [e, a]);
  assert.deepEqual(db.queryEvents({ empty: true, order: 'asc' }).map((x) => x.id), [a, e]);
  assert.deepEqual(db.queryEvents({ empty: true, emptyImported: true }).map((x) => x.id), [e, d, a]);
});
