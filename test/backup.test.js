// argo-backup / argo-restore: copia cifrata, ripristino su una macchina "nuova", rotazione, password errata.
// Usa solo cartelle temporanee (ARGO_TEST=1: niente root, niente systemd) e dati finti.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEPLOY = path.resolve(import.meta.dirname, '..', 'deploy');
const have = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
// argo-backup runs on the Linux server and needs findmnt and the GNU options of realpath and stat (macOS has neither).
const gnuTools = have('findmnt') && spawnSync('sh', ['-c', 'realpath -e / && stat -c %s /']).status === 0;
const skip = !(have('bash') && have('openssl') && gnuTools && process.platform !== 'win32') && 'servono bash, openssl, findmnt e gli strumenti GNU';

function machine(root, name) {
  const m = {
    data: path.join(root, name, 'data'), conf: path.join(root, name, 'etc-cam-app'),
    env: path.join(root, name, 'cam-app.env'), bconf: path.join(root, name, 'argo-backup.conf'),
    pass: path.join(root, name, 'argo-backup.pass'), status: path.join(root, name, 'status'),
  };
  fs.mkdirSync(m.data, { recursive: true });
  return m;
}
const run = (script, args, m, extra = {}) => spawnSync('bash', [path.join(DEPLOY, script), ...args], {
  encoding: 'utf8',
  env: {
    ...process.env, ARGO_TEST: '1', ARGO_NO_SERVICE: '1', ARGO_STATUS_DIR: m.status, ARGO_TIMER_DROPIN: path.join(path.dirname(m.status), 'schedule.conf'),
    ARGO_TEST_ROOT: path.dirname(path.dirname(m.status)), ARGO_ROOT_MOUNT: '/__nessuno__', ARGO_DATA_DIR: m.data, ARGO_CONF_DIR: m.conf, ARGO_ENV_FILE: m.env,
    ARGO_BACKUP_CONF: m.bconf, ARGO_BACKUP_PASS: m.pass, ARGO_TMPDIR: os.tmpdir(), APP_DIR: path.resolve(DEPLOY, '..'), ...extra,
  },
});

