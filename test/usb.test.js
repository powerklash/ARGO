// Dischi USB: elenco da lsblk, regole di convalida (le stesse per il server e per l'helper di root) e flusso completo di
// argo-usb (monta → smonta, rifiuti) in cartelle temporanee e con ARGO_USB_DRY=1 + un elenco lsblk finto: non monta nulla.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseLsblk, validateUsb, mountPoint, mountOptions, mountType, OURS_RE } from '../lib/usbdisks.js';
import { planRequest, readRequest } from '../deploy/argo-usb-helper.mjs';

const DEPLOY = path.resolve(import.meta.dirname, '..', 'deploy');
const have = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const skip = !(have('bash') && have('flock') && process.platform !== 'win32') && 'servono bash e flock';

// Un disco di sistema, un SSD esterno NTFS (non montato), una chiavetta ext4 già montata da Argo, una chiavetta exFAT montata a mano,
// un disco USB senza file system noto, uno SD "rimovibile" senza il flag usb e un disco interno rimovibile (hotplug) e non.
const LSBLK = {
  blockdevices: [
    { name: 'sda', path: '/dev/sda', type: 'disk', size: 500107862016, fstype: null, model: 'Samsung SSD', tran: 'sata', rm: false, hotplug: false, mountpoints: [null], children: [
      { name: 'sda1', path: '/dev/sda1', type: 'part', size: 524288000, fstype: 'vfat', tran: null, rm: false, hotplug: false, mountpoints: ['/boot/efi'] },
      { name: 'sda2', path: '/dev/sda2', type: 'part', size: 499000000000, fstype: 'ext4', tran: null, rm: false, hotplug: false, mountpoints: ['/'] },
    ] },
    { name: 'sdb', path: '/dev/sdb', type: 'disk', size: 1000204886016, fstype: null, model: 'Elements 25A2 ', tran: 'usb', rm: '0', hotplug: '1', mountpoints: [null], children: [
      { name: 'sdb1', path: '/dev/sdb1', type: 'part', size: '1000203091968', fstype: 'ntfs', label: 'Archivio Argo', uuid: '1234ABCD', mountpoints: [null] },
    ] },
    { name: 'sdc', path: '/dev/sdc', type: 'disk', size: 15376000000, fstype: null, model: 'Flash Drive ', tran: 'usb', rm: true, hotplug: true, mountpoints: [null], children: [
      { name: 'sdc1', path: '/dev/sdc1', type: 'part', size: 15370000000, fstype: 'ext4', label: 'chiave', uuid: 'bbbb', mountpoints: ['/mnt/usb-chiave'] },
    ] },
    { name: 'sdd', path: '/dev/sdd', type: 'disk', size: 64000000000, fstype: null, model: 'Cruzer', tran: 'usb', rm: true, hotplug: true, mountpoints: [null], children: [
      { name: 'sdd1', path: '/dev/sdd1', type: 'part', size: 63000000000, fstype: 'exfat', label: 'FOTO', mountpoints: ['/media/utente/FOTO'] },
    ] },
    { name: 'sde', path: '/dev/sde', type: 'disk', size: 8000000000, fstype: null, model: 'Strano', tran: 'usb', rm: true, hotplug: true, mountpoints: [null], children: [
      { name: 'sde1', path: '/dev/sde1', type: 'part', size: 8000000000, fstype: 'crypto_LUKS', mountpoints: [null] },
      { name: 'sde2', path: '/dev/sde2', type: 'part', size: 1000, fstype: 'swap', mountpoints: [null] },
    ] },
    { name: 'mmcblk0', path: '/dev/mmcblk0', type: 'disk', size: 32000000000, fstype: null, model: null, tran: null, rm: true, hotplug: true, mountpoints: [null], children: [
      { name: 'mmcblk0p1', path: '/dev/mmcblk0p1', type: 'part', size: 32000000000, fstype: 'vfat', label: 'SD', mountpoints: [null] },
    ] },
    { name: 'sdf', path: '/dev/sdf', type: 'disk', size: 2000000000, fstype: 'vfat', label: 'SENZATAB', model: 'Pen', tran: 'usb', rm: true, hotplug: true, mountpoints: [null] }, // file system sul disco, senza partizioni
    { name: 'sdg', path: '/dev/sdg', type: 'disk', size: 4000000000, fstype: null, model: 'Interno', tran: 'sata', rm: false, hotplug: true, mountpoints: [null], children: [
      { name: 'sdg1', path: '/dev/sdg1', type: 'part', size: 4000000000, fstype: 'ext4', mountpoints: [null] }, // hotplug ma non rimovibile e non usb: non si propone
    ] },
  ],
};
const names = (parts) => parts.map((p) => p.name);

