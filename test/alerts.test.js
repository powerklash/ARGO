// Allarmi di sistema (lib/alerts.js) e Registro (db.journal): spazio, telecamere offline, batteria, copia di sicurezza,
// certificato ed errori. Le sorgenti di dati si sostituiscono con valori scelti dalla prova.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-test-'));
const db = await import('../lib/db.js');
const alerts = await import('../lib/alerts.js');
const { bus } = await import('../lib/events.js');
const search = await import('../lib/search.js');
const { updateSettings, getSettings } = await import('../lib/settings.js');

const DAY = 86400_000;
let clock = Date.UTC(2026, 11, 4, 12, 0, 0);
const cams = [
  { id: 'cam_reo', name: 'Giardino', brand: 'reolink', params: { host: '10.0.0.5' } },
  { id: 'cam_rtsp', name: 'Garage', brand: 'tapo', params: { host: '10.0.0.6' } },
  { id: 'cam_bat', name: 'Ingresso', brand: 'eufyp2p', battery: true, params: {} },
];
let data;
const fresh = () => {
  data = { host: { total: 100e9, free: 50e9 }, archive: null, status: {}, battery: {}, backup: null, cert: null, probe: true, archiveOn: false, archiveLast: null };
  Object.assign(alerts.sources, {
    now: () => clock,
    diskHost: () => data.host,
    archiveSpace: () => data.archive,
    archiveEnabled: () => data.archiveOn,
    archiveLast: () => data.archiveLast,
    status: (id) => data.status[id] ?? null,
    battery: () => data.battery,
    backup: () => data.backup,
    certExpiry: () => data.cert,
    probe: async () => data.probe,
  });
  alerts.reset({ getCameras: () => cams });
  db.activeAlerts().forEach((a) => db.resolveAlert(a.id, clock));
  updateSettings({ alerts: { enabled: true, kinds: ['disk-host', 'disk-archive', 'cam-offline', 'cam-online', 'battery-low', 'archive-down', 'backup', 'cert', 'error'], diskMinFreeGb: 5, diskMinFreePct: 3, offlineAfterSec: 90, batteryPct: 20 } });
};
const rows = (type) => db.journal({ system: true, limit: 200 }).filter((i) => i.t === 'alert' && (!type || i.type === type));
const open = (type) => rows(type).filter((a) => a.resolved === null);

test('spazio dell\'host: apre sotto la soglia, tiene nel margine, chiude sopra', async () => {
  fresh();
  await alerts.evaluate();
  assert.equal(open('disk-host').length, 0);
  data.host = { total: 100e9, free: 4e9 }; // sotto i 5 GB
  await alerts.evaluate();
  assert.equal(open('disk-host').length, 1);
  assert.equal(open('disk-host')[0].level, 'warn');
  data.host = { total: 100e9, free: 2e9 }; // sotto la metà della soglia
  await alerts.evaluate();
  assert.equal(open('disk-host').length, 1, 'una sola riga aperta');
  assert.equal(open('disk-host')[0].level, 'crit');
  data.host = { total: 100e9, free: 6e9 }; // sopra la soglia ma dentro il margine del 25%: resta aperto
  await alerts.evaluate();
  assert.equal(open('disk-host').length, 1);
  data.host = { total: 100e9, free: 20e9 };
  await alerts.evaluate();
  assert.equal(open('disk-host').length, 0);
  assert.ok(rows('disk-host')[0].resolved, 'la riga resta nel registro, segnata come risolta');
});

test('spazio: vale anche la percentuale, e un tipo disattivato non genera nulla', async () => {
  fresh();
  data.host = { total: 4000e9, free: 40e9 }; // 40 GB liberi ma l'1%
  await alerts.evaluate();
  assert.equal(open('disk-host').length, 1);
  updateSettings({ alerts: { kinds: ['cam-offline'] } });
  await alerts.evaluate();
  assert.equal(open('disk-host').length, 0, 'disattivato: la riga si chiude e non si riapre');
});

