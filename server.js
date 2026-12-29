// Argo — server.
//  - serve l'interfaccia web (public/) dietro accesso con utente e password
//  - gestisce telecamere (cameras.json), impostazioni, utenti e permessi
//  - avvia go2rtc con la configurazione generata e ne fa da proxy SOLO per i flussi consentiti all'utente
//  - rileva gli eventi delle telecamere e li salva in un database locale
//
// Ambiente: vedi lib/paths.js (DATA_DIR, HOST, PORT, TLS_CERT/TLS_KEY, TRUST_PROXY, WEBRTC_CANDIDATES).
import * as logBuffer from './lib/log-buffer.js'; // per primo: raccoglie i log per il bug report
import * as bugReport from './lib/bug-report.js';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import crypto, { randomBytes, createHash } from 'node:crypto';
import * as reolink from './lib/reolink.js';
import * as eufy from './lib/eufy.js';
import * as eufySettings from './lib/eufy-settings.js';
import * as eufyCloud from './lib/eufy-cloud.js';
import * as eufyLogin from './lib/eufy-login.js';
import * as events from './lib/events.js';
import * as db from './lib/db.js';
import * as recognition from './lib/recognition.js';
import * as transcribe from './lib/transcribe.js';
import * as eufyPush from './lib/eufy-push.js';
import { cleanSkipKinds } from './lib/record-policy.js';
import { cleanAudioFilter, go2rtcAudioFilter } from './lib/audio-filter.js';
import { cleanNotify } from './lib/cam-notify.js';
import { usage } from './lib/usage.js';
import { describeError } from './lib/api-errors.js';
import * as recognitionRoutes from './lib/routes-events.js';
import * as pushRoutes from './lib/routes-push.js';
import * as importRoutes from './lib/routes-import.js';
import * as notify from './lib/notify.js';
import { safeRel, parseRange } from './lib/http-files.js';
import * as hazardLearn from './lib/hazard-learn.js';
import * as privacy from './lib/privacy.js';
import * as auth from './lib/auth.js';
import { getSettings, updateSettings } from './lib/settings.js';
import { parseOrigins, frameAncestors } from './lib/embed.js';
import * as haLib from './lib/homeassistant.js';
import * as netinfo from './lib/netinfo.js';
import * as archive from './lib/archive.js';
import { cleanEnv } from './lib/child-env.js';
import { validateNetwork } from './lib/netconfig.js';
import { listUsb, validateUsb } from './lib/usbdisks.js';
import * as battery from './lib/battery.js';
import * as hazard from './lib/hazard.js';
import * as sysAlerts from './lib/alerts.js';
import * as updates from './lib/updates.js';
import * as secrets from './lib/secrets.js';
import * as live from './lib/live-connections.js';
import * as mdi from './lib/mdi.js';
import * as discovery from './lib/discovery.js';
import { createRouter, CAMERA_PERMS } from './lib/router.js';
import os from 'node:os';
import { AsyncLocalStorage } from 'node:async_hooks';
import { localize, langOf } from './lib/errors-i18n.js';
import { BRANDS, buildSources, normalizeParams, publicBrands, publicCamera } from './lib/brands.js';
import * as hostFallback from './lib/host-fallback.js';
import { ROOT, DATA, GO2RTC_BIN, IS_WINDOWS } from './lib/paths.js';

const PUBLIC = path.join(ROOT, 'public');
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; // mostrata all'amministratore
const CAMERAS_FILE = path.join(DATA, 'cameras.json');
// La configurazione di go2rtc contiene le credenziali delle telecamere in chiaro: sta in una cartella privata di lavoro
// (RuntimeDirectory di systemd, in memoria) e si cancella appena go2rtc l'ha letta, quindi non resta mai nei dati.
const CFG_DIR = (process.env.RUNTIME_DIRECTORY || '').split(':')[0] || fs.mkdtempSync(path.join(os.tmpdir(), 'argo-'));
const GO2RTC_CFG = path.join(CFG_DIR, 'go2rtc.yaml');
fs.rmSync(path.join(DATA, 'go2rtc.yaml'), { force: true }); // versioni precedenti la lasciavano nei dati, con le credenziali

const PORT = Number(process.env.PORT) || 8780;
// Solo questo PC per impostazione predefinita; sul server (CT) l'installazione imposta HOST=0.0.0.0.
const HOST = process.env.HOST || '127.0.0.1';
// Reverse proxy: TRUST_PROXY = indirizzi IP del proxy, separati da virgole (consigliato), oppure "1" (qualunque mittente:
// solo se la porta NON è raggiungibile se non dal proxy). Le intestazioni X-Forwarded-* contano solo dal proxy fidato.
const TRUST_PROXY_RAW = String(process.env.TRUST_PROXY || '').trim();
const TRUST_PROXY = TRUST_PROXY_RAW !== '' && TRUST_PROXY_RAW !== '0';
const TRUSTED_PROXIES = new Set(TRUST_PROXY_RAW === '1' ? [] : TRUST_PROXY_RAW.split(',').map((s) => s.trim().replace(/^::ffff:/, '')).filter(Boolean));
if (TRUST_PROXY_RAW === '1') console.warn('[proxy] TRUST_PROXY=1 accetta X-Forwarded-* da chiunque: indica l\'IP del proxy (TRUST_PROXY=192.168.1.20)');
// Porta solo-loopback (sempre HTTP) da cui ffmpeg legge il video delle Eufy: non è mai raggiungibile dalla rete.
const INTERNAL_PORT = Number(process.env.INTERNAL_PORT) || PORT + 1;
const GO2RTC_API = { host: '127.0.0.1', port: Number(process.env.GO2RTC_API_PORT) || 1984 }; // porta diversa: solo per i test
const WEBRTC_CANDIDATES = (process.env.WEBRTC_CANDIDATES || '').split(',').map((s) => s.trim()).filter(Boolean);

fs.mkdirSync(DATA, { recursive: true });
process.on('unhandledRejection', (err) => console.error('[errore non gestito]', err));

// ---------- telecamere ----------
// Le credenziali (params) stanno cifrate nel file (lib/secrets.js); in memoria sono in chiaro.
const saveCameras = () => {
  const tmp = `${CAMERAS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(secrets.sealCameras(cameras), null, 2), { mode: 0o600 });
  fs.renameSync(tmp, CAMERAS_FILE);
};
let cameras = [];
try {
  const opened = secrets.openCameras(JSON.parse(fs.readFileSync(CAMERAS_FILE, 'utf8')));
  cameras = opened.cameras;
  if (opened.plain && secrets.enabled()) { saveCameras(); console.log('[segreti] credenziali delle telecamere ora cifrate nel file'); }
} catch (err) {
  if (err instanceof secrets.SecretError) {
    // Senza la chiave giusta non si parte: con l'elenco vuoto il primo salvataggio cancellerebbe le telecamere.
    console.error(`[segreti] ${err.message}`);
    process.exit(1);
  }
  if (err.code !== 'ENOENT') { // file illeggibile: lo si conserva a parte invece di sovrascriverlo
    try { fs.renameSync(CAMERAS_FILE, `${CAMERAS_FILE}.bad-${Date.now()}`); console.error(`[telecamere] cameras.json non valido, conservato a parte: ${err.message}`); } catch { /* ignora */ }
  }
  cameras = [];
}
const byId = (id) => cameras.find((c) => c.id === id);

/** Telecamera come la vede `user`: l'amministratore ha tutto, gli altri solo il necessario (niente indirizzi né credenziali). */
function pubFor(user, cam) {
  const level = auth.levelFor(user, cam.id);
  const live = { caps: events.getCaps(cam.id), status: events.getStatus(cam.id), privacy: privacy.get(cam.id), level, batteryLevel: cam.battery ? battery.get(cam.id) : null,
    video: cam.brand === 'eufyp2p' && eufy.rawFormatOf(cam.params?.serial) === 'hevc' ? 'hevc' : null }; // codec noto: l'interfaccia sceglie il flusso
  if (user.role === 'admin') {
    const pub = publicCamera(cam);
    return { ...pub, ha: pub.ha.map((h) => ({ ...h, adminOnly: haLib.needsAdmin(h), path: mdi.pathOf(h.icon), control: haLib.canControl(h.entity), kind: haLib.controlKind(h.entity) })), ...live };
  }
  return {
    id: cam.id, name: cam.name, brand: cam.brand, battery: cam.battery === true, wakeLimit: cam.wakeLimit ?? null,
    alerts: cam.alerts !== false, notify: cam.notify || {}, params: {}, ...live,
    // Icone Home Assistant: senza il nome dell'entità, solo ciò che serve a disegnarle. Quelle riservate agli
    // amministratori (serrature, cancelli…) si vedono ma non si comandano.
    ha: (cam.ha || []).map((h, i) => ({ i, label: h.label, icon: h.icon, path: mdi.pathOf(h.icon), control: haLib.canControl(h.entity) && !haLib.needsAdmin(h), kind: haLib.controlKind(h.entity) })),
  };
}

// ---------- go2rtc ----------
let go2rtc = null;
let restarting = Promise.resolve();
let shuttingDown = false;

const HW_SUFFIX = process.env.GO2RTC_HARDWARE === '1' ? '#hardware' : '';

function writeGo2rtcConfig() {
  const streams = {};
  // Flussi leggeri tenuti sempre collegati: la griglia parte subito invece di
  // rinegoziare RTSP con ogni telecamera a ogni apertura. Mai per le telecamere a batteria.
  const preload = {};
  for (const cam of cameras) {
    if (!BRANDS[cam.brand]) continue;
    // Eufy locale: il video arriva dal protocollo P2P tramite questo server; ffmpeg lo
    // ripubblica su go2rtc. Un solo comando per flusso principale e secondario: entrambi
    // leggono lo stesso percorso interno, che condivide un'unica sessione con la telecamera.
    if (cam.brand === 'eufyp2p') {
      const exec =
        `exec:ffmpeg -hide_banner -loglevel error -avioflags direct -fflags nobuffer -flags low_delay ` +
        `-use_wallclock_as_timestamps 1 -f ${eufy.rawFormatOf(cam.params.serial)} -i http://127.0.0.1:${INTERNAL_PORT}/internal/eufy/${cam.id} ` +
        `-c:v copy -rtsp_transport tcp -f rtsp {output}`;
      streams[`${cam.id}_main`] = exec;
      streams[`${cam.id}_sub`] = exec;
      for (const q of ['main', 'sub']) streams[`${cam.id}_${q}_h264`] = `ffmpeg:${cam.id}_${q}#video=h264${HW_SUFFIX}`; // sempre: l'interfaccia lo usa se il browser non decodifica HEVC
      continue;
    }
    const src = buildSources(cam);
    streams[`${cam.id}_main`] = src.main;
    streams[`${cam.id}_sub`] = src.sub;
    if (cam.brand !== 'demo') {
      // Varianti "_a": stesso video, audio convertito in Opus (il WebRTC non legge l'AAC delle telecamere).
      // Il browser le usa solo per la telecamera selezionata, quindi ffmpeg parte solo per quella.
      // Con il filtro dei rumori fissi attivo (impostazione della telecamera) l'audio si pulisce anche in diretta.
      const af = go2rtcAudioFilter(cam);
      streams[`${cam.id}_main_a`] = `ffmpeg:${cam.id}_main#video=copy#audio=opus${af}`;
      streams[`${cam.id}_sub_a`] = `ffmpeg:${cam.id}_sub#video=copy#audio=opus${af}`;
      // Per i browser che non decodificano H.265 (telecamere che trasmettono in HEVC): conversione in H.264 al volo, solo quando
      // qualcuno apre il flusso. GO2RTC_HARDWARE=1 prova l'accelerazione hardware (serve /dev/dri nel contenitore).
      for (const q of ['main', 'sub']) streams[`${cam.id}_${q}_h264`] = `ffmpeg:${cam.id}_${q}#video=h264#audio=opus${af}${HW_SUFFIX}`;
      // Flusso per parlare (campanello): come il principale ma con l'audio bidirezionale attivo.
      streams[`${cam.id}_talk`] = [...src.main.map((u) => u.replace('#backchannel=0', '')), `ffmpeg:${cam.id}_talk#audio=opus`];
    }
    if (cam.preload !== false && !cam.battery) preload[`${cam.id}_sub`] = 'video&audio';
  }
  const webrtc = { listen: ':8555', ice_servers: [] }; // nessun server STUN esterno: tutto resta in rete locale
  if (WEBRTC_CANDIDATES.length) webrtc.candidates = WEBRTC_CANDIDATES;
  const cfg = {
    api: { listen: `${GO2RTC_API.host}:${GO2RTC_API.port}` },
    rtsp: { listen: '127.0.0.1:8554' },
    // (Legare la porta WebRTC a 127.0.0.1 impedisce la connessione ICE del browser: resta su tutte le interfacce.)
    webrtc,
    log: { level: 'info' },
    streams,
    preload,
  };
  // JSON è YAML valido: evita problemi di quoting con password e URL. Contiene le credenziali delle telecamere.
  fs.writeFileSync(GO2RTC_CFG, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

/** Chiude un processo e i suoi figli (gli ffmpeg avviati da go2rtc). */
function killTree(child) {
  if (!child?.pid) return;
  if (IS_WINDOWS) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL'); // gruppo di processi (il figlio è stato avviato "detached")
  } catch {
    try { child.kill('SIGKILL'); } catch { /* già terminato */ }
  }
}

