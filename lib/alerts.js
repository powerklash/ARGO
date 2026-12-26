// Allarmi di sistema: spazio dell'host e dell'archivio, telecamera offline (e di nuovo in linea), batteria scarica,
// archivio non raggiungibile, copia di sicurezza fallita o vecchia, certificato in scadenza, errori generici.
//
// Due famiglie:
//  - condizioni (spazio, offline, batteria…): si apre una riga quando la condizione comincia e si segna "risolto" quando
//    rientra; con un margine (isteresi) per non aprire e chiudere di continuo vicino alla soglia;
//  - fatti isolati (telecamera di nuovo in linea, errore): una riga e basta.
// Le righe stanno nel database (tabella alerts), compaiono nel Registro e viaggiano sul canale in tempo reale (`alert`,
// `alert-update`); lib/notify.js le trasforma in notifiche push.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { bus, getStatus } from './events.js';
import * as db from './db.js';
import * as archive from './archive.js';
import * as battery from './battery.js';
import * as logBuffer from './log-buffer.js';
import { makeRedactor } from './redact.js';
import { getSettings } from './settings.js';
import { hostOf } from './host-fallback.js';
import { DATA } from './paths.js';

export const CONDITIONS = ['disk-host', 'disk-archive', 'cam-offline', 'battery-low', 'archive-down', 'backup', 'cert'];
const TICK_MS = 30_000;
const HYST = 1.25; // una soglia di spazio rientra solo con il 25% in più
const CERT_WARN_DAYS = 14;
const CERT_CRIT_DAYS = 3;
const ERROR_SAME_MS = 30 * 60_000; // lo stesso errore si segnala al massimo ogni mezz'ora
const ERROR_MAX_PER_HOUR = 12;
const BATTERY_FRESH_MS = 24 * 3600_000;

let ctx = { getCameras: () => [] };
const active = new Map(); // chiave -> { id, camId }
const offlineSince = new Map(); // idTelecamera -> istante in cui è stata vista irraggiungibile
const errorSeen = new Map(); // testo normalizzato -> ultimo istante
let errorTimes = [];
let timer = null;

/** Sorgenti di dati: sostituibili nelle prove. */
export const sources = {
  diskHost: () => { const f = fs.statfsSync(DATA); return { total: f.blocks * f.bsize, free: f.bavail * f.bsize }; },
  archiveSpace: () => archive.destinationSpace(),
  archiveEnabled: () => archive.isEnabled(),
  archiveLast: () => archive.status().last,
  status: (id) => getStatus(id),
  battery: () => battery.all(),
  backup: () => backupStatus(),
  certExpiry: () => certExpiry(),
  probe: (host, port) => tcpProbe(host, port),
  now: () => Date.now(),
};

const enabled = (type) => { const a = getSettings().alerts; return a.enabled && a.kinds.includes(type); };
const camName = (id) => ctx.getCameras().find((c) => c.id === id)?.name || id;

// ---------- righe ----------
function emit(row) {
  const ts = row.ts ?? sources.now();
  const a = { id: db.insertAlert({ ...row, ts }), ts, key: row.key, type: row.type, level: row.level, camId: row.camId ?? null, camName: row.camName ?? null, meta: row.meta ?? null, resolved: null };
  bus.emit('alert', a);
  return a;
}

/** Apre la condizione `key` (se non è già aperta). Restituisce true se l'ha aperta ora. */
function open(key, type, level, { camId = null, meta = null, refresh = false } = {}) {
  const cur = active.get(key);
  if (cur) {
    // Cambia il livello (o, per chi lo chiede, i dati): la riga si aggiorna e il registro lo sa.
    const json = JSON.stringify(meta);
    if (cur.level !== level || (refresh && cur.meta !== json)) {
      cur.level = level;
      cur.meta = json;
      db.updateAlertMeta(cur.id, level, meta);
      bus.emit('alert-update', { id: cur.id, camId: cur.camId, level, meta });
    }
    return false;
  }
  const a = emit({ key, type, level, camId, camName: camId ? camName(camId) : null, meta });
  active.set(key, { id: a.id, camId, level, meta: JSON.stringify(meta) });
  return true;
}

/** Segna la condizione come rientrata. Restituisce la riga chiusa (o null se non era aperta). */
function close(key) {
  const cur = active.get(key);
  if (!cur) return null;
  const ts = sources.now();
  db.resolveAlert(cur.id, ts);
  active.delete(key);
  bus.emit('alert-update', { id: cur.id, camId: cur.camId, resolved: ts });
  return cur;
}

/** Fatto isolato: una riga già chiusa, nessuna condizione da seguire. */
function once(type, level, { camId = null, meta = null } = {}) {
  const ts = sources.now();
  const a = emit({ ts, key: `${type}:${camId || ''}:${ts}`, type, level, camId, camName: camId ? camName(camId) : null, meta });
  db.resolveAlert(a.id, ts);
  return a;
}