test('copia e ripristino su una macchina nuova', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-bk-'));
  try {
    const a = machine(root, 'vecchia');
    const dest = path.join(root, 'usb'); fs.mkdirSync(dest);
    fs.writeFileSync(path.join(a.data, 'cameras.json'), '{"segreto":"SEGRETO-DI-PROVA-123"}');
    fs.writeFileSync(path.join(a.data, 'settings.json'), '{"x":1}');
    fs.writeFileSync(path.join(a.data, 'first-run-admin.txt'), 'PASSWORD-INIZIALE');
    fs.mkdirSync(path.join(a.data, 'models')); fs.writeFileSync(path.join(a.data, 'models', 'm.onnx'), 'x');
    fs.mkdirSync(path.join(a.data, 'events', 'faces'), { recursive: true });
    fs.mkdirSync(path.join(a.data, 'events', '2026-12-02'), { recursive: true });
    fs.writeFileSync(path.join(a.data, 'events', 'faces', 'f1.jpg'), 'volto');
    fs.writeFileSync(path.join(a.data, 'events', '2026-12-02', 'v.mp4'), 'filmato');
    const db = new DatabaseSync(path.join(a.data, 'cam-app.db'));
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE t(a); INSERT INTO t VALUES (42)');
    fs.writeFileSync(a.env, 'DATA_DIR=' + a.data + '\nCAMAPP_SECRET_KEY=chiave-di-prova\n');
    fs.mkdirSync(a.conf); fs.writeFileSync(path.join(a.conf, 'ca.crt'), 'CA');

    // senza password niente copia
    let r = run('argo-backup', ['--dest', dest], a);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /password di cifratura mancante/);

    r = run('argo-backup', ['--setup', '--dest', dest, '--keep', '2'], a);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(a.bconf) && fs.existsSync(a.pass));
    const files = () => fs.readdirSync(dest).filter((f) => f.endsWith('.tar.gz.enc'));
    assert.equal(files().length, 1);
    assert.equal(fs.readdirSync(dest).filter((f) => f.startsWith('.')).length, 0, 'niente file temporanei lasciati');
    const enc = fs.readFileSync(path.join(dest, files()[0]));
    assert.ok(!enc.includes('SEGRETO-DI-PROVA-123') && !enc.includes('chiave-di-prova'), 'il file è cifrato');

    // rotazione: con --keep 2 restano 2 copie
    for (let i = 0; i < 2; i++) { spawnSync('sleep', ['1.1']); assert.equal(run('argo-backup', [], a).status, 0); }
    assert.equal(files().length, 2);

    // esito per l'interfaccia, e la richiesta dell'app viene consumata
    fs.writeFileSync(path.join(a.data, 'backup-request'), '{"action":"run"}');
    assert.equal(run('argo-backup', ['--request'], a).status, 0);
    assert.ok(!fs.existsSync(path.join(a.data, 'backup-request')));
    let st = JSON.parse(fs.readFileSync(path.join(a.status, 'backup-status.json'), 'utf8'));
    assert.equal(st.last.ok, true); assert.equal(st.config.keep, 2); assert.match(st.last.file, /^argo-backup-.*\.tar\.gz\.enc$/); assert.ok(st.last.size > 0); assert.equal(st.backups.length, 2); assert.equal(st.config.passwordSet, true);
    r = run('argo-backup', ['--dest', path.join(root, 'non-esiste', 'x'), '--require-mount'], a);
    assert.notEqual(r.status, 0);
    st = JSON.parse(fs.readFileSync(path.join(a.status, 'backup-status.json'), 'utf8'));
    assert.equal(st.last.ok, false); assert.match(st.last.error, /supporto esterno/);
    assert.equal(files().length, 2);

    const latest = files().sort().pop();
    // macchina nuova: ripristino
    const b = machine(root, 'nuova');
    fs.writeFileSync(path.join(b.data, 'vecchio.json'), 'da-mettere-da-parte');
    r = run('argo-restore', ['--list', path.join(dest, latest), '--passphrase-file', a.pass], b);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /format=argo-backup-1/);
    assert.ok(!fs.existsSync(path.join(b.data, 'cameras.json')), '--list non ripristina');

    const wrong = path.join(root, 'sbagliata'); fs.writeFileSync(wrong, 'password-sbagliata');
    r = run('argo-restore', ['--yes', path.join(dest, latest), '--passphrase-file', wrong], b);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /password errata o file danneggiato/);

    r = run('argo-restore', ['--yes', '--latest', dest, '--passphrase-file', a.pass], b);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(path.join(b.data, 'cameras.json'), 'utf8'), '{"segreto":"SEGRETO-DI-PROVA-123"}');
    assert.match(fs.readFileSync(b.env, 'utf8'), /CAMAPP_SECRET_KEY=chiave-di-prova/);
    assert.equal(fs.readFileSync(path.join(b.conf, 'ca.crt'), 'utf8'), 'CA');
    assert.ok(fs.existsSync(path.join(b.data, 'events', 'faces', 'f1.jpg')), 'i volti ci sono');
    assert.ok(!fs.existsSync(path.join(b.data, 'events', '2026-12-02')), 'filmati esclusi senza --with-events');
    assert.ok(!fs.existsSync(path.join(b.data, 'first-run-admin.txt')), 'la password iniziale non viaggia');
    assert.ok(!fs.existsSync(path.join(b.data, 'models')));
    const prev = fs.readdirSync(path.dirname(b.data)).find((f) => f.startsWith('data.prima-del-ripristino-'));
    assert.ok(prev && fs.existsSync(path.join(path.dirname(b.data), prev, 'vecchio.json')), 'i dati precedenti restano');
    const db2 = new DatabaseSync(path.join(b.data, 'cam-app.db'), { readOnly: true });
    assert.equal(db2.prepare('SELECT a FROM t').get().a, 42);
    db2.close(); db.close();
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--require-mount rifiuta una cartella che non è un punto di mount', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-bk-'));
  try {
    const a = machine(root, 'm');
    fs.writeFileSync(a.pass, 'x');
    const dest = path.join(root, 'non-montata'); fs.mkdirSync(dest);
    const mp = spawnSync('findmnt', ['-n', '-o', 'TARGET', '-T', dest], { encoding: 'utf8' }).stdout.trim() || '/';
    const r = run('argo-backup', ['--dest', dest, '--require-mount'], a, { ARGO_ROOT_MOUNT: mp });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /non è su un supporto esterno/);
    assert.deepEqual(fs.readdirSync(dest), [], 'niente scritto sul disco di sistema');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Richieste dell'app (argo-backup --request): solo azioni convalidate, mai percorsi o comandi scelti dall'app.
function setupRequest(root) {
  const a = machine(root, 'm');
  fs.writeFileSync(a.data + '/cameras.json', '{"x":1}');
  fs.writeFileSync(a.env, 'DATA_DIR=' + a.data + '\nCAMAPP_SECRET_KEY=k\n');
  const usb = path.join(root, 'usb'); fs.mkdirSync(usb);
  const send = (obj, extra = {}) => {
    fs.writeFileSync(path.join(a.data, 'backup-request'), JSON.stringify(obj));
    const r = run('argo-backup', ['--request'], a, extra);
    const st = JSON.parse(fs.readFileSync(path.join(a.status, 'backup-status.json'), 'utf8'));
    assert.ok(!fs.existsSync(path.join(a.data, 'backup-request')), 'la richiesta viene sempre consumata');
    return { r, st };
  };
  return { a, usb, send };
}