test('spazio dell\'archivio e archivio non raggiungibile', async () => {
  fresh();
  data.archiveOn = true;
  data.archive = { path: '/mnt/usb-x/Argo', total: 100e9, free: 1e9 };
  await alerts.evaluate();
  assert.equal(open('disk-archive').length, 1);
  assert.equal(open('archive-down').length, 0);
  data.archive = { path: '/mnt/usb-x/Argo', missing: true };
  await alerts.evaluate();
  assert.equal(open('archive-down').length, 1);
  assert.equal(open('disk-archive').length, 0, 'senza cartella non c\'è uno spazio da misurare');
  data.archive = { path: '/mnt/usb-x/Argo', total: 100e9, free: 50e9 };
  data.archiveLast = { moved: 0, failed: 3, error: 'timeout' };
  await alerts.evaluate();
  assert.equal(open('archive-down').length, 1, 'anche un archivio di rete che non risponde');
  data.archiveLast = { moved: 5, failed: 0, error: '' };
  await alerts.evaluate();
  assert.equal(open('archive-down').length, 0);
  data.archiveOn = false;
  data.archive = { missing: true };
  await alerts.evaluate();
  assert.equal(open('archive-down').length, 0, 'archivio non attivo: nessun allarme');
});

test('telecamera offline: solo dopo l\'attesa, mai se dorme, poi "di nuovo in linea"', async () => {
  fresh();
  data.status.cam_reo = { sleeping: false, online: false };
  data.probe = true;
  await alerts.evaluate();
  assert.equal(open('cam-offline').length, 0, 'appena vista irraggiungibile: ancora nessun allarme');
  clock += 60_000;
  await alerts.evaluate();
  assert.equal(open('cam-offline').length, 0, '60 s sono meno dei 90 s di attesa');
  clock += 40_000;
  await alerts.evaluate();
  assert.deepEqual(open('cam-offline').map((a) => a.camId), ['cam_reo']);
  assert.equal(open('cam-offline')[0].camName, 'Giardino');
  data.status.cam_reo = { sleeping: false, online: true };
  clock += 30_000;
  await alerts.evaluate();
  assert.equal(open('cam-offline').length, 0);
  const back = rows('cam-online');
  assert.equal(back.length, 1);
  assert.equal(back[0].camId, 'cam_reo');
  assert.ok(back[0].meta.downMs >= 100_000);
});

test('telecamera a batteria che dorme non è offline; senza risposta TCP lo è', async () => {
  fresh();
  data.status.cam_reo = { sleeping: true, online: false };
  data.probe = false; // cam_rtsp non risponde
  await alerts.evaluate();
  clock += 100_000;
  await alerts.evaluate();
  assert.deepEqual(open('cam-offline').map((a) => a.camId), ['cam_rtsp']);
  data.probe = true;
  await alerts.evaluate();
  assert.equal(open('cam-offline').length, 0);
});

test('telecamera con gli avvisi spenti non genera allarmi', async () => {
  fresh();
  const quiet = [{ id: 'cam_q', name: 'Quieta', brand: 'tapo', alerts: false, params: { host: '10.0.0.9' } }];
  alerts.reset({ getCameras: () => quiet });
  data.probe = false;
  await alerts.evaluate();
  clock += 200_000;
  await alerts.evaluate();
  assert.equal(open('cam-offline').length, 0);
});

test('batteria scarica: apre, e chiude quando si ricarica', async () => {
  fresh();
  data.battery = { cam_bat: { percent: 15, charging: false, ts: clock } };
  await alerts.evaluate();
  assert.equal(open('battery-low').length, 1);
  assert.equal(open('battery-low')[0].meta.percent, 15);
  data.battery = { cam_bat: { percent: 25, charging: false, ts: clock } }; // sopra 20 ma sotto 20 + 10: resta
  await alerts.evaluate();
  assert.equal(open('battery-low').length, 1);
  data.battery = { cam_bat: { percent: 40, charging: false, ts: clock } };
  await alerts.evaluate();
  assert.equal(open('battery-low').length, 0);
  data.battery = { cam_bat: { percent: 5, charging: true, ts: clock } }; // in carica: non è un problema
  await alerts.evaluate();
  assert.equal(open('battery-low').length, 0);
});

test('copia di sicurezza: fallita o troppo vecchia', async () => {
  fresh();
  data.backup = { last: { ok: false, at: new Date(clock).toISOString(), error: 'disco pieno' }, config: { schedule: { mode: 'daily' } } };
  await alerts.evaluate();
  assert.equal(open('backup')[0].meta.reason, 'failed');
  data.backup = { last: { ok: true, at: new Date(clock).toISOString() }, config: { schedule: { mode: 'daily' } } };
  await alerts.evaluate();
  assert.equal(open('backup').length, 0);
  clock += 4 * DAY; // quattro giorni senza una nuova copia giornaliera
  await alerts.evaluate();
  assert.equal(open('backup')[0].meta.reason, 'old');
  data.backup = { last: { ok: true, at: new Date(clock).toISOString() }, config: { schedule: { mode: 'off' } } };
  await alerts.evaluate();
  assert.equal(open('backup').length, 0);
  data.backup = null; // niente helper (per esempio in un contenitore): nessun allarme
  await alerts.evaluate();
  assert.equal(open('backup').length, 0);
});