function killGo2rtc() {
  const child = go2rtc;
  go2rtc = null;
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', resolve);
    killTree(child);
    setTimeout(resolve, 3000);
  });
}

function startGo2rtc() {
  if (!fs.existsSync(GO2RTC_BIN)) {
    console.error(`go2rtc non trovato in ${GO2RTC_BIN}`);
    return;
  }
  writeGo2rtcConfig();
  const child = spawn(GO2RTC_BIN, ['-c', GO2RTC_CFG], { cwd: DATA, env: cleanEnv(), windowsHide: true, detached: !IS_WINDOWS });
  go2rtc = child;
  waitForGo2rtc().then((up) => { if (up) fs.rm(GO2RTC_CFG, { force: true }, () => {}); }); // già letta: non resta su disco
  const log = (d) => { process.stdout.write(`[go2rtc] ${d}`); logBuffer.add('I', `[go2rtc] ${d}`); };
  child.stdout.on('data', log);
  child.stderr.on('data', log);
  child.on('exit', (code) => {
    if (go2rtc !== child || shuttingDown) return;
    console.error(`go2rtc terminato (codice ${code}), riavvio tra 3 s`);
    go2rtc = null;
    setTimeout(() => !go2rtc && !shuttingDown && startGo2rtc(), 3000);
  });
}

// Attende che l'API di go2rtc accetti connessioni (max 5 s), così la pagina
// ricaricata subito dopo un salvataggio non trova il motore video spento.
function waitForGo2rtc() {
  const deadline = Date.now() + 5000;
  return new Promise((resolve) => {
    const attempt = () => {
      const s = net.connect(GO2RTC_API.port, GO2RTC_API.host);
      s.once('connect', () => (s.destroy(), resolve(true)));
      s.once('error', () => {
        s.destroy();
        if (Date.now() > deadline) resolve(false);
        else setTimeout(attempt, 100);
      });
    };
    attempt();
  });
}

// Più modifiche ravvicinate condividono un solo riavvio: ogni riavvio è un nuovo
// accesso a tutte le telecamere, e troppi accessi di fila possono farle bloccare.
let queuedRestart = null;
function restartGo2rtc() {
  if (!queuedRestart) {
    queuedRestart = restarting
      .then(() => new Promise((r) => setTimeout(r, 300)))
      .then(() => hostFallback.checkAll(cameras).catch(() => {})) // indirizzo cablato o Wi-Fi: si sceglie prima di scrivere la configurazione
      .then(() => {
        queuedRestart = null;
        return killGo2rtc();
      })
      .then(startGo2rtc)
      .then(waitForGo2rtc);
    restarting = queuedRestart.catch(() => {});
  }
  return queuedRestart;
}

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  killTree(go2rtc);
  // Cartella temporanea creata da noi (senza RuntimeDirectory di systemd): non deve restare una per ogni avvio.
  if (!process.env.RUNTIME_DIRECTORY) { try { fs.rmSync(CFG_DIR, { recursive: true, force: true }); } catch { /* già tolta */ } }
  try { eufy.closeAll(); } catch { /* si chiude comunque */ }
  setTimeout(() => process.exit(0), 400); // il tempo di spedire i pacchetti di chiusura alle telecamere Eufy
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);

// ---------- richiesta: utilità ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Lingua della richiesta in corso (X-Lang dell'interfaccia, altrimenti Accept-Language): i messaggi d'errore, scritti
// in italiano nel codice, escono tradotti (lib/errors-i18n.js).
const langStore = new AsyncLocalStorage();
const tr = (message) => localize(message, langStore.getStore() || 'it');
function localizeBody(body) {
  const lang = langStore.getStore();
  if (!lang || lang === 'it' || !body || typeof body !== 'object') return body;
  if (typeof body.error === 'string') body = { ...body, error: localize(body.error, lang) };
  const last = body.status?.last;
  if (last?.error) body = { ...body, status: { ...body.status, last: { ...last, error: localize(last.error, lang) } } };
  if (body.last?.error) body = { ...body, last: { ...body.last, error: localize(body.last.error, lang) } }; // copia, rete
  return body;
}

const json = (res, status, body, headers = {}) => {
  body = localizeBody(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
};

const LASTFRAME_DIR = path.join(DATA, 'lastframe');
// Privacy attivata (dall'app, dall'app Reolink o da Home Assistant): l'ultima immagine salvata prima va cancellata,
// altrimenti resterebbe visibile come immagine "offline" della telecamera.
events.bus.on('privacy', ({ camId, on }) => {
  if (on && /^cam_[0-9a-f]{8}$/.test(String(camId))) fs.rm(path.join(LASTFRAME_DIR, `${camId}.jpg`), { force: true }, () => {});
});

function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(new HttpError(413, 'Richiesta troppo grande')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 100_000) {
        reject(new Error('Richiesta troppo grande'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('JSON non valido'));
      }
    });
    req.on('error', reject);
  });
}

const peerIp = (req) => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
/** La richiesta arriva dal reverse proxy fidato (solo allora si leggono le intestazioni X-Forwarded-*). */
const fromProxy = (req) => TRUST_PROXY && (TRUSTED_PROXIES.size === 0 || TRUSTED_PROXIES.has(peerIp(req)));
// X-Forwarded-For: l'ULTIMO indirizzo è quello aggiunto dal proxy (il client che gli ha parlato); i precedenti li scrive
// il client stesso e non valgono nulla (servirebbero solo ad aggirare il blocco dei tentativi di accesso).
const clientIp = (req) => {
  const fwd = fromProxy(req) ? String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean).pop() : '';
  return (fwd || peerIp(req)).replace(/^::ffff:/, '');
};
const isSecure = (req) => serverIsTls || (fromProxy(req) && req.headers['x-forwarded-proto'] === 'https');
const publicHost = (req) => (fromProxy(req) && req.headers['x-forwarded-host']) || req.headers.host;

// Blocca le richieste provenienti da altri siti aperti nel browser (CSRF / WebSocket hijacking).
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === publicHost(req);
  } catch {
    return false;
  }
}

const embedOn = () => getSettings().embed.origins.length > 0;