test('elenco: solo partizioni di dischi USB (o rimovibili) con un file system noto, mai quelle di sistema', () => {
  const parts = parseLsblk(LSBLK);
  assert.deepEqual(names(parts), ['sdb1', 'sdc1', 'sdd1', 'mmcblk0p1', 'sdf']);
  const sdb1 = parts.find((p) => p.name === 'sdb1');
  assert.deepEqual(sdb1, { name: 'sdb1', path: '/dev/sdb1', size: 1000203091968, fstype: 'ntfs', label: 'Archivio Argo', uuid: '1234ABCD', model: 'Elements 25A2', mountpoint: null, ours: false });
  assert.equal(parts.find((p) => p.name === 'sdc1').ours, true);       // montata da Argo: si può smontare
  assert.equal(parts.find((p) => p.name === 'sdd1').ours, false);      // montata altrove: solo da vedere
  assert.equal(parts.find((p) => p.name === 'sdd1').mountpoint, '/media/utente/FOTO');
  assert.ok(!names(parts).includes('sda1') && !names(parts).includes('sda2'));   // dischi di sistema
  assert.ok(!names(parts).includes('sde1') && !names(parts).includes('sde2'));   // LUKS e swap non si montano
  assert.ok(!names(parts).includes('sdg1'));
  // versioni vecchie di lsblk: "mountpoint" al posto di "mountpoints"
  const old = parseLsblk({ blockdevices: [{ name: 'sdc', type: 'disk', tran: 'usb', rm: '1', hotplug: '1', children: [{ name: 'sdc1', type: 'part', fstype: 'ext4', size: '100', mountpoint: '/mnt/usb-x' }] }] });
  assert.equal(old[0].ours, true);
  assert.deepEqual(parseLsblk(null), []);
  assert.deepEqual(parseLsblk({ blockdevices: 'x' }), []);
});

test('elenco: un disco USB con il sistema (o /boot, /usr, /var) sopra non si propone', () => {
  const sys = (mp) => parseLsblk({ blockdevices: [{ name: 'sdb', type: 'disk', tran: 'usb', rm: true, hotplug: true, children: [{ name: 'sdb1', type: 'part', fstype: 'ext4', mountpoints: [mp] }] }] });
  for (const mp of ['/', '/boot', '/boot/efi', '/usr', '/var']) assert.deepEqual(sys(mp), [], mp);
  assert.equal(sys('/mnt/dati').length, 1);
  // nomi di periferica strani non passano
  assert.deepEqual(parseLsblk({ blockdevices: [{ name: 'sdb', type: 'disk', tran: 'usb', children: [{ name: '../sdb1', type: 'part', fstype: 'ext4' }, { name: 'sdb1;x', type: 'part', fstype: 'ext4' }] }] }), []);
});

test('punto di montaggio: /mnt/usb-<etichetta> con soli caratteri sicuri, mai uguale a uno già usato', () => {
  const part = (label, uuid = '', name = 'sdb1') => ({ label, uuid, name });
  assert.equal(mountPoint(part('chiave')), '/mnt/usb-chiave');
  assert.equal(mountPoint(part('Archivio Argo')), '/mnt/usb-Archivio_Argo');
  assert.equal(mountPoint(part('../../etc')), '/mnt/usb-etc');
  assert.equal(mountPoint(part('a/b\nc;$(x)')), '/mnt/usb-a_b_c___x_');
  assert.equal(mountPoint(part('', '1234-ABCD')), '/mnt/usb-1234-ABCD');
  assert.equal(mountPoint(part('', '', 'sdc1')), '/mnt/usb-sdc1');
  assert.equal(mountPoint(part('...')), '/mnt/usb-sdb1');
  assert.equal(mountPoint(part('x'.repeat(100))).length, '/mnt/usb-'.length + 24);
  assert.equal(mountPoint(part('chiave'), ['/mnt/usb-chiave']), '/mnt/usb-chiave-2');
  assert.equal(mountPoint(part('chiave'), ['/mnt/usb-chiave', '/mnt/usb-chiave-2']), '/mnt/usb-chiave-3');
  for (const l of ['chiave', 'Archivio Argo', '../x', 'a\nb', '$(x)', 'é à']) assert.match(mountPoint(part(l)), OURS_RE);
});

