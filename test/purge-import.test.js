// La pulizia degli eventi vecchi non deve mai cancellare i video importati da un disco esterno (hanno date di anni fa).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-purge-'));
const db = await import('../lib/db.js');

test('purgeEvents salta i video importati', () => {
  const old = Date.now() - 400 * 86400_000;
  const mk = (meta) => db.insertEvent({ ts: old, camId: 'cam_00000001', camName: 'X', kind: 'motion', clip: 'a/b.mp4', meta });
  const normal = mk(null);
  const hub = mk({ source: 'reolink-hub' });
  const imported = mk({ source: 'usb-import', importKey: 'k' });
  const gone = db.purgeEvents(30, { includeArchived: true });
  assert.deepEqual(gone.local, ['a/b.mp4', 'a/b.mp4']);
  assert.ok(!db.getEvent(normal));
  assert.ok(!db.getEvent(hub));
  assert.ok(db.getEvent(imported));
});