function securityHeaders(res, req) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const embed = getSettings().embed.origins;
  if (!embed.length) res.setHeader('X-Frame-Options', 'DENY'); // con siti autorizzati vale solo frame-ancestors (X-Frame-Options non sa elencarli)
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; ` +
      `connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors ${frameAncestors(embed)}; form-action 'self'`,
  );
}

const userOf = (req) => auth.userFromToken(auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);

const clampSeconds = (v) => Math.max(0, Math.min(3600, Math.round(Number(v)) || 0));

function cameraFromInput(body, previous) {
  const name = String(body.name || '').trim().slice(0, 60);
  if (!name) throw new Error('Inserisci un nome');
  const brand = previous ? previous.brand : String(body.brand || '');
  const params = normalizeParams(brand, body.params, previous?.params);
  const preload = body.preload !== false;
  // Telecamere a batteria: indicato dall'utente, altrimenti dedotto (SoloCam Eufy T81…; Reolink dal rilevamento).
  let battery = 'battery' in body ? !!body.battery : previous?.battery;
  if (battery === undefined && brand === 'eufyp2p' && /^T81/.test(params.serial || '')) battery = true;
  const wakeLimit = 'wakeLimit' in body
    ? (body.wakeLimit === '' || body.wakeLimit === null ? null : clampSeconds(body.wakeLimit))
    : previous?.wakeLimit ?? null;
  const alerts = 'alerts' in body ? body.alerts !== false : previous?.alerts !== false;
  const saveEvents = 'saveEvents' in body ? body.saveEvents !== false : previous?.saveEvents !== false;
  const cam = { id: previous?.id || `cam_${randomBytes(4).toString('hex')}`, name, brand, params, preload, wakeLimit, alerts, saveEvents };
  if (battery !== undefined) cam.battery = battery;
  const skip = cleanSkipKinds('skipKinds' in body ? body.skipKinds : previous?.skipKinds);
  if (skip.length) cam.skipKinds = skip; // tipi di evento da non registrare
  const audioFilter = cleanAudioFilter('audioFilter' in body ? body.audioFilter : previous?.audioFilter);
  if (audioFilter !== 'off') cam.audioFilter = audioFilter; // filtro dei rumori fissi nell'audio dei filmati
  const notify = cleanNotify('notify' in body ? body.notify : previous?.notify);
  if (Object.keys(notify).length) cam.notify = notify; // avvisi per tipo: sì / no (assente = come le scelte generali)
  if (previous?.ha?.length) cam.ha = previous.ha; // le icone Home Assistant si modificano da un comando a parte
  return cam;
}

// ---------- media degli eventi ----------
const MEDIA_CAM = /^\d{4}-\d{2}-\d{2}\/(cam_[0-9a-f]{8})_/;

function serveMedia(req, res, rel, user) {
  if (user?.kiosk) return res.writeHead(403).end(); // immagini e filmati degli eventi: non per l'utente kiosk
  const relPosix = safeRel(rel);
  if (!relPosix) return res.writeHead(403).end();
  const file = path.join(db.EVENTS_DIR, relPosix);
  if (!file.startsWith(db.EVENTS_DIR + path.sep)) return res.writeHead(403).end();
  // Le immagini e i filmati portano nel nome la telecamera; i volti sono riservati all'amministratore.
  if (user.role !== 'admin') {
    const m = MEDIA_CAM.exec(relPosix); // lo stesso percorso che si apre
    if (!m || auth.levelFor(user, m[1]) < 1) return res.writeHead(403).end();
  }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // Filmato, immagine o anteprima spostati nell'archivio di rete: li si riprende (poi restano un po' in cache) e si servono
      // da lì. Solo se il database dice che sono archiviati: un nome inventato non deve far partire un collegamento al NAS.
      if (archive.isConfigured() && archive.MEDIA_RE.test(relPosix) && db.isMediaArchived(relPosix)) {
        archive.cachedFile(relPosix).then((cached) => sendFile(req, res, cached)).catch((e) => {
          console.error(`[archivio] ${relPosix}: ${e.message}`);
          if (!res.headersSent) res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Archivio non raggiungibile');
        });
        return;
      }
      return res.writeHead(404).end();
    }
    sendFile(req, res, file, st);
  });
}

function sendFile(req, res, file, knownStat) {
  const go = (st) => {
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' };
    const range = parseRange(req.headers.range, st.size);
    if (range === 'invalid') {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }).end();
    } else if (range) {
      const { start, end } = range;
      res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
    } else {
      res.writeHead(200, { ...base, 'Content-Length': st.size });
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    }
  };
  if (knownStat) return go(knownStat);
  fs.stat(file, (err, st) => (err || !st.isFile() ? res.writeHead(404).end() : go(st)));
}

// ---------- API ----------
// Ogni rotta dichiara il proprio permesso (lib/router.js), che handleApi controlla prima di chiamare il gestore.
// Il gestore riceve ctx = { req, res, url, params, user, isAdmin, needAdmin, level, cam } (cam = la telecamera :id).
const api = createRouter();

// ----- accesso -----
api.post('/api/auth/login', 'public', async ({ req, res }) => {
  const body = await readBody(req);
  const device = auth.parseCookies(req.headers.cookie)[auth.DEVICE_COOKIE];
  const { user: u, token, device: nextDevice } = await auth.login(body.username, body.password, { ip: clientIp(req), ua: req.headers['user-agent'], device });
  return json(res, 200, { user: u }, { 'Set-Cookie': [auth.sessionCookie(token, isSecure(req), embedOn()), auth.deviceCookie(nextDevice, isSecure(req), embedOn())] });
});
// Recupero password dell'amministratore dalla pagina di accesso (nessuna sessione richiesta).
api.post('/api/auth/recovery/questions', 'public', async ({ req, res }) => {
  const body = await readBody(req);
  return json(res, 200, { questions: auth.recoveryQuestions(body.username, { ip: clientIp(req) }) });
});
api.post('/api/auth/recovery/reset', 'public', async ({ req, res }) => {
  const body = await readBody(req);
  await auth.recoverPassword(body.username, body.answers, String(body.password || ''), { ip: clientIp(req) });
  return json(res, 200, { ok: true });
});
api.post('/api/auth/logout', 'public', ({ req, res }) => {
  auth.logout(auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);
  return json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie(isSecure(req), embedOn()) });
});
// Accesso automatico dello schermo del server (kiosk): solo da localhost e senza proxy; senza utente kiosk non fa nulla.
// La prova è più stretta del solo indirizzo di chi si collega, perché qui concede un accesso senza password: connessione da
// loopback, nessun reverse proxy configurato né intestazione di proxy (un proxy sulla stessa macchina che non le aggiunge
// farebbe sembrare locale chiunque: con un utente kiosk non va usato un proxy), nome del sito localhost/127.0.0.1/[::1]
// (contro il DNS rebinding) e, se il browser la manda, richiesta dallo stesso sito.
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'x-real-ip', 'via', 'cf-connecting-ip', 'true-client-ip', 'x-forwarded-server'];
const onHostScreen = (req) => {
  if (!['127.0.0.1', '::1'].includes(peerIp(req)) || TRUST_PROXY) return false;
  if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return false;
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return false;
  const origin = req.headers.origin;
  if (origin !== undefined && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) return false; // anche "null"
  const site = req.headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
};
// L'utente kiosk vede solo le telecamere: tra le rotte per utenti non amministratori, solo queste (più quelle per singola
// telecamera, già limitate alla sola visione). Niente eventi, registro, notifiche, cambio password.
const KIOSK_ROUTES = new Set(['/api/auth/me', '/api/host-info', '/api/settings', '/api/battery', '/api/ha/states', '/api/cameras', '/api/events/stream'].map((p) => `GET ${p}`)); // metodo e percorso
// Al massimo 20 accessi kiosk al minuto: un processo locale non può far scadere di continuo la sessione del vero schermo.
let kioskWindow = { start: 0, n: 0 };
const kioskThrottled = () => {
  const now = Date.now();
  if (now - kioskWindow.start > 60_000) kioskWindow = { start: now, n: 0 };
  return ++kioskWindow.n > 20;
};
api.post('/api/auth/kiosk', 'public', ({ req, res }) => {
  const k = onHostScreen(req) && !kioskThrottled() ? auth.kioskLogin({ ip: clientIp(req), ua: req.headers['user-agent'] }) : null;
  if (!k) return json(res, 200, { user: null });
  return json(res, 200, { user: k.user }, { 'Set-Cookie': auth.sessionCookie(k.token, isSecure(req), embedOn()) });
});
api.get('/api/auth/me', 'session', ({ res, user }) => {
  const { sessionHash, ...rest } = user;
  return json(res, 200, { user: rest });
});
api.post('/api/auth/password', 'session', async ({ req, res, user }) => {
  const body = await readBody(req);
  await auth.changeOwnPassword(user, String(body.current || ''), String(body.next || ''));
  return json(res, 200, { ok: true });
});
// Indirizzi per aprire Argo da altri dispositivi: solo a chi la apre dallo schermo del server stesso (localhost), non a
// chi la apre già dalla rete. Con un reverse proxy (connessione dal proxy, non da localhost) non si mostra nulla.
api.get('/api/host-info', 'session', ({ req, res }) => {
  if (!onHostScreen(req)) return json(res, 200, { host: false });
  const addrs = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
  return json(res, 200, { host: true, scheme: serverIsTls ? 'https' : 'http', port: PORT, addresses: addrs });
});
api.get('/api/cert/info', 'public', ({ res }) => json(res, 200, { available: certDownloadAvailable() }));

// ----- amministrazione -----
api.post('/api/admin/generate-password', 'admin', ({ res }) => json(res, 200, { password: auth.randomPassword() }));
api.get('/api/admin/usage', 'admin', ({ res }) => json(res, 200, usage())); // CPU e memoria del contenitore
api.post('/api/admin/bug-report', 'admin', async ({ req, res }) => { // testo già oscurato: lo si rilegge e si allega a mano
  const body = await readBody(req);
  const streams = await fetch(`http://${GO2RTC_API.host}:${GO2RTC_API.port}/api/streams`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => null);
  return json(res, 200, { text: await bugReport.build({ cameras, streams, client: body.client }) });
});
// zone imparate dai falsi allarmi
api.get('/api/admin/hazard-learn', 'admin', ({ res }) => json(res, 200, { regions: hazardLearn.count() }));
api.del('/api/admin/hazard-learn', 'admin', ({ res }) => { hazardLearn.reset(); return json(res, 200, { regions: 0 }); });
// archivio di rete degli eventi più vecchi
const archiveState = () => ({ config: archive.publicConfig(), status: archive.status(), usage: archive.usage(), tools: archive.tools(), mounts: archive.mounts() });
api.get('/api/admin/archive', 'admin', ({ res }) => json(res, 200, archiveState()));
api.put('/api/admin/archive', 'admin', async ({ req, res }) => { archive.setConfig(await readBody(req)); return json(res, 200, archiveState()); });
api.post('/api/admin/archive/test', 'admin', async ({ res }) => { await archive.test(); return json(res, 200, { ok: true }); });
api.post('/api/admin/archive/run', 'admin', ({ res }) => { archive.run({ manual: true }).catch((err) => console.error(`[archivio] ${err.message}`)); return json(res, 200, { status: archive.status() }); });
// riavvio del sistema (contenitore)
const rebootAvailable = () => process.env.REBOOT_HELPER === '1';
api.get('/api/admin/system', 'admin', ({ res }) => json(res, 200, { rebootAvailable: rebootAvailable(), uptime: Math.round(os.uptime()), version: APP_VERSION }));
api.post('/api/admin/system/reboot', 'admin', async ({ req, res, user }) => {
  if (!rebootAvailable()) throw new HttpError(400, 'Il riavvio dall\'app non è attivo su questo sistema', 'NOT_SUPPORTED');
  if ((await readBody(req)).confirm !== true) throw new HttpError(400, 'Conferma mancante');
  console.log(`[sistema] riavvio richiesto da "${user.username}"`);
  fs.writeFileSync(path.join(DATA, 'reboot-request'), String(Date.now()), { mode: 0o600 }); // lo raccoglie l'unità di sistema (root)
  return json(res, 200, { ok: true });
});
// copia di sicurezza su dispositivo esterno (argo-backup, root). L'app non esegue nulla e non scrive fuori dai suoi dati:
// lascia una richiesta (JSON) in DATA/backup-request; l'unità argo-backup.path avvia "argo-backup --request", che gira come
// root, convalida ogni campo (destinazione solo in /mnt, /media, /srv; orari e giorni da elenchi fissi; copia da
// ripristinare solo per nome, dentro la destinazione già configurata) e scrive l'esito in BACKUP_STATUS_DIR.
const backupAvailable = () => process.env.BACKUP_HELPER === '1';
const backupRequestFile = path.join(DATA, 'backup-request');
const BACKUP_STATUS_DIR = process.env.BACKUP_STATUS_DIR || '/var/lib/argo-backup';
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const unescapeMount = (p) => p.replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
const externalMounts = () => { // supporti montati dove la copia può andare (elenco che l'interfaccia propone)
  try {
    const out = [];
    for (const line of fs.readFileSync('/proc/mounts', 'utf8').split('\n')) {
      const [, mp, type] = line.split(' ');
      if (mp && /^\/(mnt|media|srv)\/./.test(unescapeMount(mp))) out.push({ path: unescapeMount(mp), type });
    }
    return out;
  } catch { return []; }
};
const backupState = () => {
  const st = readJson(path.join(BACKUP_STATUS_DIR, 'backup-status.json')) || {};
  return {
    available: backupAvailable(),
    pending: fs.existsSync(backupRequestFile),
    last: st.last || null,
    config: st.config || null,
    configError: st.configError || null,
    backups: st.backups || [],
    destAvailable: st.destAvailable !== false,
    mounts: externalMounts(),
    restore: readJson(path.join(BACKUP_STATUS_DIR, 'restore-status.json')),
  };
};
function backupRequest(payload) {
  if (!backupAvailable()) throw new HttpError(400, 'NOT_SUPPORTED');
  if (fs.existsSync(backupRequestFile)) throw new HttpError(409, 'Una richiesta di copia è già in corso');
  const tmp = `${backupRequestFile}.${process.pid}.tmp`; // scritta intera e poi rinominata: root non la vede a metà
  fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
  fs.renameSync(tmp, backupRequestFile);
}
const pickPass = (v) => {
  if (v === undefined || v === '') return {};
  if (typeof v !== 'string' || v.length < 8 || v.length > 200 || /[\r\n\0]/.test(v)) throw new HttpError(400, 'Password non valida (da 8 a 200 caratteri)');
  return { passphrase: v };
};
api.get('/api/admin/backup', 'admin', ({ res }) => json(res, 200, backupState()));
api.post('/api/admin/backup/run', 'admin', ({ res, user }) => {
  backupRequest({ action: 'run' });
  console.log(`[backup] copia richiesta da "${user.username}"`);
  return json(res, 200, backupState());
});
api.put('/api/admin/backup/config', 'admin', async ({ req, res, user }) => {
  const b = await readBody(req);
  const sch = b.schedule || {};
  if (typeof b.dest !== 'string' || !/^\/(mnt|media|srv)\/[^\0\r\n]+$/.test(b.dest) || b.dest.split('/').includes('..')) throw new HttpError(400, 'Destinazione non valida: scegli una cartella in /mnt, /media o /srv');
  backupRequest({
    action: 'config', dest: b.dest, keep: Number(b.keep), withEvents: b.withEvents === true,
    schedule: { mode: sch.mode, time: sch.time, day: sch.day }, ...pickPass(b.passphrase),
  });
  console.log(`[backup] nuove scelte richieste da "${user.username}"`);
  return json(res, 200, backupState());
});
api.post('/api/admin/backup/restore', 'admin', async ({ req, res, user }) => {
  const b = await readBody(req);
  if (b.confirm !== true) throw new HttpError(400, 'Conferma mancante');
  if (typeof b.file !== 'string' || !/^argo-backup-[A-Za-z0-9._-]+\.tar\.gz\.enc$/.test(b.file)) throw new HttpError(400, 'Copia non valida');
  const pw = pickPass(b.passphrase);
  if (!pw.passphrase) throw new HttpError(400, 'Password non valida (da 8 a 200 caratteri)');
  backupRequest({ action: 'restore', file: b.file, confirm: true, ...pw });
  console.log(`[backup] ripristino di ${b.file} richiesto da "${user.username}"`); // la password non si scrive mai nel log
  return json(res, 200, { ok: true });
});
// cambio dell'indirizzo IP (argo-netconfig, root): stesso schema della copia di sicurezza. L'app non tocca la rete e non
// sceglie file, schede né comandi: lascia una richiesta (JSON) in DATA/netconfig-request; l'unità argo-netconfig.path
// avvia "argo-netconfig --request", che la riconvalida (stesse regole di lib/netconfig.js), applica la modifica, aspetta la
// conferma e, se non arriva (o il computer si riavvia), rimette la rete com'era. L'esito sta in NET_STATUS_DIR.
const netAvailable = () => process.env.NETCONFIG_HELPER === '1';
const netRequestFile = path.join(DATA, 'netconfig-request');
const NET_STATUS_DIR = process.env.NETCONFIG_STATUS_DIR || '/var/lib/argo-netconfig';
const stripV6 = (a) => String(a || '').replace(/^::ffff:/i, '');
const routeGateway = (iface) => { // dal file delle rotte del kernel (indirizzi in esadecimale, byte invertiti)
  try {
    for (const line of fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1)) {
      const [name, dest, gw, flags] = line.split(/\s+/);
      if (name === iface && dest === '00000000' && (Number.parseInt(flags, 16) & 2)) {
        const n = Number.parseInt(gw, 16);
        return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255].join('.');
      }
    }
  } catch { /* gateway non noto */ }
  return null;
};
const resolvers = () => {
  try {
    return [...fs.readFileSync('/etc/resolv.conf', 'utf8').matchAll(/^nameserver\s+(\d{1,3}(?:\.\d{1,3}){3})\s*$/gm)]
      .map((m) => m[1]).filter((a) => !a.startsWith('127.')).slice(0, 3);
  } catch { return []; }
};
const netStatus = () => readJson(path.join(NET_STATUS_DIR, 'network-status.json')) || {};
const netState = (req) => {
  const st = netStatus();
  const iface = st.iface || null;
  const v4 = iface ? (os.networkInterfaces()[iface] || []).find((a) => a.family === 'IPv4' || a.family === 4) : null;
  const pending = st.pending ? { ...st.pending, secondsLeft: Math.max(0, Number(st.pending.deadline) - Math.floor(Date.now() / 1000)) } : null;
  return {
    available: netAvailable() && !!st.backend && !!iface,
    backend: st.backend || null,
    iface,
    mode: st.mode || null,
    current: v4 ? { address: v4.address, prefix: Number(String(v4.cidr || '').split('/')[1]) || null, gateway: routeGateway(iface), dns: resolvers() } : null,
    pending,
    last: st.last || null,
    requestPending: fs.existsSync(netRequestFile),
    // la richiesta è arrivata proprio sul nuovo indirizzo? (la conferma serve a provare che da lì Argo si raggiunge)
    viaNew: pending?.address && req ? stripV6(req.socket.localAddress) === pending.address : null,
    https: !!process.env.TLS_CERT,
  };
};
function netRequest(payload) {
  const tmp = `${netRequestFile}.${process.pid}.tmp`; // scritta intera e poi rinominata: root non la vede a metà
  fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
  fs.renameSync(tmp, netRequestFile);
}
const netReady = () => {
  const st = netStatus();
  if (!netAvailable() || !st.backend || !st.iface) throw new HttpError(400, 'La modifica della rete non è attiva su questo sistema', 'NOT_SUPPORTED');
  if (fs.existsSync(netRequestFile)) throw new HttpError(409, 'Una modifica della rete è già in corso');
  return st;
};
api.get('/api/admin/network', 'admin', ({ req, res }) => json(res, 200, netState(req)));
api.put('/api/admin/network', 'admin', async ({ req, res, user }) => {
  const st = netReady();
  if (st.pending) throw new HttpError(409, 'Una modifica della rete è già in corso');
  const b = await readBody(req);
  const v = validateNetwork({ ...b, iface: st.iface }, [st.iface]); // la scheda la sceglie il sistema, non l'interfaccia
  netRequest({ action: 'apply', ...v });
  console.log(`[rete] cambio di indirizzo richiesto da "${user.username}": ${v.mode}${v.address ? ` ${v.address}/${v.prefix}` : ''}`);
  return json(res, 200, netState(req));
});
api.post('/api/admin/network/confirm', 'admin', ({ req, res, user }) => {
  const st = netReady();
  if (!st.pending) throw new HttpError(409, 'Nessuna modifica della rete da confermare');
  if (!st.pending.address) throw new HttpError(409, 'Una modifica della rete è già in corso');
  // Confermare vuol dire "da qui Argo si raggiunge": la richiesta deve essere arrivata sul nuovo indirizzo.
  if (!fromProxy(req) && stripV6(req.socket.localAddress) !== st.pending.address) throw new HttpError(409, 'Apri Argo dal nuovo indirizzo per confermare');
  netRequest({ action: 'confirm' });
  console.log(`[rete] nuovo indirizzo confermato da "${user.username}"`);
  return json(res, 200, netState(req));
});
api.post('/api/admin/network/revert', 'admin', ({ req, res, user }) => {
  const st = netReady();
  if (!st.pending) throw new HttpError(409, 'Nessuna modifica della rete da confermare');
  netRequest({ action: 'revert' });
  console.log(`[rete] cambio di indirizzo annullato da "${user.username}"`);
  return json(res, 200, netState(req));
});
// dischi USB (argo-usb, root): stesso schema. L'app elenca i dischi con lsblk (non servono privilegi) e, per montare o smontare,
// lascia una richiesta (JSON) in DATA/usb-request con il solo nome della partizione (sdb1): l'unità argo-usb.path avvia
// "argo-usb --request", che la riconvalida contro i dischi visti in quel momento (solo dischi USB con un file system noto, mai
// quello di sistema; smonta solo ciò che ha montato in /mnt/usb-…). Nulla si monta da solo. L'esito sta in USB_STATUS_DIR.
const usbAvailable = () => process.env.USB_HELPER === '1';
const usbRequestFile = path.join(DATA, 'usb-request');
const USB_STATUS_DIR = process.env.USB_STATUS_DIR || '/var/lib/argo-usb';
const usbState = () => {
  const available = usbAvailable();
  const last = readJson(path.join(USB_STATUS_DIR, 'usb-status.json'))?.last || null;
  const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
  return {
    available,
    disks: available ? listUsb().map((d) => ({
      name: d.name, size: d.size, fstype: d.fstype, label: d.label, model: d.model, mountpoint: d.mountpoint, ours: d.ours,
      folder: d.ours && isDir(`${d.mountpoint}/Argo`) ? `${d.mountpoint}/Argo` : null, // dove l'app può scrivere (archivio, copie)
    })) : [],
    requestPending: fs.existsSync(usbRequestFile),
    last: last && Date.now() - Date.parse(last.at) < 10 * 60_000 ? last : null, // un esito vecchio non interessa più
  };
};
const usbDo = (action, verb) => async ({ req, res, user }) => {
  if (!usbAvailable()) throw new HttpError(400, 'La gestione dei dischi USB non è attiva su questo sistema', 'NOT_SUPPORTED');
  if (fs.existsSync(usbRequestFile)) throw new HttpError(409, 'Un\'operazione sui dischi è già in corso');
  const { part } = validateUsb({ action, device: (await readBody(req)).device }, listUsb());
  const tmp = `${usbRequestFile}.${process.pid}.tmp`; // scritta intera e poi rinominata: root non la vede a metà
  fs.writeFileSync(tmp, JSON.stringify({ action, device: part.name }), { mode: 0o600 });
  fs.renameSync(tmp, usbRequestFile);
  console.log(`[usb] ${verb} di ${part.name} richiesto da "${user.username}"`);
  return json(res, 200, usbState());
};
api.get('/api/admin/usb', 'admin', ({ res }) => json(res, 200, usbState()));
api.post('/api/admin/usb/mount', 'admin', usbDo('mount', 'montaggio'));
api.post('/api/admin/usb/umount', 'admin', usbDo('umount', 'smontaggio'));
// Aggiornamento di Argo da GitHub (argo-update, root): stesso schema. L'app controlla ogni sera l'ultima versione (lib/updates.js) e,
// solo quando l'amministratore conferma, lascia in DATA/update-request il solo tag (vANNO.MESE.NUMERO) di quella che ha trovato.
// L'unità argo-update.path avvia "argo-update --request", che riconvalida il tag, scarica da github.com il pacchetto di QUEL tag
// (indirizzo e repository stanno nello script, non nella richiesta), fa la copia di sicurezza, applica install.sh --update, verifica
// che il servizio riparta e altrimenti ripristina la copia. L'esito sta in UPDATE_STATUS_DIR.
const updateAvailable = () => process.env.UPDATE_HELPER === '1';
const updateRequestFile = path.join(DATA, 'update-request');
const UPDATE_STATUS_DIR = process.env.UPDATE_STATUS_DIR || '/var/lib/argo-update';
const updateState = () => {
  const st = readJson(path.join(UPDATE_STATUS_DIR, 'update-status.json'));
  return {
    ...updates.getState(),
    helper: updateAvailable(),
    requestPending: fs.existsSync(updateRequestFile),
    status: st && typeof st === 'object' ? {
      // "in corso" da oltre 40 minuti: il servizio di aggiornamento si è interrotto (riavvio del sistema…), non blocca più nulla
      state: st.state === 'running' && Date.now() - Date.parse(st.at) > 40 * 60_000 ? 'failed' : ['running', 'done', 'failed'].includes(st.state) ? st.state : 'failed',
      step: String(st.step || '').slice(0, 20), tag: String(st.tag || '').slice(0, 20), from: String(st.from || '').slice(0, 20),
      at: String(st.at || '').slice(0, 30), error: String(st.error || '').slice(0, 20), rolledBack: st.rolledBack === true,
    } : null,
  };
};
api.get('/api/admin/update', 'admin', ({ res }) => json(res, 200, updateState()));
api.post('/api/admin/update/check', 'admin', async ({ res }) => { await updates.checkNow(); return json(res, 200, updateState()); });
api.post('/api/admin/update/apply', 'admin', async ({ req, res, user }) => {
  if (!updateAvailable()) throw new HttpError(400, "L'aggiornamento dall'app non è attivo su questo sistema", 'NOT_SUPPORTED');
  const cur = updateState();
  if (cur.requestPending || cur.status?.state === 'running') throw new HttpError(409, "Un aggiornamento è già in corso");
  const tag = String((await readBody(req)).tag || '');
  if (!cur.available || !cur.latest || tag !== cur.latest.tag) throw new HttpError(409, 'La versione da installare non è più quella proposta: ricontrolla');
  const tmp = `${updateRequestFile}.${process.pid}.tmp`; // scritta intera e poi rinominata: root non la vede a metà
  fs.writeFileSync(tmp, tag, { mode: 0o600 });
  fs.renameSync(tmp, updateRequestFile);
  console.log(`[aggiornamento] ${updates.getState().current} → ${tag} richiesto da "${user.username}"`);
  return json(res, 200, updateState());
});
// password per scaricare il certificato dai telefoni
api.get('/api/admin/cert-password', 'admin', ({ res }) => json(res, 200, { set: auth.certPasswordSet(), tls: certFileOk() }));
api.put('/api/admin/cert-password', 'admin', async ({ req, res }) => {
  await auth.setCertPassword(String((await readBody(req)).password || ''));
  return json(res, 200, { set: true, tls: certFileOk() });
});
api.del('/api/admin/cert-password', 'admin', ({ res }) => { auth.clearCertPassword(); return json(res, 200, { set: false, tls: certFileOk() }); });
// domande di recupero dell'amministratore che sta operando
api.get('/api/admin/recovery', 'admin', ({ res, user }) => json(res, 200, auth.recoveryStatus(user)));
api.put('/api/admin/recovery', 'admin', async ({ req, res, user }) => {
  const body = await readBody(req);
  await auth.setRecovery(user, body.current, body.items);
  return json(res, 200, auth.recoveryStatus(user));
});
api.del('/api/admin/recovery', 'admin', async ({ req, res, user }) => {
  await auth.clearRecovery(user, (await readBody(req)).current);
  return json(res, 200, auth.recoveryStatus(user));
});
// utenti
api.get('/api/admin/users', 'admin', ({ res }) => json(res, 200, { users: auth.listUsers(), cameras: cameras.map((c) => ({ id: c.id, name: c.name, brand: c.brand })) }));
api.post('/api/admin/users', 'admin', async ({ req, res }) => json(res, 201, await auth.createUser(await readBody(req))));
/** Utente :uid dell'indirizzo (404 se non esiste). */
const targetUser = ({ params }) => {
  const id = Number(params.uid);
  if (!db.getUserById(id)) throw new HttpError(404, 'Utente non trovato', 'NOT_FOUND');
  return id;
};
api.put('/api/admin/users/:uid', 'admin', async (ctx) => {
  const id = targetUser(ctx);
  return json(ctx.res, 200, auth.updateUser(id, await readBody(ctx.req), ctx.user));
});
api.del('/api/admin/users/:uid', 'admin', (ctx) => { auth.deleteUser(targetUser(ctx), ctx.user); return json(ctx.res, 200, { ok: true }); });
api.post('/api/admin/users/:uid/password', 'admin', async (ctx) => {
  const id = targetUser(ctx);
  const body = await readBody(ctx.req);
  await auth.resetPassword(id, String(body.password || ''), { mustChange: body.mustChange !== false });
  return json(ctx.res, 200, { ok: true });
});
api.put('/api/admin/users/:uid/cameras', 'admin', async (ctx) => {
  const id = targetUser(ctx);
  auth.setCameraAccess(id, (await readBody(ctx.req)).levels, cameras.map((c) => c.id));
  return json(ctx.res, 200, { ok: true });
});
api.post('/api/admin/users/:uid/revoke', 'admin', (ctx) => { auth.revokeSessions(targetUser(ctx)); return json(ctx.res, 200, { ok: true }); });