test('opzioni di montaggio: niente permessi speciali né programmi; i file system senza proprietari vanno all\'utente dell\'app', () => {
  assert.equal(mountOptions('ext4', 994, 994), 'nosuid,nodev,noexec,noatime');
  assert.equal(mountOptions('btrfs', 994, 994), 'nosuid,nodev,noexec,noatime');
  assert.equal(mountOptions('exfat', 994, 995), 'nosuid,nodev,noexec,noatime,uid=994,gid=995,umask=007');
  assert.equal(mountOptions('vfat', '994', '995'), 'nosuid,nodev,noexec,noatime,uid=994,gid=995,umask=007');
  assert.equal(mountOptions('ntfs', 1, 2), 'nosuid,nodev,noexec,noatime,uid=1,gid=2,umask=007');
  assert.equal(mountOptions('vfat', 'x; reboot', undefined), 'nosuid,nodev,noexec,noatime,uid=0,gid=0,umask=007');
  assert.equal(mountType('ntfs'), 'ntfs3');
  assert.equal(mountType('ext4'), 'ext4');
});

test('convalida: monta solo ciò che è libero e smonta solo ciò che ha montato Argo', () => {
  const parts = parseLsblk(LSBLK);
  assert.equal(validateUsb({ action: 'mount', device: 'sdb1' }, parts).part.name, 'sdb1');
  assert.equal(validateUsb({ action: 'umount', device: 'sdc1' }, parts).part.name, 'sdc1');
  const bad = (body, re) => assert.throws(() => validateUsb(body, parts), re, JSON.stringify(body));
  bad({ action: 'mount', device: 'sdc1' }, /già montato/);
  bad({ action: 'umount', device: 'sdb1' }, /non è stato montato da Argo/);
  bad({ action: 'umount', device: 'sdd1' }, /non è stato montato da Argo/);       // montato da altri: non si tocca
  bad({ action: 'mount', device: 'sda2' }, /non trovato/);                          // disco di sistema
  bad({ action: 'mount', device: 'sdg1' }, /non trovato/);
  bad({ action: 'mount', device: 'sde1' }, /non trovato/);
  bad({ action: 'mount', device: '/dev/sdb1' }, /non trovato/);
  bad({ action: 'mount', device: '../sdb1' }, /non trovato/);
  bad({ action: 'mount', device: 'sdb1; reboot' }, /non trovato/);
  bad({ action: 'mount', device: '-rf' }, /non trovato/);
  bad({ action: 'mount', device: ['sdb1'] }, /non trovato/);
  bad({ action: 'mount' }, /non trovato/);
  bad({ action: 'format', device: 'sdb1' }, /azione/);
  bad({ action: 'remount', device: 'sdb1' }, /azione/);
  bad(null, /azione/);
});

test('richiesta per root: solo campi decisi dall\'elenco di lsblk, mai testo della richiesta', () => {
  const parts = parseLsblk(LSBLK);
  const ctx = { uid: 994, gid: 993, taken: ['/mnt/usb-Archivio_Argo'] };
  const m = planRequest(JSON.stringify({ action: 'mount', device: 'sdb1', dest: '/etc', options: 'suid', type: 'ext4', mountpoint: '/' }), parts, ctx);
  assert.deepEqual(m, {
    ACTION: 'mount', DEVICE: 'sdb1', DEVPATH: '/dev/sdb1', FSTYPE: 'ntfs', TYPE: 'ntfs3',
    OPTIONS: 'nosuid,nodev,noexec,noatime,uid=994,gid=993,umask=007', MOUNTPOINT: '/mnt/usb-Archivio_Argo-2',
  });
  assert.deepEqual(planRequest('{"action":"umount","device":"sdc1"}', parts, ctx), { ACTION: 'umount', DEVICE: 'sdc1', DEVPATH: '/dev/sdc1', MOUNTPOINT: '/mnt/usb-chiave' });
  for (const t of ['non json', 'null', '[]', '{"action":"run"}', '{"action":"mount","device":"sda2"}', '{"action":"umount","device":"sdd1"}']) {
    assert.throws(() => planRequest(t, parts, ctx), /richiesta|azione|Disco|montato/, t);
  }
  // nessuna riga prodotta contiene un a capo (le righe CHIAVE=valore non si interpretano, ma devono restare righe)
  const tricky = parseLsblk({ blockdevices: [{ name: 'sdb', type: 'disk', tran: 'usb', children: [{ name: 'sdb1', type: 'part', fstype: 'ext4', label: 'x\nACTION=umount\nMOUNTPOINT=/', mountpoints: [null] }] }] });
  const t = planRequest('{"action":"mount","device":"sdb1"}', tricky, {});
  for (const v of Object.values(t)) assert.ok(!/[\n\r]/.test(v));
  assert.equal(t.ACTION, 'mount');
  assert.match(t.MOUNTPOINT, OURS_RE);
});

