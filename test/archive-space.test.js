// Archivio di rete degli eventi: dischi che il CT vede montati e spazio della destinazione (cartella).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-arcspace-'));
process.env.DATA_DIR = data;
const archive = await import('../lib/archive.js');

test('cartella di archivio: spazio libero e totale, e avviso se sta sullo stesso disco dei dati', () => {
  assert.equal(archive.destinationSpace(), null);                       // archivio non configurato
  assert.equal(archive.usage().archiveDisk, null);

  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-arcdest-'));
  try {
    archive.setConfig({ driver: 'folder', target, dir: 'cam-app', enabled: false });
    const d = archive.destinationSpace();
    assert.equal(d.path, target);
    assert.ok(d.total > 0 && d.free > 0 && d.free <= d.total, JSON.stringify(d));
    assert.equal(typeof d.separate, 'boolean');
    const u = archive.usage();
    // lo spazio libero cambia fra le due letture se altre prove scrivono sul disco nel frattempo: si confronta con tolleranza
    assert.deepEqual({ ...u.archiveDisk, free: 0 }, { ...d, free: 0 });
    assert.ok(Math.abs(u.archiveDisk.free - d.free) < 1024 ** 3, 'spazio libero cambiato troppo fra le due letture');
    assert.ok(u.archiveDaysLeft === null || u.archiveDaysLeft >= 0);

    archive.setConfig({ driver: 'folder', target: path.join(target, 'non-esiste'), dir: 'cam-app' });
    assert.equal(archive.destinationSpace().missing, true);            // disco non collegato: nessuno spazio inventato
    assert.equal(archive.usage().archiveDaysLeft, null);

    archive.setConfig({ driver: 'webdav', target: 'https://nas.local/webdav', dir: 'cam-app' });
    assert.equal(archive.destinationSpace(), null);                    // SMB e WebDAV non dicono lo spazio
  } finally { fs.rmSync(target, { recursive: true, force: true }); }
});

test('dischi rilevati: solo file system veri, mai il disco di sistema né quello dei dati', () => {
  const list = archive.mounts();
  assert.ok(Array.isArray(list));
  for (const m of list) {
    assert.ok(path.isAbsolute(m.path) && m.path !== '/', m.path);
    assert.ok(!/^\/(proc|sys|dev|run|etc|boot|usr)(\/|$)/.test(m.path), m.path);
    assert.ok(!/^(proc|sysfs|tmpfs|devtmpfs|cgroup2?|overlay)$/.test(m.type), m.type);
    assert.ok(m.total >= m.free && m.free >= 0, JSON.stringify(m));
    assert.ok(!(path.resolve(data) === m.path || path.resolve(data).startsWith(m.path + path.sep)), `contiene i dati: ${m.path}`);
  }
  assert.equal(new Set(list.map((m) => m.path)).size, list.length);
});