api.get('/api/brands', 'admin', ({ res }) => json(res, 200, publicBrands()));

// ----- impostazioni -----
api.get('/api/settings', 'user', ({ res, isAdmin }) => {
  const s = getSettings();
  return json(res, 200, isAdmin ? s : { wakeLimit: s.wakeLimit, flash: s.flash, doorbell: s.doorbell });
});
api.put('/api/settings', 'admin', async ({ req, res }) => {
  const body = await readBody(req);
  if (body.embed && 'origins' in body.embed) {
    const { bad } = parseOrigins(body.embed.origins);
    if (bad.length) throw new HttpError(400, `Indirizzo non valido: ${bad[0]}`);
  }
  return json(res, 200, updateSettings(body));
});

api.get('/api/battery', 'user', ({ res, level }) => { // ultimo livello noto delle telecamere a batteria visibili
  const out = {};
  for (const c of cameras) if (c.battery && level(c.id) > 0) out[c.id] = battery.get(c.id);
  return json(res, 200, out);
});

// ----- Home Assistant -----
api.get('/api/ha/states', 'user', ({ res, level }) => {
  // Stati delle icone, solo per le telecamere che l'utente può vedere.
  const out = {};
  for (const c of cameras) {
    if (level(c.id) < 1 || !c.ha?.length) continue;
    out[c.id] = c.ha.map((h, i) => ({ i, ...haLib.stateOf(h.entity) }));
    for (const s of out[c.id]) delete s.name; // il nome dell'entità non serve (c'è l'etichetta)
  }
  return json(res, 200, { ok: haLib.status().ok, cameras: out });
});
api.get('/api/ha/config', 'admin', ({ res }) => json(res, 200, { ...haLib.publicConfig(), ...haLib.status() }));
api.put('/api/ha/config', 'admin', async ({ req, res }) => {
  const body = await readBody(req);
  return json(res, 200, haLib.setConfig({ url: body.url, token: body.token }));
});
api.del('/api/ha/config', 'admin', ({ res }) => json(res, 200, haLib.clearConfig()));
api.post('/api/ha/test', 'admin', async ({ res }) => json(res, 200, await haLib.test()));
api.get('/api/ha/entities', 'admin', async ({ res }) => json(res, 200, { entities: await haLib.entities() }));