test('certificato HTTPS in scadenza', async () => {
  fresh();
  data.cert = clock + 30 * DAY;
  await alerts.evaluate();
  assert.equal(open('cert').length, 0);
  data.cert = clock + 10 * DAY;
  await alerts.evaluate();
  assert.equal(open('cert')[0].level, 'warn');
  data.cert = clock + 2 * DAY;
  await alerts.evaluate();
  assert.equal(open('cert')[0].level, 'crit');
  data.cert = clock - DAY;
  await alerts.evaluate();
  assert.equal(open('cert')[0].meta.expired, true);
  data.cert = clock + 365 * DAY;
  await alerts.evaluate();
  assert.equal(open('cert').length, 0);
});

test('errori generici: uno per errore simile, senza righe di stack e con un tetto', () => {
  fresh();
  const before = rows('error').length;
  alerts.onErrorLine('[eventi] salvataggio non riuscito: SQLITE_BUSY');
  alerts.onErrorLine('[eventi] salvataggio non riuscito: SQLITE_BUSY');
  alerts.onErrorLine('    at foo (file.js:12:3)');
  assert.equal(rows('error').length - before, 1);
  assert.match(rows('error')[0].meta.text, /SQLITE_BUSY/);
  clock += 31 * 60_000;
  alerts.onErrorLine('[eventi] salvataggio non riuscito: SQLITE_BUSY');
  assert.equal(rows('error').length - before, 2, 'dopo mezz\'ora si segnala di nuovo');
  for (let i = 0; i < 30; i++) alerts.onErrorLine(`[x] problema diverso numero ${i} lettera ${String.fromCharCode(97 + i)}`);
  assert.ok(rows('error').length - before <= 12, 'tetto orario');
  updateSettings({ alerts: { kinds: ['disk-host'] } });
  const n = rows('error').length;
  alerts.onErrorLine('[y] altro errore del tutto nuovo');
  assert.equal(rows('error').length, n, 'tipo disattivato');
});

test('credenziali negli errori vengono oscurate', () => {
  fresh();
  alerts.onErrorLine('[camera] rtsp://admin:segreto123@192.168.1.5/stream non raggiungibile password=abcdef');
  const text = rows('error')[0].meta.text;
  assert.ok(!text.includes('segreto123') && !text.includes('abcdef'), text);
});

test('il canale in tempo reale riceve apertura e chiusura', async () => {
  fresh();
  const seen = [];
  const on = (type) => (d) => seen.push([type, d.id, d.resolved ? 'resolved' : '']);
  bus.on('alert', on('alert'));
  bus.on('alert-update', on('alert-update'));
  data.host = { total: 100e9, free: 1e9 };
  await alerts.evaluate();
  data.host = { total: 100e9, free: 90e9 };
  await alerts.evaluate();
  assert.deepEqual(seen.map((s) => s[0]), ['alert', 'alert-update']);
  assert.equal(seen[1][2], 'resolved');
});

test('Registro: eventi e allarmi insieme; chi non è amministratore non vede gli allarmi di sistema', () => {
  fresh();
  db.insertAlert({ ts: clock, key: 'k1', type: 'disk-host', level: 'warn', meta: { free: 1 } });
  db.insertAlert({ ts: clock + 1, key: 'k2', type: 'cam-offline', level: 'warn', camId: 'cam_reo', camName: 'Giardino' });
  db.insertAlert({ ts: clock + 2, key: 'k3', type: 'cam-offline', level: 'warn', camId: 'cam_other', camName: 'Altra' });
  const evId = db.insertEvent({ ts: clock + 3, camId: 'cam_reo', camName: 'Giardino', kind: 'person' });
  db.insertEvent({ ts: clock + 4, camId: 'cam_reo', camName: 'Giardino', kind: 'motion', meta: { test: true } });
  const admin = db.journal({ camIds: null, system: true, limit: 50 });
  assert.ok(admin.some((i) => i.t === 'alert' && i.type === 'disk-host'));
  assert.ok(admin.some((i) => i.t === 'event' && i.id === evId));
  assert.ok(!admin.some((i) => i.t === 'event' && i.meta?.test), 'le prove non compaiono');
  assert.ok(admin.every((a, i) => i === 0 || admin[i - 1].ts >= a.ts), 'dal più recente');
  const user = db.journal({ camIds: ['cam_reo'], system: false, limit: 50 });
  assert.ok(!user.some((i) => i.t === 'alert' && i.type === 'disk-host'), 'allarme di sistema nascosto');
  assert.ok(!user.some((i) => i.camId === 'cam_other'), 'solo le sue telecamere');
  assert.ok(user.some((i) => i.t === 'alert' && i.camId === 'cam_reo'));
  assert.deepEqual(db.journal({ camIds: [], system: false }), []);
  assert.equal(db.journal({ camIds: null, system: true, before: clock + 2, limit: 50 }).every((i) => i.ts < clock + 2), true, 'pagina successiva');
});