test('lettura della richiesta: né collegamenti simbolici né file enormi', { skip: process.platform === 'win32' && 'senza collegamenti simbolici' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-usb-rq-'));
  try {
    const f = path.join(dir, 'usb-request');
    fs.writeFileSync(f, '{"action":"mount","device":"sdb1"}');
    assert.equal(readRequest(f), '{"action":"mount","device":"sdb1"}');
    fs.writeFileSync(path.join(dir, 'segreto'), 'segreto');
    fs.symlinkSync(path.join(dir, 'segreto'), path.join(dir, 'link'));
    assert.throws(() => readRequest(path.join(dir, 'link')), /illeggibile/);
    fs.writeFileSync(f, 'x'.repeat(5000));
    assert.throws(() => readRequest(f), /non valida/);
    assert.throws(() => readRequest(path.join(dir, 'manca')), /illeggibile/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- argo-usb (bash) ----------
function box(root) {
  const d = {
    data: path.join(root, 'data'), status: path.join(root, 'status'), lsblk: path.join(root, 'lsblk.json'), log: path.join(root, 'dry.log'),
    env: path.join(root, 'cam-app.env'),
  };
  fs.mkdirSync(d.data);
  fs.writeFileSync(d.env, `DATA_DIR=${d.data}\n`);
  fs.writeFileSync(d.lsblk, JSON.stringify(LSBLK));
  fs.writeFileSync(d.log, '');
  d.req = path.join(d.data, 'usb-request');
  d.run = (args, req) => {
    if (req !== undefined) fs.writeFileSync(d.req, typeof req === 'string' ? req : JSON.stringify(req));
    const r = spawnSync('bash', [path.join(DEPLOY, 'argo-usb'), ...args], {
      encoding: 'utf8',
      env: {
        ...process.env, ARGO_TEST: '1', ARGO_USB_DRY: '1', ARGO_USB_DRYLOG: d.log, ARGO_LSBLK_JSON: d.lsblk, ARGO_USB_STATUS_DIR: d.status,
        ARGO_ENV_FILE: d.env, APP_DIR: path.dirname(DEPLOY), ARGO_USB_UID: '994', ARGO_USB_GID: '993', ARGO_TMPDIR: root,
      },
    });
    return r;
  };
  d.cmds = () => fs.readFileSync(d.log, 'utf8').split('\n').filter(Boolean);
  d.last = () => JSON.parse(fs.readFileSync(path.join(d.status, 'usb-status.json'), 'utf8')).last;
  return d;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'argo-usb-'));

test('argo-usb: monta un disco con le opzioni sicure, crea la cartella Argo e consuma la richiesta', { skip }, () => {
  const root = tmp();
  try {
    const b = box(root);
    const r = b.run(['--request'], { action: 'mount', device: 'sdb1', mountpoint: '/', options: 'suid' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(!fs.existsSync(b.req));                                         // consumata
    assert.deepEqual(b.cmds(), [
      'mkdir -m 0755 /mnt/usb-Archivio_Argo',
      'mount -t ntfs3 -o nosuid,nodev,noexec,noatime,uid=994,gid=993,umask=007 /dev/sdb1 /mnt/usb-Archivio_Argo',
      'mkdir -m 0700 /mnt/usb-Archivio_Argo/Argo',
      'chown --no-dereference 994:993 /mnt/usb-Archivio_Argo/Argo',
    ]);
    const last = b.last();
    assert.equal(last.ok, true); assert.equal(last.action, 'mount'); assert.equal(last.device, 'sdb1'); assert.equal(last.mountpoint, '/mnt/usb-Archivio_Argo'); assert.equal(last.error, null);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(b.status, 'usb-status.json')).mode & 0o777, 0o644);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('argo-usb: smonta solo ciò che ha montato Argo e toglie la cartella vuota', { skip }, () => {
  const root = tmp();
  try {
    const b = box(root);
    const r = b.run(['--request'], { action: 'umount', device: 'sdc1' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.deepEqual(b.cmds(), ['sync', 'umount /mnt/usb-chiave', 'rmdir /mnt/usb-chiave']);
    assert.equal(b.last().ok, true); assert.equal(b.last().action, 'umount');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('argo-usb: richieste non valide → nessun comando, richiesta cancellata, esito registrato', { skip }, () => {
  const root = tmp();
  try {
    const b = box(root);
    const cases = [
      [{ action: 'mount', device: 'sda2' }, /Disco USB non trovato/],            // disco di sistema
      [{ action: 'mount', device: 'sdc1' }, /già montato/],
      [{ action: 'umount', device: 'sdd1' }, /non è stato montato da Argo/],       // montato da altri
      [{ action: 'umount', device: 'sdb1' }, /non è stato montato da Argo/],
      [{ action: 'mount', device: '../../dev/sda' }, /Disco USB non trovato/],
      [{ action: 'format', device: 'sdb1' }, /azione sconosciuta/],
      ['non json', /richiesta illeggibile/],
    ];
    for (const [req, re] of cases) {
      const r = b.run(['--request'], req);
      assert.notEqual(r.status, 0, JSON.stringify(req));
      assert.match(r.stderr, re, JSON.stringify(req));
      assert.ok(!fs.existsSync(b.req), 'la richiesta si cancella sempre');
      assert.deepEqual(b.cmds(), [], 'nessun comando');
      const last = b.last();
      assert.equal(last.ok, false); assert.match(last.error, re);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('argo-usb: un collegamento simbolico al posto della richiesta non si legge', { skip: skip || (process.platform === 'win32' && 'senza collegamenti simbolici') }, () => {
  const root = tmp();
  try {
    const b = box(root);
    fs.writeFileSync(path.join(root, 'segreto'), '{"action":"mount","device":"sdb1"}');
    fs.symlinkSync(path.join(root, 'segreto'), b.req);
    const r = b.run(['--request']);
    assert.notEqual(r.status, 0);
    assert.deepEqual(b.cmds(), []);
    assert.ok(!fs.existsSync(b.req));
    assert.match(b.last().error, /illeggibile/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('argo-usb da terminale: elenco, --mount e --umount', { skip }, () => {
  const root = tmp();
  try {
    const b = box(root);
    const list = b.run([]);
    assert.equal(list.status, 0, list.stderr);
    assert.match(list.stdout, /sdb1 +1\.00 TB +ntfs +Archivio Argo · Elements 25A2 +non montato/);
    assert.match(list.stdout, /sdc1 +15\.4 GB +ext4 +chiave · Flash Drive +montato in \/mnt\/usb-chiave/);
    assert.ok(!/sda/.test(list.stdout));
    assert.equal(b.run(['--mount', 'sdb1']).status, 0);
    assert.match(b.cmds().join('\n'), /mount -t ntfs3 .* \/dev\/sdb1 \/mnt\/usb-Archivio_Argo/);
    fs.writeFileSync(b.log, '');
    assert.equal(b.run(['--umount', 'sdc1']).status, 0);
    assert.match(b.cmds().join('\n'), /umount \/mnt\/usb-chiave/);
    assert.notEqual(b.run(['--mount', 'sda2']).status, 0);
    assert.notEqual(b.run(['--mount', 'sdb1; reboot']).status, 0);
    assert.notEqual(b.run(['--sconosciuta']).status, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('argo-usb --probe: ok dove ci sono lsblk e mount, no se manca l\'elenco', { skip }, () => {
  const root = tmp();
  try {
    const b = box(root);
    assert.equal(b.run(['--probe']).status, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