// ----- Eufy: rilevamento in rete -----
api.get('/api/eufy/discover', 'admin', async ({ res, url }) => {
  const known = cameras.filter((c) => c.brand === 'eufyp2p');
  const found = url.searchParams.get('scan') === '0' ? [] : await eufy.discover({ ms: 4000, hosts: known.map((c) => c.params.host) });
  const devices = eufy.accountDevices().map((d) => {
    const hit = found.find((f) => f.serial === d.serial);
    const cam = known.find((c) => c.params.serial === d.serial);
    return { serial: d.serial, name: d.name, ip: hit?.ip || null, online: !!hit, camId: cam?.id || null, camName: cam?.name || null };
  });
  const unknown = found.filter((f) => !f.serial).map((f) => ({ ip: f.ip }));
  return json(res, 200, { configured: eufy.isConfigured(), devices, unknown });
});
// ----- elenco dei canali di un hub/NVR Reolink, per scegliere il canale nel modulo della telecamera -----
api.post('/api/reolink/channels', 'admin', async ({ req, res }) => {
  const body = await readBody(req);
  const host = String(body.host || '').trim();
  if (!/^[A-Za-z0-9._-]+$/.test(host)) throw new HttpError(400, 'Indirizzo non valido (solo IP o nome host)');
  const onHost = cameras.filter((c) => c.brand === 'reolink' && c.params.host === host);
  // Credenziali scritte nel modulo, altrimenti quelle di una telecamera già aggiunta sullo stesso hub (restano sul server)
  let cam = null;
  if (body.password) cam = { id: null, params: { host, username: String(body.username || 'admin'), password: String(body.password) } };
  else if (onHost.length) cam = onHost[0];
  if (!cam) throw new HttpError(400, 'Indica utente e password dell\'hub per elencare i canali');
  const list = await reolink.allChannels(cam);
  const usedBy = (n) => onHost.find((c) => (Number(c.params.channel) || 1) === n && c.id !== body.excludeId)?.name || null;
  return json(res, 200, { host, channels: list.map((c) => ({ ...c, usedBy: usedBy(c.channel) })) });
});
// ----- ricerca automatica di telecamere nella rete (finestra "Nuova telecamera") -----
api.post('/api/discovery', 'admin', async ({ req, res }) => {
  const body = await readBody(req).catch(() => ({}));
  // Telecamere Reolink collegate a un hub/NVR: si chiede all'hub l'elenco dei canali con le credenziali di una
  // telecamera già aggiunta sullo stesso hub, oppure con quelle scritte nel modulo (hub non ancora aggiunto).
  const reolinkCams = cameras.filter((c) => c.brand === 'reolink' && c.params.host);
  const hubs = [];
  const seenHosts = new Set();
  for (const c of reolinkCams) if (!seenHosts.has(c.params.host)) { seenHosts.add(c.params.host); hubs.push({ cam: c, id: c.id }); }
  const typed = body?.reolink;
  if (typed && /^[A-Za-z0-9._-]+$/.test(String(typed.host || '')) && typed.password && !seenHosts.has(typed.host)) {
    hubs.push({ cam: { id: null, params: { host: String(typed.host), username: String(typed.username || 'admin'), password: String(typed.password) } }, id: null });
  }
  const id = discovery.start({
    known: discovery.knownHosts(cameras, eufy.hostOf),
    accountSerials: new Map(eufy.accountDevices().filter((d) => d.did).map((d) => [d.did, d.serial])),
    knownSerials: new Set(cameras.filter((c) => c.brand === 'eufyp2p').map((c) => c.params.serial)),
    hubs,
    knownChannels: new Set(reolinkCams.map((c) => `${c.params.host}|${Number(c.params.channel) || 1}`)),
    listChannels: reolink.pairedChannels,
  });
  return json(res, 200, { id });
});
const discoveryJob = (job) => {
  const st = discovery.status(job);
  if (!st) throw new HttpError(404, 'Non trovato');
  return st;
};
api.get('/api/discovery/:job', 'admin', ({ res, params }) => json(res, 200, discoveryJob(params.job)));
api.del('/api/discovery/:job', 'admin', ({ res, params }) => { discoveryJob(params.job); discovery.cancel(params.job); return json(res, 200, { ok: true }); });
// ----- Eufy: accesso al cloud dalle impostazioni (account, sveglia delle batterie) -----
api.get('/api/eufy/cloud', 'admin', ({ res }) => json(res, 200, { available: eufyLogin.available(), configured: eufy.isConfigured(), push: eufyPush.status(), ...eufyCloud.status() }));
api.del('/api/eufy/cloud', 'admin', ({ res }) => { eufyCloud.disconnect(); return json(res, 200, { ok: true }); });
api.post('/api/eufy/login', 'admin', async ({ req, res }) => {
  const stepResult = await eufyLogin.step(await readBody(req));
  if (stepResult?.status === 'done') eufyPush.restart(); // nuova sessione Eufy: si riaprono le notifiche
  return json(res, 200, stepResult);
});