// ---------- spazio ----------
function spaceLevel(space, was) {
  const { diskMinFreeGb, diskMinFreePct } = getSettings().alerts;
  const minBytes = diskMinFreeGb * 1e9;
  const pct = space.total ? (space.free / space.total) * 100 : 100;
  const low = (k) => space.free < minBytes * k || pct < diskMinFreePct * k;
  if (low(1)) return space.free < minBytes / 2 || pct < diskMinFreePct / 2 ? 'crit' : 'warn';
  if (was && low(HYST)) return was; // nella fascia di margine: resta com'è
  return null;
}

function checkDisk(key, type, space, camId = null) {
  if (!enabled(type) || !space || space.free == null) { close(key); return; }
  const level = spaceLevel(space, active.get(key)?.level);
  if (!level) { close(key); return; }
  const meta = { free: space.free, total: space.total, pct: space.total ? Math.round((space.free / space.total) * 1000) / 10 : null };
  open(key, type, level, { camId, meta });
}

// ---------- telecamere ----------
function tcpProbe(host, port) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: 3000 });
    const done = (ok) => { s.destroy(); resolve(ok); };
    s.once('connect', () => done(true));
    s.once('timeout', () => done(false));
    s.once('error', () => done(false));
  });
}

const DEFAULT_PORT = { onvif: 80, tapo: 554, hikvision: 554, dahua: 554, eufy: 554 };

/** true = raggiungibile, false = irraggiungibile, null = non si sa (dorme, nessun dato, nessun indirizzo). */
async function liveness(cam) {
  if (cam.brand === 'demo') return null;
  if (cam.brand === 'reolink') {
    const s = sources.status(cam.id);
    if (!s) return null;
    if (s.sleeping) return null; // una telecamera a batteria che dorme non è offline
    return s.online;
  }
  if (cam.battery) { // a batteria: lo dice l'ultima lettura, se recente
    const b = sources.battery()[cam.id];
    if (b?.online === undefined || sources.now() - (b.ts || 0) > BATTERY_FRESH_MS) return null;
    return b.online;
  }
  const host = hostOf(cam);
  if (!host) return null;
  return sources.probe(host, Number(cam.params.port) || DEFAULT_PORT[cam.brand] || 554);
}

async function checkCameras() {
  const cams = ctx.getCameras();
  const ids = new Set(cams.map((c) => c.id));
  for (const id of [...offlineSince.keys()]) if (!ids.has(id)) offlineSince.delete(id);
  for (const [key, a] of [...active]) if (key.startsWith('cam-offline:') && !ids.has(a.camId)) close(key); // telecamera tolta
  const results = await Promise.all(cams.map(async (cam) => [cam, cam.alerts === false ? null : await liveness(cam).catch(() => null)]));
  const { offlineAfterSec } = getSettings().alerts;
  const now = sources.now();
  for (const [cam, up] of results) {
    const key = `cam-offline:${cam.id}`;
    if (up === false) {
      if (!offlineSince.has(cam.id)) offlineSince.set(cam.id, now);
      if (enabled('cam-offline') && now - offlineSince.get(cam.id) >= offlineAfterSec * 1000) open(key, 'cam-offline', 'warn', { camId: cam.id, meta: { since: offlineSince.get(cam.id) } });
    } else if (up === true) {
      const since = offlineSince.get(cam.id);
      offlineSince.delete(cam.id);
      if (close(key) && enabled('cam-online')) once('cam-online', 'info', { camId: cam.id, meta: { downMs: since ? now - since : null } });
    }
    // up === null: stato sconosciuto (dorme, nessun dato): non cambia nulla
    if (!enabled('cam-offline')) close(key);
  }
}

function checkBattery() {
  const { batteryPct } = getSettings().alerts;
  const data = sources.battery();
  const now = sources.now();
  const ids = new Set(ctx.getCameras().filter((c) => c.alerts !== false).map((c) => c.id));
  for (const [id, b] of Object.entries(data)) {
    const key = `battery-low:${id}`;
    if (!ids.has(id) || !enabled('battery-low') || !Number.isFinite(b.percent) || now - (b.ts || 0) > BATTERY_FRESH_MS) { close(key); continue; }
    if (b.percent < batteryPct && !b.charging) open(key, 'battery-low', b.percent < batteryPct / 2 ? 'crit' : 'warn', { camId: id, meta: { percent: b.percent }, refresh: true });
    else if (b.percent >= batteryPct + 10 || b.charging) close(key);
  }
}

// ---------- archivio, copia di sicurezza, certificato ----------
function checkArchive() {
  if (!enabled('archive-down') || !sources.archiveEnabled()) { close('archive-down'); return; }
  const sp = sources.archiveSpace();
  const last = sources.archiveLast();
  const down = !!sp?.missing || (!!last?.error && last.moved === 0);
  if (down) open('archive-down', 'archive-down', 'crit', { meta: { error: sp?.missing ? null : String(last?.error || '').slice(0, 200) || null } });
  else close('archive-down');
}