test('richieste dell\'app: scelte, copia e ripristino', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-bk-'));
  try {
    const { a, usb, send } = setupRequest(root);
    const cfg = { action: 'config', dest: usb, keep: 3, withEvents: false, schedule: { mode: 'weekly', time: '04:15', day: 'Sun' } };
    // la prima volta serve la password
    let x = send(cfg);
    assert.notEqual(x.r.status, 0);
    assert.match(x.st.configError.error, /serve una password/);
    x = send({ ...cfg, passphrase: 'password-di-prova-123' });
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(x.st.config.configured, true); assert.equal(x.st.config.dest, usb); assert.equal(x.st.config.keep, 3);
    assert.deepEqual(x.st.config.schedule, { mode: 'weekly', time: '04:15', day: 'Sun' });
    assert.equal(fs.readFileSync(a.pass, 'utf8'), 'password-di-prova-123');
    assert.match(fs.readFileSync(path.join(path.dirname(a.status), 'schedule.conf'), 'utf8'), /OnCalendar=Sun \*-\*-\* 04:15:00/);
    assert.equal(fs.statSync(a.bconf).mode & 0o777, 0o600);

    x = send({ action: 'run' });
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(x.st.last.ok, true);
    assert.equal(x.st.backups.length, 1);
    const name = x.st.backups[0].name;

    // ripristino: password errata → errore e dati intatti; giusta → dati rimessi
    fs.writeFileSync(path.join(a.data, 'cameras.json'), '{"x":2}');
    const restoreStatus = () => JSON.parse(fs.readFileSync(path.join(a.status, 'restore-status.json'), 'utf8'));
    x = send({ action: 'restore', file: name, confirm: true, passphrase: 'password-sbagliata' });
    assert.notEqual(x.r.status, 0);
    assert.equal(restoreStatus().ok, false);
    assert.equal(fs.readFileSync(path.join(a.data, 'cameras.json'), 'utf8'), '{"x":2}');
    x = send({ action: 'restore', file: name, confirm: true, passphrase: 'password-di-prova-123' });
    assert.equal(x.r.status, 0, x.r.stderr);
    assert.equal(restoreStatus().ok, true);
    assert.equal(fs.readFileSync(path.join(a.data, 'cameras.json'), 'utf8'), '{"x":1}');
    assert.ok(!fs.existsSync(path.join(a.data, 'backup-request')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('richieste dell\'app: tutto ciò che esce dai limiti viene rifiutato', { skip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-bk-'));
  try {
    const { a, usb, send } = setupRequest(root);
    fs.writeFileSync(a.pass, 'password-di-prova-123');
    const ok = { action: 'config', dest: usb, keep: 3, withEvents: false, schedule: { mode: 'daily', time: '03:30' } };
    assert.equal(send(ok).r.status, 0);
    const before = fs.readFileSync(a.bconf, 'utf8');
    const bad = [
      { ...ok, dest: '/etc' },
      { ...ok, dest: '/mnt/../etc' },
      { ...ok, dest: usb + '/../../etc' },
      { ...ok, dest: 'usb' },
      { ...ok, dest: usb + '\nDEST=/etc' },
      { ...ok, keep: 0 }, { ...ok, keep: 'x' }, { ...ok, keep: 99999 },
      { ...ok, schedule: { mode: 'daily', time: '25:99' } },
      { ...ok, schedule: { mode: 'daily', time: '03:30\nExecStart=/bin/sh' } },
      { ...ok, schedule: { mode: 'weekly', time: '03:30', day: 'Funday' } },
      { ...ok, schedule: { mode: 'hourly' } },
      { ...ok, passphrase: 'corta' },
      { action: 'restore', file: '../../etc/passwd', confirm: true, passphrase: 'password-di-prova-123' },
      { action: 'restore', file: 'argo-backup-x.tar.gz.enc/../../x', confirm: true, passphrase: 'password-di-prova-123' },
      { action: 'restore', file: 'argo-backup-x.tar.gz.enc', passphrase: 'password-di-prova-123' },
      { action: 'restore', file: 'argo-backup-x.tar.gz.enc', confirm: true },
      { action: 'rm -rf /' }, { action: 'config' }, 'non un oggetto',
    ];
    for (const req of bad) {
      const x = send(req);
      assert.notEqual(x.r.status, 0, JSON.stringify(req));
      assert.equal(fs.readFileSync(a.bconf, 'utf8'), before, 'le scelte non cambiano: ' + JSON.stringify(req));
    }
    // una richiesta che è un collegamento simbolico non viene letta
    fs.symlinkSync('/etc/hostname', path.join(a.data, 'backup-request'));
    const r = run('argo-backup', ['--request'], a);
    assert.notEqual(r.status, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