// ----- riconoscimento, soggetti ed eventi (lib/routes-events.js) -----
recognitionRoutes.register(api, { json, readBody, HttpError, getCameras: () => cameras, byId });

// ----- notifiche push (lib/routes-push.js) -----
pushRoutes.register(api, { json, readBody, HttpError });

// ----- importazione di video da un disco esterno (lib/routes-import.js) -----
importRoutes.register(api, { json, readBody, HttpError, byId });

// ----- telecamere -----
api.get('/api/cameras', 'user', ({ res, user, level }) => json(res, 200, cameras.filter((c) => level(c.id) > 0).map((c) => pubFor(user, c))));
api.put('/api/cameras/order', 'admin', async ({ req, res }) => { // prima di /api/cameras/:id
  const ids = (await readBody(req)).ids;
  if (!Array.isArray(ids)) throw new Error('Ordine non valido');
  const rank = (c) => (ids.indexOf(c.id) < 0 ? Infinity : ids.indexOf(c.id));
  cameras.sort((a, b) => rank(a) - rank(b));
  saveCameras();
  return json(res, 200, { ok: true });
});
api.post('/api/cameras', 'admin', async ({ req, res, user }) => {
  const input = await readBody(req);
  // Canale di un hub Reolink trovato dalla ricerca: utente e password sono quelli di una telecamera già aggiunta
  // sullo stesso hub (non passano dal browser).
  const src = input.copyCredentialsFrom ? byId(String(input.copyCredentialsFrom)) : null;
  if (src && src.brand === 'reolink' && input.brand === 'reolink' && src.params.host === input.params?.host) {
    input.params = { ...input.params, username: input.params.username || src.params.username, password: input.params.password || src.params.password };
  }
  const cam = cameraFromInput(input);
  cameras.push(cam);
  saveCameras();
  await restartGo2rtc();
  events.refresh();
  return json(res, 201, pubFor(user, cam));
});