const STATUS_DIR = () => process.env.BACKUP_STATUS_DIR || '/var/lib/argo-backup';
function backupStatus() {
  if (process.env.BACKUP_HELPER !== '1') return null;
  try { return JSON.parse(fs.readFileSync(path.join(STATUS_DIR(), 'backup-status.json'), 'utf8')); } catch { return null; }
}

function checkBackup() {
  const st = enabled('backup') ? sources.backup() : null;
  const last = st?.last;
  if (!last) { close('backup'); return; }
  const at = Date.parse(last.at);
  const mode = st.config?.schedule?.mode;
  const maxAge = mode === 'daily' ? 3 * 86400_000 : mode === 'weekly' ? 9 * 86400_000 : null;
  if (last.ok === false) open('backup', 'backup', 'crit', { meta: { reason: 'failed', error: String(last.error || '').slice(0, 200) || null, at } });
  else if (maxAge && Number.isFinite(at) && sources.now() - at > maxAge) open('backup', 'backup', 'warn', { meta: { reason: 'old', at } });
  else close('backup');
}

let certCache = { at: 0, val: null };
function certExpiry() {
  const file = process.env.TLS_CERT;
  if (!file) return null;
  if (Date.now() - certCache.at < 3600_000) return certCache.val;
  let val = null;
  try { val = Date.parse(new crypto.X509Certificate(fs.readFileSync(file)).validTo); } catch { /* illeggibile: nessun avviso */ }
  certCache = { at: Date.now(), val: Number.isFinite(val) ? val : null };
  return certCache.val;
}

function checkCert() {
  const end = enabled('cert') ? sources.certExpiry() : null;
  if (end == null) { close('cert'); return; }
  const days = Math.floor((end - sources.now()) / 86400_000);
  if (days <= CERT_WARN_DAYS) open('cert', 'cert', days <= CERT_CRIT_DAYS ? 'crit' : 'warn', { meta: { days, expired: days < 0 }, refresh: true });
  else if (days > CERT_WARN_DAYS + 7) close('cert');
}

// ---------- errori generici ----------
const redact = makeRedactor();
/** Una riga d'errore del registro del servizio. Una sola segnalazione per errore simile, e un tetto all'ora. */
export function onErrorLine(text) {
  if (!enabled('error') || /^\s|^at /.test(text) || text.startsWith('[alerts]')) return;
  const now = sources.now();
  const key = text.replace(/\d+/g, '#').slice(0, 160);
  if (now - (errorSeen.get(key) || 0) < ERROR_SAME_MS) return;
  errorTimes = errorTimes.filter((t) => now - t < 3600_000);
  if (errorTimes.length >= ERROR_MAX_PER_HOUR) return;
  errorTimes.push(now);
  errorSeen.set(key, now);
  if (errorSeen.size > 200) errorSeen.delete(errorSeen.keys().next().value);
  once('error', 'warn', { meta: { text: redact(text).slice(0, 240) } });
}

// ---------- ciclo ----------
export async function evaluate() {
  const run = (name, fn) => Promise.resolve().then(fn).catch((err) => console.warn(`[alerts] controllo ${name} non riuscito: ${err.message}`));
  const a = getSettings().alerts;
  if (!a.enabled) { for (const key of [...active.keys()]) close(key); return; }
  await Promise.all([
    run('disk-host', () => checkDisk('disk-host', 'disk-host', safe(sources.diskHost))),
    run('disk-archive', () => { const sp = sources.archiveEnabled() ? safe(sources.archiveSpace) : null; checkDisk('disk-archive', 'disk-archive', sp && !sp.missing ? sp : null); }),
    run('cam', checkCameras),
    run('battery', checkBattery),
    run('archive', checkArchive),
    run('backup', checkBackup),
    run('cert', checkCert),
  ]);
}
const safe = (fn) => { try { return fn(); } catch { return null; } };

export function start(context) {
  ctx = context;
  // Le righe ancora aperte da prima del riavvio: se la condizione dura, non si riaprono; se è rientrata, si chiudono.
  for (const a of db.activeAlerts()) if (CONDITIONS.includes(a.type)) active.set(a.key, { id: a.id, camId: a.camId, level: a.level, meta: JSON.stringify(a.meta) });
  logBuffer.onError(onErrorLine);
  setTimeout(() => evaluate().catch(() => {}), 20_000).unref(); // all'avvio gli stati delle telecamere hanno bisogno di qualche secondo
  timer = setInterval(() => evaluate().catch(() => {}), TICK_MS);
  timer.unref();
}

export function stop() { clearInterval(timer); }

/** Solo per le prove: azzera la memoria interna. */
export function reset(context = { getCameras: () => [] }) {
  ctx = context;
  active.clear();
  offlineSince.clear();
  errorSeen.clear();
  errorTimes = [];
}