test('Registro: ricerca smart su eventi e allarmi', () => {
  fresh();
  const dayStartMs = new Date(2026, 11, 10).getTime(); // giorno a sé: le righe delle altre prove restano indietro
  const at = (h) => dayStartMs + h * 3600_000;
  db.insertAlert({ ts: at(9), key: 'b1', type: 'battery-low', level: 'warn', camId: 'cam_bat', camName: 'Ingresso', meta: { percent: 10 } });
  db.insertAlert({ ts: at(10), key: 'o1', type: 'cam-offline', level: 'warn', camId: 'cam_reo', camName: 'Giardino' });
  db.insertAlert({ ts: at(11), key: 'd1', type: 'disk-host', level: 'warn', meta: { free: 1 } });
  const early = db.insertEvent({ ts: at(8), camId: 'cam_reo', camName: 'Giardino', kind: 'person' });
  const late = db.insertEvent({ ts: at(19), camId: 'cam_reo', camName: 'Giardino', kind: 'person' });
  const car = db.insertEvent({ ts: at(20), camId: 'cam_rtsp', camName: 'Garage', kind: 'vehicle' });
  const run = (text, extra = {}) => {
    const parsed = search.parse(text, { cameras: cams, usePersons: false, alerts: true });
    return { parsed, rows: db.journal({ camIds: null, system: true, limit: 50, search: parsed.filter, ...extra }).filter((i) => i.ts >= dayStartMs) };
  };
  // telecamera + tipo + ora: solo gli eventi di persona del giardino dopo le 18
  const a = run('giardino persona dopo le 18');
  assert.deepEqual(a.rows.map((i) => i.id), [late]);
  // una parola da allarme cerca solo tra gli allarmi
  const b = run('batteria');
  assert.deepEqual(b.rows.map((i) => `${i.t}:${i.type}`), ['alert:battery-low']);
  assert.ok(b.parsed.summary.some((c) => c.k === 'alert' && c.v === 'battery-low'));
  // "allarmi" da solo: tutti gli allarmi, nessun evento
  const c = run('allarmi');
  assert.equal(c.rows.length, 3);
  assert.ok(c.rows.every((i) => i.t === 'alert'));
  // una telecamera da sola: i suoi eventi e i suoi allarmi, non quelli del server
  const d = run('giardino');
  assert.ok(d.rows.some((i) => i.t === 'alert' && i.type === 'cam-offline'));
  assert.ok(d.rows.some((i) => i.id === early) && !d.rows.some((i) => i.id === car || i.type === 'disk-host'));
  // un veicolo non porta con sé gli allarmi
  const e = run('veicolo');
  assert.deepEqual(e.rows.map((i) => i.id), [car]);
  // "allarme incendio" qualifica gli eventi
  assert.ok(!run('allarme incendio').parsed.filter.alertTypes);
  // frase senza nulla di riconosciuto
  assert.equal(run('xyzzy').parsed.summary.length, 0);
  // un utente limitato non esce dalle sue telecamere
  const user = search.parse('allarmi', { cameras: [cams[0]], usePersons: false, alerts: true });
  const rows = db.journal({ camIds: ['cam_reo'], system: false, limit: 50, search: user.filter }).filter((i) => i.ts >= dayStartMs);
  assert.ok(rows.every((i) => i.camId === 'cam_reo'));
});

test('impostazioni degli allarmi: valori fuori scala e tipi sconosciuti vengono corretti', () => {
  fresh();
  updateSettings({ alerts: { kinds: ['disk-host', 'inventato'], diskMinFreeGb: -4, offlineAfterSec: 1, batteryPct: 500 } });
  const a = getSettings().alerts;
  assert.deepEqual(a.kinds, ['disk-host']);
  assert.equal(a.diskMinFreeGb, 0);
  assert.equal(a.offlineAfterSec, 30);
  assert.equal(a.batteryPct, 90);
});