// Ultima immagine in diretta di una telecamera: la manda il browser che la sta guardando (circa una al minuto) e si
// mostra, dipinta di verde, quando la telecamera è offline o spenta. Con la privacy attiva non si conserva né si mostra
// alcuna immagine (lo stato sta in lib/privacy.js).
const lastframeFile = (cam) => path.join(LASTFRAME_DIR, `${cam.id}.jpg`);
const privateNow = (cam) => privacy.get(cam.id)?.on === true;
api.get('/api/cameras/:id/lastframe', 'view', ({ res, cam }) => {
  if (privateNow(cam)) throw new HttpError(404, 'Non trovato');
  const file = lastframeFile(cam);
  let st;
  try { st = fs.statSync(file); } catch { throw new HttpError(404, 'Non trovato'); }
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': st.size, 'Cache-Control': 'no-cache', 'X-Taken': String(Math.round(st.mtimeMs)) });
  return fs.createReadStream(file).pipe(res);
});
// Chi può solo guardare non cambia ciò che vedono gli altri: serve il controllo.
api.put('/api/cameras/:id/lastframe', 'control', async ({ req, res, cam }) => {
  if (privateNow(cam)) return json(res, 200, { skipped: true }); // con la privacy attiva non si conserva nulla
  const file = lastframeFile(cam);
  const buf = await readRaw(req, 400_000);
  if (buf.length < 500 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new HttpError(400, 'Immagine non valida');
  try { if (Date.now() - fs.statSync(file).mtimeMs < 45_000) return json(res, 200, { skipped: true }); } catch { /* prima immagine */ }
  fs.mkdirSync(LASTFRAME_DIR, { recursive: true });
  fs.writeFileSync(file, buf);
  return json(res, 200, { ok: true });
});

api.post('/api/cameras/:id/wake', 'view', async ({ res, cam, user }) => {
  if (user.kiosk) throw new HttpError(403, 'Riservato agli amministratori', 'FORBIDDEN'); // sveglia la batteria: non è solo visione
  // Eufy: la telecamera va svegliata dal server (può richiedere decine di secondi).
  // Reolink: è l'hub a svegliarla quando si apre il flusso, non serve altro.
  if (cam.brand === 'eufyp2p') await eufy.wake(cam);
  else if (cam.brand === 'reolink' && cam.battery && (await reolink.channelOnline(cam).catch(() => null)) === false) {
    throw new HttpError(409, "La telecamera risulta offline per l'hub (batteria scarica o fuori portata)", 'CAM_OFFLINE');
  }
  return json(res, 200, { ok: true });
});

// indirizzo, rete e segnale
api.get('/api/cameras/:id/network', 'camAdmin', async ({ res, cam }) => json(res, 200, await netinfo.getInfo(cam)));
api.post('/api/cameras/:id/reboot', 'camAdmin', async ({ res, cam }) => { // riavvio della telecamera, dove possibile
  try {
    return json(res, 200, await netinfo.reboot(cam));
  } catch (err) {
    if (err.message === 'NOT_SUPPORTED') throw new HttpError(400, 'Questa telecamera non si può riavviare da qui', 'NOT_SUPPORTED');
    throw err;
  }
});

// Icone Home Assistant: l'elenco lo decide l'amministratore; accendere/spegnere richiede il controllo della telecamera.
api.put('/api/cameras/:id/ha', 'camAdmin', async ({ req, res, user, cam }) => {
  const items = haLib.cleanItems((await readBody(req)).items);
  if (items.length) cam.ha = items; else delete cam.ha;
  saveCameras();
  return json(res, 200, pubFor(user, cam));
});
api.post('/api/cameras/:id/ha/:i/power', 'control', async ({ req, res, params, cam, needAdmin }) => {
  const item = cam.ha?.[Number(params.i)];
  if (!item) throw new HttpError(404, 'Icona non trovata');
  if (haLib.needsAdmin(item)) needAdmin(); // serrature, cancelli… (scelta dell'amministratore per ogni icona)
  const { on } = await readBody(req);
  const st = await haLib.setPower(item.entity, on === true);
  return json(res, 200, { i: Number(params.i), state: st.state, available: st.available });
});

api.post('/api/cameras/:id/privacy', 'control', async ({ req, res, cam }) => {
  if (cam.brand !== 'reolink') throw new HttpError(400, 'Modalità privacy disponibile solo per telecamere Reolink');
  const body = await readBody(req);
  return json(res, 200, await privacy.set(cam, body.enable === true));
});

const eufyOnly = (cam) => { if (cam.brand !== 'eufyp2p') throw new HttpError(400, 'Disponibile solo per telecamere Eufy'); };
api.get('/api/cameras/:id/eufy/settings', 'control', async ({ res, cam }) => { eufyOnly(cam); return json(res, 200, await eufySettings.getSettings(cam)); });
api.post('/api/cameras/:id/eufy/set', 'control', async ({ req, res, cam }) => {
  eufyOnly(cam);
  const body = await readBody(req);
  return json(res, 200, await eufySettings.setSetting(cam, String(body.key), body.value));
});

const reolinkOnly = (cam) => { if (cam.brand !== 'reolink') throw new HttpError(400, 'Disponibile solo per telecamere Reolink'); };
api.get('/api/cameras/:id/reolink/settings', 'control', async ({ res, cam }) => { reolinkOnly(cam); return json(res, 200, await reolink.getSettings(cam)); });
api.get('/api/cameras/:id/reolink/channels', 'camAdmin', async ({ res, cam }) => { reolinkOnly(cam); return json(res, 200, await reolink.channels(cam)); });
api.post('/api/cameras/:id/reolink/set', 'control', async ({ req, res, cam }) => {
  reolinkOnly(cam);
  const body = await readBody(req);
  return json(res, 200, await reolink.setGroup(cam, String(body.group), body.changes));
});
api.post('/api/cameras/:id/reolink/ptz', 'control', async ({ req, res, cam }) => { reolinkOnly(cam); return json(res, 200, await reolink.ptz(cam, await readBody(req))); });
api.post('/api/cameras/:id/reolink/action', 'control', async ({ req, res, cam }) => { reolinkOnly(cam); return json(res, 200, await reolink.action(cam, await readBody(req))); });

api.put('/api/cameras/:id', 'camAdmin', async ({ req, res, user, cam }) => {
  reolink.forgetSession(cam);
  eufy.stopCamera(cam.id);
  const updated = cameraFromInput(await readBody(req), cam);
  const index = cameras.indexOf(cam); // dopo la lettura: nel frattempo l'elenco può essere cambiato
  if (index < 0) throw new HttpError(404, 'Telecamera non trovata');
  cameras[index] = updated;
  saveCameras();
  await restartGo2rtc();
  events.refresh();
  return json(res, 200, pubFor(user, updated));
});
api.del('/api/cameras/:id', 'camAdmin', async ({ res, cam }) => {
  eufy.stopCamera(cam.id);
  cameras.splice(cameras.indexOf(cam), 1);
  saveCameras();
  auth.removeCamera(cam.id);
  await restartGo2rtc();
  return json(res, 200, { ok: true });
});

async function handleApi(req, res, url) {
  const user = req.user;
  if (req.method !== 'GET' && !sameOrigin(req)) throw new HttpError(403, 'Origine non consentita');
  const hit = api.match(req.method, url.pathname);
  if (!hit) throw user ? new HttpError(404, 'Non trovato') : new HttpError(401, 'Accesso richiesto', 'UNAUTHENTICATED');
  const { route, params } = hit;
  const isAdmin = user?.role === 'admin';
  const needAdmin = () => { if (!isAdmin) throw new HttpError(403, 'Riservato agli amministratori', 'FORBIDDEN'); };
  const level = (id) => auth.levelFor(user, id);
  const ctx = { req, res, url, params, user, isAdmin, needAdmin, level, cam: null };
  if (route.perm !== 'public') {
    if (!user) throw new HttpError(401, 'Accesso richiesto', 'UNAUTHENTICATED');
    if (user.mustChange && route.perm !== 'session') throw new HttpError(403, 'Devi cambiare la password prima di continuare', 'MUST_CHANGE_PASSWORD');
    if (user.kiosk && (route.perm === 'user' || route.perm === 'session') && !KIOSK_ROUTES.has(`${req.method} ${url.pathname}`)) throw new HttpError(403, 'Riservato agli amministratori', 'FORBIDDEN');
    if (route.perm === 'admin' || route.perm === 'camAdmin') needAdmin();
    if (CAMERA_PERMS.has(route.perm)) {
      ctx.cam = byId(params.id);
      // Senza accesso la telecamera risulta inesistente.
      if (!ctx.cam || level(params.id) < 1) throw new HttpError(404, 'Telecamera non trovata');
      if (route.perm === 'control' && level(params.id) < 2) throw new HttpError(403, 'Non hai il permesso di controllare questa telecamera', 'FORBIDDEN');
    }
  }
  return route.handler(ctx);
}

function apiError(res, err) {
  if (err instanceof HttpError) return json(res, err.status, { error: err.message, code: err.code });
  if (err instanceof auth.AuthError) {
    const status = err.code === 'INVALID' ? 401 : err.code === 'LOCKED' ? 429 : err.code === 'BUSY' ? 503 : err.code === 'NOT_FOUND' ? 404 : 400;
    return json(res, status, { error: err.message, code: err.code, retryAfter: err.retryAfter }, err.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {});
  }
  const d = describeError(err);
  if (d.internal) console.error('[api]', err);
  if (res.headersSent) return res.destroy(); // risposta già iniziata (es. un filmato): si chiude
  return json(res, d.status, { error: d.message, code: d.code });
}

// ---------- proxy verso go2rtc ----------
// Dal browser passano solo il player e i flussi delle telecamere consentite: mai gli altri percorsi di go2rtc
// (configurazione, elenco dei flussi) né sorgenti arbitrarie (src=rtsp://…), che permetterebbero di far aprire
// indirizzi qualsiasi al server.
const STREAM_RE = /^(cam_[0-9a-f]{8})_(main|sub|main_a|sub_a|main_h264|sub_h264|talk)$/;
// Il video passa solo dal WebSocket (/api/ws), che il server registra e chiude quando il permesso sparisce. L'offerta
// WebRTC diretta (POST /api/webrtc) non è usata dall'interfaccia e aprirebbe un collegamento che il server non vede.
const GO2RTC_PATHS = new Set(['/api/ws', '/api/frame.jpeg']);

function go2rtcAllowed(user, method, url) {
  const p = url.pathname.slice('/go2rtc'.length);
  if (p === '/video-rtc.js') return method === 'GET'; // solo codice del player: serve anche prima del cambio password
  if (user.mustChange) return false;
  if (!GO2RTC_PATHS.has(p)) return false;
  if (method !== 'GET') return false;
  const srcs = url.searchParams.getAll('src');
  if (srcs.length !== 1) return false;
  const m = STREAM_RE.exec(srcs[0]);
  if (!m || !byId(m[1])) return false;
  return auth.levelFor(user, m[1]) >= (m[2] === 'talk' ? 2 : 1); // parlare richiede il controllo della telecamera
}

function proxyHttp(req, res, url) {
  const headers = { ...req.headers, host: `${GO2RTC_API.host}:${GO2RTC_API.port}` };
  delete headers.cookie; // il cookie di sessione non deve mai arrivare a go2rtc
  delete headers.authorization;
  const upstream = http.request(
    { ...GO2RTC_API, method: req.method, path: url.pathname.slice('/go2rtc'.length) + url.search, headers },
    (up) => {
      res.writeHead(up.statusCode, up.headers);
      up.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (!res.headersSent) json(res, 502, { error: 'Motore video non raggiungibile' });
    else res.destroy();
  });
  req.pipe(upstream);
}

// ---------- certificato per i telefoni ----------
// Si scarica il certificato dell'autorità locale (CERT_DOWNLOAD) se c'è, altrimenti quello del server.
const certPath = () => process.env.CERT_DOWNLOAD || process.env.TLS_CERT;
const certFileOk = () => { try { return !!certPath() && fs.statSync(certPath()).isFile(); } catch { return false; } };
const certDownloadAvailable = () => certFileOk() && auth.certPasswordSet();

function readForm(req, limit = 4000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Richiesta troppo grande')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

/** Profilo di configurazione Apple che installa il certificato come autorità attendibile (UUID fissi: reinstallare lo sostituisce). */
function iosProfile(pem) {
  const cert = new crypto.X509Certificate(pem);
  const hex = createHash('sha256').update(cert.raw).digest('hex');
  const uuid = (o) => `${hex.slice(o, o + 8)}-${hex.slice(o + 8, o + 12)}-${hex.slice(o + 12, o + 16)}-${hex.slice(o + 16, o + 20)}-${hex.slice(o + 20, o + 32)}`.toUpperCase();
  const der = cert.raw.toString('base64').replace(/(.{64})/g, '$1\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key><string>cam-app.crt</string>
      <key>PayloadContent</key>
      <data>${der}</data>
      <key>PayloadDescription</key><string>Certificato del server Argo</string>
      <key>PayloadDisplayName</key><string>Argo</string>
      <key>PayloadIdentifier</key><string>app.camapp.certificate.${hex.slice(0, 12)}</string>
      <key>PayloadType</key><string>com.apple.security.root</string>
      <key>PayloadUUID</key><string>${uuid(0)}</string>
      <key>PayloadVersion</key><integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key><string>Fa riconoscere come attendibile il server Argo su questo dispositivo.</string>
  <key>PayloadDisplayName</key><string>Argo</string>
  <key>PayloadIdentifier</key><string>app.camapp.profile.${hex.slice(0, 12)}</string>
  <key>PayloadRemovalDisallowed</key><false/>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadUUID</key><string>${uuid(32)}</string>
  <key>PayloadVersion</key><integer>1</integer>
</dict>
</plist>
`;
}

/** POST /cert/download: con la password giusta scarica il certificato pubblico (mai la chiave). */
async function certDownload(req, res) {
  const back = (code) => res.writeHead(303, { Location: `/cert.html?e=${code}`, 'Cache-Control': 'no-store' }).end();
  if (!sameOrigin(req)) return back('origin');
  if (!certDownloadAvailable()) return back('off');
  let form;
  try { form = await readForm(req); } catch { return back('bad'); }
  try {
    await auth.verifyCertPassword(form.get('password'), { ip: clientIp(req) });
  } catch (err) {
    return back(err.code === 'LOCKED' ? 'locked' : 'bad');
  }
  // iPhone/iPad: un profilo di configurazione (.mobileconfig) si installa con un tocco, senza passare dalle impostazioni
  // per cercare il file. Resta solo da attivare la fiducia in Impostazioni (iOS non permette di farlo da un profilo).
  const format = form.get('format') === 'ios' || (form.get('format') !== 'crt' && /iPhone|iPad|iPod/.test(req.headers['user-agent'] || '')) ? 'ios' : 'crt';
  try { certPayload(format); } catch { return back('bad'); }
  // Il file non si manda come risposta al modulo: Safari su iOS, dopo "Consenti", richiede di nuovo lo stesso indirizzo
  // (con GET) e avrebbe trovato "non trovato". Si risponde con un rinvio a un indirizzo temporaneo, scaricabile
  // più volte per 10 minuti.
  const token = randomBytes(16).toString('hex');
  certTokens.set(token, { format, exp: Date.now() + 10 * 60_000 });
  for (const [k, v] of certTokens) if (v.exp < Date.now()) certTokens.delete(k);
  res.writeHead(303, { Location: `/cert/get/${token}`, 'Cache-Control': 'no-store' }).end();
}

const certTokens = new Map(); // token -> { format, exp }

function certPayload(format) {
  const pem = fs.readFileSync(certPath());
  if (format === 'ios') {
    const profile = iosProfile(pem);
    return { body: Buffer.from(profile), type: 'application/x-apple-aspen-config', name: 'cam-app.mobileconfig' };
  }
  return { body: pem, type: 'application/x-x509-ca-cert', name: 'cam-app.crt' };
}

/** GET /cert/get/<token>: scarica il certificato o il profilo preparato dopo la password giusta. */
function certGet(req, res, token) {
  const t = certTokens.get(token);
  if (!t || t.exp < Date.now() || !certDownloadAvailable()) return res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Link scaduto: torna alla pagina del certificato e inserisci di nuovo la password.');
  let f;
  try { f = certPayload(t.format); } catch { return res.writeHead(500).end(); }
  res.writeHead(200, {
    'Content-Type': f.type,
    'Content-Disposition': `attachment; filename="${f.name}"`,
    'Content-Length': f.body.length,
    'Cache-Control': 'no-store',
  });
  res.end(f.body);
}

// ---------- file statici ----------
// Senza accesso si vede solo la pagina di ingresso (e ciò che serve a mostrarla).
const PUBLIC_FILES = new Set([
  '/cert.html', '/cert.js', '/login.html', '/login.js', '/safe-next.js', '/style.css', '/i18n.js', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png',
]);
const ADMIN_FILES = new Set(['/admin.html', '/admin.js']);

// File dell'interfaccia tenuti in memoria (pochi MB) con ETag e versione compressa calcolati una volta sola per ogni
// versione del file (dimensione + data di modifica): il browser rivalida (Cache-Control: no-cache) e riceve 304 se non è
// cambiato nulla, invece di riscaricare tutto a ogni apertura; e il server non comprime più a ogni richiesta.
const staticCache = new Map(); // percorso -> { size, mtimeMs, etag, data, gz }
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.webmanifest']);

function staticEntry(file, st, cb) {
  const hit = staticCache.get(file);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return cb(null, hit);
  fs.readFile(file, (err, data) => {
    if (err) return cb(err);
    const entry = { size: st.size, mtimeMs: st.mtimeMs, etag: `"${createHash('sha1').update(data).digest('hex').slice(0, 20)}"`, data, gz: null };
    if (COMPRESSIBLE.has(path.extname(file)) && data.length > 1024) {
      zlib.gzip(data, { level: 6 }, (zerr, gz) => {
        if (!zerr && gz.length < data.length) entry.gz = gz;
        staticCache.set(file, entry);
        cb(null, entry);
      });
      return;
    }
    staticCache.set(file, entry);
    cb(null, entry);
  });
}

function serveStatic(res, pathname, req) {
  const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  const file = path.join(PUBLIC, path.normalize(rel));
  if (!file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  const notFound = () => res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Non trovato');
  fs.stat(file, (serr, st) => {
    if (serr || !st.isFile()) return notFound();
    staticEntry(file, st, (err, entry) => {
      if (err) return notFound();
      const gzip = !!entry.gz && /\bgzip\b/.test(String(req?.headers['accept-encoding'] || ''));
      const etag = gzip ? `${entry.etag.slice(0, -1)}-gz"` : entry.etag; // ogni rappresentazione ha il suo ETag
      const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag };
      if (entry.gz) headers.Vary = 'Accept-Encoding';
      const inm = String(req?.headers['if-none-match'] || '');
      if (inm && inm.split(',').map((s) => s.trim().replace(/^W\//, '')).includes(etag)) { res.writeHead(304, headers).end(); return; }
      if (gzip) headers['Content-Encoding'] = 'gzip';
      const body = gzip ? entry.gz : entry.data;
      headers['Content-Length'] = body.length;
      res.writeHead(200, headers);
      res.end(body);
    });
  });
}

const redirectToLogin = (res, url) => {
  const next = url.pathname === '/' && !url.search ? '' : `?next=${encodeURIComponent(url.pathname + url.search)}`; // /?event=12 (da una notifica) torna all'evento dopo l'accesso
  res.writeHead(302, { Location: `/login.html${next}`, 'Cache-Control': 'no-store' }).end();
};

// ---------- server ----------
/** The requested URL, or null when it cannot be parsed. */
const requestUrl = (req) => { try { return new URL(req.url, 'http://localhost'); } catch { return null; } };

function onRequest(req, res) {
  langStore.run(langOf(req), () => handleRequest(req, res));
}

function handleRequest(req, res) {
  securityHeaders(res, req);
  const url = requestUrl(req);
  if (!url) return res.writeHead(400).end();
  const p = url.pathname;
  try {
    if (p === '/healthz') return json(res, 200, { ok: true });
    if (p === '/cert/download' && req.method === 'GET') return res.writeHead(303, { Location: '/cert.html' }).end(); // aperto per errore con GET
    if (p.startsWith('/cert/get/') && req.method === 'GET' && /^[0-9a-f]{32}$/.test(p.slice(10))) return certGet(req, res, p.slice(10));
    if (p === '/cert/download' && req.method === 'POST') { certDownload(req, res).catch(() => res.headersSent || res.writeHead(500).end()); return; }

    const user = userOf(req);
    req.user = user;

    if (p.startsWith('/api/')) {
      handleApi(req, res, url).catch((err) => apiError(res, err));
      return;
    }
    if (p.startsWith('/media/') || p.startsWith('/go2rtc/')) {
      if (!user) return json(res, 401, { error: 'Accesso richiesto', code: 'UNAUTHENTICATED' });
      if (p.startsWith('/media/')) {
        if (user.mustChange) return res.writeHead(403).end();
        return serveMedia(req, res, decodeURIComponent(p.slice('/media/'.length)), user);
      }
      if (!sameOrigin(req)) return json(res, 403, { error: 'Origine non consentita' });
      if (!go2rtcAllowed(user, req.method, url)) return json(res, 403, { error: 'Flusso non consentito' });
      return proxyHttp(req, res, url);
    }
    if (PUBLIC_FILES.has(p)) return serveStatic(res, p, req);
    if (!user) return redirectToLogin(res, url);
    if (ADMIN_FILES.has(path.posix.normalize(decodeURIComponent(p)).toLowerCase()) && user.role !== 'admin') return res.writeHead(403, { 'Content-Type': 'text/plain' }).end(tr('Riservato agli amministratori'));
    return serveStatic(res, p, req);
  } catch (err) {
    console.error('[richiesta]', err);
    if (!res.headersSent) res.writeHead(500).end();
  }
}

// HTTPS se sono indicati certificato e chiave (il microfono e le notifiche dei browser lo richiedono fuori da localhost).
let serverIsTls = false;
let server;
try {
  const { TLS_CERT, TLS_KEY } = process.env;
  if (TLS_CERT && TLS_KEY) {
    server = https.createServer({ cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) }, onRequest);
    serverIsTls = true;
  }
} catch (err) {
  console.error(`Certificato HTTPS non utilizzabile (${err.message}): si parte in HTTP`);
}
server ??= http.createServer(onRequest);
server.requestTimeout = 3600_000; // video grandi caricati dall'amministratore (importazione): il limite di Node è 5 minuti per richiesta

