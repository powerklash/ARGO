// Timeline: each clip says whether a vehicle was recognised, so the page can hide those clips.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-tlv-'));
const db = await import('../lib/db.js');

test('timelineEvents marks clips with a vehicle (kind or recognised type)', () => {
  const ts = Date.UTC(2033, 0, 1);
  db.insertEvent({ ts: ts + 1, camId: 'cam_aaaaaaaa', camName: 'A', kind: 'person', clip: 'p.mp4' });
  db.insertEvent({ ts: ts + 2, camId: 'cam_aaaaaaaa', camName: 'A', kind: 'vehicle', clip: 'v.mp4' });
  db.insertEvent({ ts: ts + 3, camId: 'cam_aaaaaaaa', camName: 'A', kind: 'person', vehicleType: 'car', clip: 'pv.mp4' });
  const rows = db.timelineEvents(ts, ts + 10, ['cam_aaaaaaaa'], 10);
  assert.deepEqual(rows.map((r) => [r.clip, !!r.vehicle]), [['p.mp4', false], ['v.mp4', true], ['pv.mp4', true]]);
});