// WebSocket verso go2rtc (segnalazione WebRTC + flusso MSE), con le stesse regole del proxy HTTP.
// The two sides are joined only after go2rtc has accepted the WebSocket (101), and only the WebSocket headers are sent to it.
const WS_HEADERS = ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions', 'user-agent'];
const refuseUpgrade = (socket, status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`, () => socket.destroy());

server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => socket.destroy()); // first, so that a client reset is always handled
  const url = requestUrl(req);
  if (!url || req.method !== 'GET' || String(req.headers.upgrade).toLowerCase() !== 'websocket' || !req.headers['sec-websocket-key']) {
    return refuseUpgrade(socket, '400 Bad Request');
  }
  let user, allowed;
  try {
    user = userOf(req);
    allowed = !!user && url.pathname.startsWith('/go2rtc/') && sameOrigin(req) && go2rtcAllowed(user, 'GET', url);
  } catch (err) {
    console.error('[upgrade]', err);
    return refuseUpgrade(socket, '500 Internal Server Error');
  }
  if (!allowed) return refuseUpgrade(socket, '403 Forbidden');
  const headers = { Connection: 'Upgrade', Upgrade: 'websocket' };
  for (const h of WS_HEADERS) if (req.headers[h] !== undefined) headers[h] = req.headers[h];
  const upstream = http.request({ ...GO2RTC_API, path: url.pathname.slice('/go2rtc'.length) + url.search, headers, agent: false });
  let upSocket = null;
  // Il video resta aperto finché il browser lo tiene: si registra per poterlo chiudere quando il permesso sparisce
  // (chiudere il WebSocket fa chiudere a go2rtc anche il collegamento WebRTC che ne dipende).
  const camId = STREAM_RE.exec(url.searchParams.get('src') || '')?.[1] || null;
  const unregister = live.register({ userId: user.id, sessionHash: user.sessionHash, kind: 'video', camId, close: () => close() });
  const close = () => {
    unregister();
    socket.destroy();
    upstream.destroy();
    upSocket?.destroy();
  };
  const fail = () => {
    unregister();
    upstream.destroy();
    if (!socket.destroyed && !upSocket) refuseUpgrade(socket, '502 Bad Gateway');
  };
  upstream.on('upgrade', (res, up, upHead) => {
    upSocket = up;
    up.on('error', close);
    up.on('close', close);
    if (res.statusCode !== 101 || socket.destroyed) return close();
    const lines = ['HTTP/1.1 101 Switching Protocols'];
    for (let i = 0; i < res.rawHeaders.length; i += 2) lines.push(`${res.rawHeaders[i]}: ${res.rawHeaders[i + 1]}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (upHead.length) socket.write(upHead);
    if (head?.length) up.write(head);
    socket.pipe(up).pipe(socket);
  });
  upstream.on('response', fail); // go2rtc refused the WebSocket
  upstream.on('error', fail);
  socket.on('close', close);
  upstream.end();
});

// Server interno (solo 127.0.0.1): il flusso grezzo delle Eufy per il solo ffmpeg avviato da go2rtc.
http
  .createServer((req, res) => {
    const p = requestUrl(req)?.pathname || '';
    const cam = p.startsWith('/internal/eufy/') && cameras.find((c) => p === `/internal/eufy/${c.id}` && c.brand === 'eufyp2p');
    if (!cam) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'video/h264', 'Cache-Control': 'no-store', Connection: 'close' });
    return eufy.streamTo(cam, res);
  })
  .listen(INTERNAL_PORT, '127.0.0.1');

// Con HTTPS, chi apre http:// su questa porta (o la porta 80, se attiva) viene mandato all'indirizzo https invece di
// ricevere una connessione chiusa ("la connessione di rete è stata persa" su Safari).
const redirectToHttps = (req, res) => {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!/^[A-Za-z0-9.\-[\]:]+$/.test(host)) return res.writeHead(400).end();
  res.writeHead(301, { Location: `https://${host}:${PORT}${req.url || '/'}`, 'Cache-Control': 'no-store' }).end();
};

let front = server;
if (serverIsTls) {
  const plain = http.createServer(redirectToHttps);
  front = net.createServer({ pauseOnConnect: true }, (sock) => {
    sock.on('error', () => {});
    sock.setTimeout(15000, () => sock.destroy());
    sock.once('data', (buf) => {
      sock.pause();
      sock.setTimeout(0);
      sock.unshift(buf);
      // Un messaggio TLS inizia con 0x16; altrimenti è HTTP in chiaro.
      (buf[0] === 0x16 ? server : plain).emit('connection', sock);
      process.nextTick(() => sock.resume());
    });
    sock.resume(); // la connessione parte in pausa (pauseOnConnect): serve per leggere il primo byte
  });
  const extra = Number(process.env.HTTP_REDIRECT_PORT || 0);
  if (extra) {
    http.createServer(redirectToHttps).on('error', (err) => console.error(`Reindirizzamento sulla porta ${extra} non attivo: ${err.message}`)).listen(extra, HOST);
  }
}

let patchTimer = null;
await auth.ensureAdmin();
front.listen(PORT, HOST, () => {
  console.log(`Argo pronta: ${serverIsTls ? 'https' : 'http'}://${HOST === '0.0.0.0' ? '<indirizzo-del-server>' : 'localhost'}:${PORT}`);
  hostFallback.checkAll(cameras).catch(() => {}).then(startGo2rtc);
  // Telecamere con indirizzo di riserva Wi-Fi: se cambia quello in uso, i flussi si ricollegano all'altro.
  hostFallback.monitor(() => cameras, (cams) => {
    console.log(`[rete] indirizzo in uso cambiato: ${cams.map((c) => `${c.name} → ${hostFallback.hostOf(c)}`).join(', ')}`);
    restartGo2rtc();
  });
  eufy.startWatcher(() => cameras);
  privacy.start(() => cameras);
  haLib.startPolling(() => cameras.flatMap((c) => (c.ha || []).map((h) => h.entity)));
  recognition.start();
  transcribe.start();
  archive.start();
  battery.start(() => cameras);
  hazard.start(() => cameras, events.raise);
  sysAlerts.start({ getCameras: () => cameras });
  updates.start(APP_VERSION);
  notify.start({ getCameras: () => cameras });
  events.start({
    getCameras: () => cameras,
    patchCamera: (id, patch) => {
      const cam = byId(id);
      if (!cam) return;
      Object.assign(cam, patch);
      saveCameras();
      // La telecamera a batteria non va più tenuta connessa in anticipo: un solo riavvio per tutte le modifiche.
      clearTimeout(patchTimer);
      patchTimer = setTimeout(restartGo2rtc, 2000);
    },
  });
});
