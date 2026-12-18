// Accesso: utenti, password, sessioni e permessi per telecamera.
//
//  - password con scrypt (sale casuale), mai in chiaro; confronto a tempo costante;
//  - sessione = cookie casuale di 256 bit (HttpOnly, SameSite=Strict, Secure in HTTPS);
//    nel database resta solo la sua impronta SHA-256;
//  - dopo 5 accessi falliti dallo stesso indirizzo per lo stesso utente (o 25 dallo stesso indirizzo)
//    l'accesso si blocca per 15 minuti; dopo 10 su un utente, da qualsiasi indirizzo, ogni tentativo deve attendere
//    sempre di più (fino a 15 minuti), tranne dal browser da cui quell'utente è già entrato;
//  - due ruoli: "admin" (vede e gestisce tutto) e "user" (solo le telecamere abilitate:
//    livello 1 = vede, livello 2 = vede e controlla).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import * as db from './db.js';
import * as live from './live-connections.js';
import * as secrets from './secrets.js';
import { DATA } from './paths.js';

// scrypt usa circa 16 MB e un thread del pool di libuv (4 in tutto, condivisi con le letture dei file): troppe
// verifiche insieme (una raffica di tentativi di accesso) rallenterebbero tutta l'app. Al massimo 2 alla volta, e una
// coda limitata; oltre si risponde "occupato".
const scryptRaw = promisify(crypto.scrypt);
const SCRYPT_PARALLEL = 2;
const SCRYPT_QUEUE_MAX = 50;
let scryptActive = 0;
const scryptWaiting = [];
async function scrypt(...args) {
  if (scryptActive >= SCRYPT_PARALLEL) {
    if (scryptWaiting.length >= SCRYPT_QUEUE_MAX) throw new AuthError('BUSY', 'Server occupato: riprova tra qualche secondo', { retryAfter: 5 });
    await new Promise((resolve) => scryptWaiting.push(resolve));
  } else scryptActive++;
  try {
    return await scryptRaw(...args);
  } finally {
    const next = scryptWaiting.shift();
    if (next) next(); else scryptActive--; // il posto passa direttamente al prossimo in coda
  }
}
export const COOKIE_NAME = 'camapp_sid';
const IDLE_MS = 7 * 86_400_000; // sessione inattiva da 7 giorni: scade
const ABSOLUTE_MS = 30 * 86_400_000; // durata massima di una sessione
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const FIRST_RUN_FILE = path.join(DATA, 'first-run-admin.txt');

/** Errore con un codice che l'interfaccia traduce nella lingua dell'utente. */
export class AuthError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

export const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;

export function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new AuthError('PW_SHORT', 'La password deve avere almeno 8 caratteri');
  if (pw.length > 200) throw new AuthError('PW_LONG', 'Password troppo lunga');
}

// ---------- password ----------
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw, stored) {
  const [alg, N, r, p, saltB, keyB] = String(stored).split('$');
  if (alg !== 'scrypt' || !keyB) return false;
  const key = Buffer.from(keyB, 'base64');
  const got = await scrypt(String(pw), Buffer.from(saltB, 'base64'), key.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem });
  return got.length === key.length && crypto.timingSafeEqual(got, key);
}

let dummyHash = null; // per impiegare lo stesso tempo anche con utenti inesistenti (niente enumerazione)
const getDummy = async () => (dummyHash ??= await hashPassword(crypto.randomBytes(8).toString('hex')));

const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const randomPassword = (len = 14) => Array.from({ length: len }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

// ---------- blocco dopo tentativi falliti ----------
const WINDOW_MS = 15 * 60_000;
const LOCK_MS = 15 * 60_000;
const fails = new Map(); // chiave -> { n, first, until }

/**
 * Chiave dell'indirizzo per i limiti di tentativi. Un IPv6 si conta per rete /64: chi ne ha una sceglie liberamente
 * gli ultimi 64 bit, e contando il singolo indirizzo aggirerebbe il blocco.
 */
export function ipKey(ip) {
  const s = String(ip || '').replace(/^::ffff:/i, '').toLowerCase();
  if (!s.includes(':')) return s;
  const [head, tail = ''] = s.split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const full = s.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

const keysFor = (ip, username, recovery = false) => {
  const n = String(username).toLowerCase();
  const k = ipKey(ip);
  // Il recupero ha anche un limite globale per utente (10 errori), indipendente dall'indirizzo di provenienza.
  return recovery
    ? [[`${k}|recover:${n}`, 5], [`ip:recover:${k}`, 25], [`recover:${n}`, 10]]
    : [[`${k}|${n}`, 5], [`ip:${k}`, 25]];
};

// Limite per account, indipendente dall'indirizzo (tentativi distribuiti da tanti indirizzi): dopo ACCOUNT_FREE errori
// ogni nuovo tentativo su quell'utente deve aspettare un tempo che raddoppia (5 s, 10 s, 20 s… fino a 15 minuti). Il
// conteggio si azzera solo dopo 24 ore senza errori, quindi un attacco continuo resta a un tentativo ogni 15 minuti
// (circa 100 al giorno). Il browser da cui quell'utente è già entrato ("dispositivo noto", cookie firmato) non subisce
// questa attesa: l'attaccante rallenta sé stesso, non il proprietario. Restano i limiti per indirizzo.
const ACCOUNT_FREE = 10;
const ACCOUNT_RESET_MS = 24 * 3600_000;
const accountFails = new Map(); // utenti esistenti: nome -> { n, last }
// Nomi inesistenti: stesso trattamento (le risposte non devono rivelare quali utenti esistono), ma con un tetto, perché
// chi prova nomi a caso non riempia la memoria. Gli utenti veri non vengono mai tolti da qui.
const ghostFails = new Map();
const GHOST_MAX = 5000;
const failMap = (exists) => (exists ? accountFails : ghostFails);

function accountWait(name, exists) {
  const e = failMap(exists).get(String(name).toLowerCase());
  if (!e || e.n < ACCOUNT_FREE || Date.now() - e.last > ACCOUNT_RESET_MS) return 0;
  const delay = Math.min(LOCK_MS, 5000 * 2 ** (e.n - ACCOUNT_FREE));
  return Math.max(0, Math.ceil((e.last + delay - Date.now()) / 1000));
}
function noteAccountFail(name, exists) {
  const map = failMap(exists);
  const key = String(name).toLowerCase();
  const now = Date.now();
  let e = map.get(key);
  if (!e || now - e.last > ACCOUNT_RESET_MS) e = { n: 0, last: now };
  e.n += 1;
  e.last = now;
  map.delete(key); // in fondo all'ordine: si tolgono per primi i nomi fermi da più tempo
  map.set(key, e);
  if (!exists && map.size > GHOST_MAX) map.delete(map.keys().next().value);
}

// ---------- dispositivo noto ----------
// Cookie "argo_dev" = id utente, data, firma HMAC (chiave ricavata da quella dei segreti). Non dà accesso a nulla: dice
// solo che da questo browser quell'utente è già entrato, e lo esenta dall'attesa per account. Va solo a /api/auth/login.
export const DEVICE_COOKIE = 'argo_dev';
const DEVICE_MS = 365 * 86_400_000;
let deviceKey = null;
const deviceSig = (uid, issued) => crypto.createHmac('sha256', (deviceKey ??= secrets.derivedKey('argo-device-cookie-v1'))).update(`${uid}.${issued}`).digest('base64url');
const makeDeviceToken = (userId) => { const issued = Date.now(); return `${userId}.${issued}.${deviceSig(userId, issued)}`; };
function deviceUserId(token) {
  const [uid, issued, sig] = String(token || '').split('.');
  if (!/^\d+$/.test(uid || '') || !/^\d+$/.test(issued || '') || !sig || Date.now() - Number(issued) > DEVICE_MS) return null;
  const want = Buffer.from(deviceSig(uid, issued));
  const got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? Number(uid) : null;
}
// Dentro un riquadro di un altro sito (embed) il browser invia solo i cookie SameSite=None, che esigono HTTPS (Secure).
const sameSite = (secure, embed) => (embed && secure ? 'None' : 'Strict');
export const deviceCookie = (token, secure, embed = false) =>
  `${DEVICE_COOKIE}=${token}; Path=/api/auth/login; HttpOnly; SameSite=${sameSite(secure, embed)}; Max-Age=${Math.floor(DEVICE_MS / 1000)}${secure ? '; Secure' : ''}`;

function lockRemaining(ip, username, recovery = false) {
  const now = Date.now();
  let max = 0;
  for (const [key] of keysFor(ip, username, recovery)) {
    const e = fails.get(key);
    if (e?.until > now) max = Math.max(max, e.until - now);
  }
  return Math.ceil(max / 1000);
}

function noteFail(ip, username, recovery = false) {
  const now = Date.now();
  for (const [key, limit] of keysFor(ip, username, recovery)) {
    let e = fails.get(key);
    if (!e || now - e.first > WINDOW_MS) e = { n: 0, first: now, until: 0 };
    e.n += 1;
    if (e.n >= limit) e.until = now + LOCK_MS;
    fails.set(key, e);
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [k, e] of fails) if (now - e.first > WINDOW_MS && e.until < now) fails.delete(k);
  for (const map of [accountFails, ghostFails]) for (const [k, e] of map) if (now - e.last > ACCOUNT_RESET_MS) map.delete(k);
  db.purgeSessions(now);
}, 3_600_000).unref();

// ---------- sessioni ----------
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

export function publicUser(u) {
  return { id: u.id, username: u.username, displayName: u.displayName || '', role: u.role, mustChange: !!u.mustChange, kiosk: !!u.kiosk };
}

function createSession(user, { ip, ua }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.insertSession({ tokenHash: hashToken(token), userId: user.id, created: now, expires: now + ABSOLUTE_MS, ip, ua });
  return token;
}

/** Utente della sessione indicata dal cookie, oppure null. */
export function userFromToken(token) {
  if (!token || token.length > 100) return null;
  const hash = hashToken(token);
  const s = db.getSession(hash);
  if (!s) return null;
  const now = Date.now();
  if (s.expires < now || now - s.last_seen > IDLE_MS) { db.deleteSession(hash); live.closeSession(hash); return null; }
  const user = db.getUserById(s.user_id);
  if (!user || user.disabled) return null;
  if (now - s.last_seen > 60_000) db.touchSession(hash, now);
  return { ...publicUser(user), sessionHash: hash };
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export const sessionCookie = (token, secure, embed = false) =>
  `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=${sameSite(secure, embed)}; Max-Age=${Math.floor(ABSOLUTE_MS / 1000)}${secure ? '; Secure' : ''}`;
export const clearCookie = (secure, embed = false) => `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=${sameSite(secure, embed)}; Max-Age=0${secure ? '; Secure' : ''}`;

/** `device` = valore del cookie "dispositivo noto", se il browser lo ha. Restituisce anche il nuovo cookie da impostare. */
export async function login(username, password, { ip, ua, device = null }) {
  const name = String(username || '').trim();
  const user = name ? db.getUserByName(name) : null;
  const knownDevice = !!user && deviceUserId(device) === user.id;
  const wait = Math.max(lockRemaining(ip, name), knownDevice ? 0 : accountWait(name, !!user));
  if (wait > 0) throw new AuthError('LOCKED', `Troppi tentativi: riprova tra ${Math.ceil(wait / 60)} minuti`, { retryAfter: wait });
  const ok = user ? await verifyPassword(password, user.pwHash) : (await verifyPassword(password, await getDummy()), false);
  if (!ok || user.disabled || user.kiosk) { // l'utente kiosk non entra mai con la password: solo con kioskLogin
    noteFail(ip, name);
    if (!knownDevice) noteAccountFail(name, !!user); // gli errori di battitura dal proprio browser non bloccano l'account
    throw new AuthError('INVALID', 'Utente o password non corretti');
  }
  // Il conteggio per account NON si azzera qui: un accesso riuscito (anche del proprietario) non deve ridare
  // all'attaccante altri tentativi liberi. Cala da solo dopo 24 ore senza errori.
  fails.delete(`${ipKey(ip)}|${name.toLowerCase()}`);
  db.touchLogin(user.id);
  return { user: publicUser(user), token: createSession(user, { ip, ua }), device: makeDeviceToken(user.id) };
}

/**
 * Accesso automatico dello schermo dell'host: se esiste un utente kiosk attivo, apre una sessione per lui senza password.
 * Chi chiama deve aver verificato che la richiesta arriva dal server stesso (localhost, senza proxy). Se la sessione
 * scade il browser del kiosk ne chiede semplicemente un'altra: per l'utente kiosk non c'è una scadenza da gestire.
 */
export function kioskLogin({ ip, ua }) {
  const user = db.kioskUser();
  if (!user) return null;
  while (db.sessionCount(user.id) >= 5) db.deleteOldestSession(user.id); // niente sessioni all'infinito: la più vecchia lascia il posto
  db.touchLogin(user.id);
  return { user: publicUser(user), token: createSession(user, { ip, ua }) };
}

export function logout(token) {
  if (!token) return;
  const hash = hashToken(token);
  db.deleteSession(hash);
  live.closeSession(hash); // eventi e video aperti con questa sessione si chiudono
}

/**
 * Chiude le sessioni di un utente (tranne `exceptHash`) e anche le connessioni già aperte con quelle sessioni:
 * senza la seconda parte un utente revocato continuerebbe a vedere il video e gli eventi finché tiene la pagina aperta.
 */
function dropSessions(userId, exceptHash = null) {
  db.deleteUserSessions(userId, exceptHash);
  live.closeUser(userId, exceptHash);
  // Chiudere tutte le sessioni (dispositivo perso, utente disattivato, password reimpostata) toglie anche le notifiche
  // push: un telefono perso non deve continuare a ricevere avvisi dalle telecamere.
  if (exceptHash === null) db.deletePushSubsOfUser(userId);
}

/** Per il controllo periodico delle connessioni aperte: la sessione esiste ancora, non è scaduta e l'utente è attivo? */
function sessionStillValid(hash, userId) {
  const s = db.getSession(hash);
  if (!s || s.user_id !== userId) return false;
  const now = Date.now();
  if (s.expires < now || now - s.last_seen > IDLE_MS) return false;
  const u = db.getUserById(userId);
  return !!u && !u.disabled;
}
live.setValidator((c) => sessionStillValid(c.sessionHash, c.userId));

// ---------- permessi sulle telecamere ----------
const access = new Map();
const accessMap = (userId) => {
  let m = access.get(userId);
  if (!m) access.set(userId, (m = db.getUserCameras(userId)));
  return m;
};
export const invalidateAccess = (userId) => (userId == null ? access.clear() : access.delete(userId));

/** 0 = nessun accesso, 1 = vede, 2 = vede e controlla. Gli amministratori hanno sempre 2. */
// L'utente dello schermo dell'host (kiosk) può solo vedere, qualunque sia il livello assegnato.
export const levelFor = (user, camId) => (user.role === 'admin' ? 2 : Math.min(accessMap(user.id).get(camId) || 0, user.kiosk ? 1 : 2));

export function removeCamera(camId) {
  db.removeCameraFromAll(camId);
  invalidateAccess();
}

// ---------- gestione utenti (amministratore) ----------
function cleanName(username) {
  const name = String(username || '').trim();
  if (!USERNAME_RE.test(name)) throw new AuthError('USERNAME_BAD', 'Nome utente: da 3 a 32 caratteri tra lettere, numeri, punto, trattino e trattino basso');
  return name;
}

export async function createUser({ username, displayName, role = 'user', password, mustChange = true, kiosk = false }) {
  const name = cleanName(username);
  if (!['admin', 'user'].includes(role)) throw new AuthError('ROLE_BAD', 'Ruolo non valido');
  checkPassword(password);
  if (kiosk && role !== 'user') throw new AuthError('ROLE_BAD', 'Ruolo non valido');
  if (db.getUserByName(name)) throw new AuthError('EXISTS', 'Esiste già un utente con questo nome');
  const id = db.insertUser({ username: name, displayName: String(displayName || '').trim().slice(0, 60), role, pwHash: await hashPassword(password), mustChange: kiosk ? false : mustChange, kiosk: !!kiosk });
  if (kiosk) db.clearOtherKiosk(id); // un solo utente kiosk
  return publicUser(db.getUserById(id));
}

const isLastAdmin = (u) => u.role === 'admin' && !u.disabled && db.adminCount() <= 1;

export function updateUser(id, patch, acting) {
  const u = db.getUserById(id);
  if (!u) throw new AuthError('NOT_FOUND', 'Utente non trovato');
  const p = {};
  if (patch.username !== undefined) {
    p.username = cleanName(patch.username);
    const other = db.getUserByName(p.username);
    if (other && other.id !== id) throw new AuthError('EXISTS', 'Esiste già un utente con questo nome');
  }
  if (patch.displayName !== undefined) p.displayName = String(patch.displayName).trim().slice(0, 60);
  if (patch.role !== undefined) {
    if (!['admin', 'user'].includes(patch.role)) throw new AuthError('ROLE_BAD', 'Ruolo non valido');
    if (patch.role !== 'admin' && isLastAdmin(u)) throw new AuthError('LAST_ADMIN', 'Deve restare almeno un amministratore attivo');
    p.role = patch.role;
    if (patch.role === 'admin') p.kiosk = false; // un amministratore non può essere utente kiosk
  }
  if (patch.kiosk !== undefined && p.kiosk === undefined) {
    if (patch.kiosk && (p.role || u.role) !== 'user') throw new AuthError('ROLE_BAD', 'Ruolo non valido');
    p.kiosk = !!patch.kiosk;
  }
  if (patch.disabled !== undefined) {
    if (patch.disabled && id === acting.id) throw new AuthError('SELF', 'Non puoi disabilitare il tuo stesso utente');
    if (patch.disabled && isLastAdmin(u)) throw new AuthError('LAST_ADMIN', 'Deve restare almeno un amministratore attivo');
    p.disabled = !!patch.disabled;
  }
  if (patch.mustChange !== undefined) p.mustChange = !!patch.mustChange;
  if (p.kiosk ?? !!u.kiosk) p.mustChange = false; // il kiosk non può cambiare la password: un obbligo rimasto bloccherebbe lo schermo
  db.updateUser(id, p);
  if (p.disabled || p.role || p.kiosk !== undefined) dropSessions(id); // il cambio di ruolo o la disabilitazione chiudono le sessioni aperte
  invalidateAccess(id);
  return publicUser(db.getUserById(id));
}

export async function resetPassword(id, password, { mustChange = true } = {}) {
  const u = db.getUserById(id);
  if (!u) throw new AuthError('NOT_FOUND', 'Utente non trovato');
  checkPassword(password);
  db.updateUser(id, { pwHash: await hashPassword(password), mustChange: u.kiosk ? false : mustChange }); // il kiosk non può cambiarla
  dropSessions(id);
}

export async function changeOwnPassword(user, current, next) {
  const u = db.getUserById(user.id);
  if (!u || !(await verifyPassword(current, u.pwHash))) throw new AuthError('PW_WRONG', 'La password attuale non è corretta');
  checkPassword(next);
  if (next === current) throw new AuthError('PW_SAME', 'La nuova password deve essere diversa da quella attuale');
  db.updateUser(u.id, { pwHash: await hashPassword(next), mustChange: false });
  dropSessions(u.id, user.sessionHash); // le altre sessioni si chiudono, questa resta
  try { fs.rmSync(FIRST_RUN_FILE, { force: true }); } catch { /* facoltativo */ }
}

export function deleteUser(id, acting) {
  const u = db.getUserById(id);
  if (!u) throw new AuthError('NOT_FOUND', 'Utente non trovato');
  if (id === acting.id) throw new AuthError('SELF', 'Non puoi eliminare il tuo stesso utente');
  if (isLastAdmin(u)) throw new AuthError('LAST_ADMIN', 'Deve restare almeno un amministratore attivo');
  db.deleteUser(id);
  live.closeUser(id);
  invalidateAccess(id);
}

export function setCameraAccess(userId, levels, validCameraIds) {
  if (!db.getUserById(userId)) throw new AuthError('NOT_FOUND', 'Utente non trovato');
  const entries = [];
  for (const [camId, level] of Object.entries(levels || {})) {
    const n = Number(level);
    if (validCameraIds.includes(camId) && (n === 1 || n === 2)) entries.push([camId, n]);
  }
  db.setUserCameras(userId, entries);
  invalidateAccess(userId);
  // Il canale eventi rilegge i permessi a ogni messaggio; i video invece si riaprono, così una telecamera tolta smette
  // subito di trasmettere (il nuovo accesso viene rifiutato).
  live.closeUserVideo(userId);
}

/** Elenco per l'amministratore: utenti con telecamere abilitate e sessioni aperte. */
export function listUsers() {
  return db.listUsers().map((u) => ({
    ...publicUser(u),
    disabled: u.disabled,
    created: u.created,
    lastLogin: u.lastLogin,
    sessions: db.sessionCount(u.id),
    cameras: Object.fromEntries(db.getUserCameras(u.id)),
  }));
}

export const revokeSessions = (id) => dropSessions(id);

// ---------- recupero password (solo amministratori, con 3 domande) ----------
// L'amministratore sceglie 3 domande e 3 risposte (pagina Amministrazione). Dalla pagina di accesso, chi ha
// dimenticato la password risponde a tutte e tre e ne imposta una nuova. Le risposte si confrontano senza
// maiuscole, accenti e spazi doppi; nel database ci sono solo hash scrypt.
const DECOYS = [
  'Come si chiamava il tuo primo animale domestico?',
  'In quale città sei nato?',
  'Qual è il nome da nubile di tua madre?',
  'Come si chiamava la tua scuola elementare?',
  'Qual è stato il tuo primo lavoro?',
  'Qual è il tuo film preferito?',
  'Come si chiamava il tuo migliore amico d’infanzia?',
  'In che via abitavi da bambino?',
];
const decoySecret = crypto.randomBytes(16);

export const normalizeAnswer = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const recoverableUser = (name) => {
  const u = name ? db.getUserByName(name) : null;
  return u && u.role === 'admin' && !u.disabled && db.getRecovery(u.id) ? u : null;
};

export function recoveryStatus(user) {
  const r = db.getRecovery(user.id);
  return { configured: !!r, questions: r?.questions || [], updated: r?.updated || null };
}

async function checkCurrent(user, current) {
  const u = db.getUserById(user.id);
  if (!u || !(await verifyPassword(String(current || ''), u.pwHash))) throw new AuthError('PW_WRONG', 'La password attuale non è corretta');
}

export async function setRecovery(user, current, items) {
  if (user.role !== 'admin') throw new AuthError('FORBIDDEN', 'Riservato agli amministratori');
  await checkCurrent(user, current);
  if (!Array.isArray(items) || items.length !== 3) throw new AuthError('RECOVERY_FIELDS', 'Servono 3 domande con le relative risposte');
  const questions = [];
  const norms = [];
  for (const it of items) {
    const question = String(it?.question ?? '').trim();
    const answer = normalizeAnswer(it?.answer);
    if (question.length < 5 || question.length > 120 || answer.length < 3 || answer.length > 100) {
      throw new AuthError('RECOVERY_FIELDS', 'Ogni domanda: da 5 a 120 caratteri; ogni risposta: da 3 a 100');
    }
    questions.push(question);
    norms.push(answer);
  }
  if (new Set(questions.map((s) => s.toLowerCase())).size < 3 || new Set(norms).size < 3) {
    throw new AuthError('RECOVERY_DUPLICATE', 'Le tre domande e le tre risposte devono essere diverse');
  }
  db.setRecovery(user.id, questions, await Promise.all(norms.map(hashPassword)));
}

export async function clearRecovery(user, current) {
  await checkCurrent(user, current);
  db.deleteRecovery(user.id);
}

/** Domande da mostrare nella pagina di accesso. Per utenti senza recupero ne escono di finte, sempre le stesse per quel nome. */
export function recoveryQuestions(username, { ip }) {
  const name = String(username || '').trim();
  const wait = lockRemaining(ip, name, true);
  if (wait > 0) throw new AuthError('LOCKED', `Troppi tentativi: riprova tra ${Math.ceil(wait / 60)} minuti`, { retryAfter: wait });
  const u = recoverableUser(name);
  if (u) return db.getRecovery(u.id).questions;
  const h = crypto.createHmac('sha256', decoySecret).update(name.toLowerCase()).digest();
  const start = h[0] % DECOYS.length;
  return [0, 1, 2].map((i) => DECOYS[(start + i * 3) % DECOYS.length]);
}

export async function recoverPassword(username, answers, password, { ip }) {
  const name = String(username || '').trim();
  const wait = lockRemaining(ip, name, true);
  if (wait > 0) throw new AuthError('LOCKED', `Troppi tentativi: riprova tra ${Math.ceil(wait / 60)} minuti`, { retryAfter: wait });
  checkPassword(password);
  const u = recoverableUser(name);
  const stored = u ? db.getRecovery(u.id).answers : [await getDummy(), await getDummy(), await getDummy()];
  const given = Array.isArray(answers) ? answers : [];
  let ok = !!u;
  for (let i = 0; i < 3; i++) {
    const good = await verifyPassword(normalizeAnswer(given[i]), stored[i]); // sempre tutte e tre: stesso tempo in ogni caso
    ok = ok && good;
  }
  if (!ok) {
    noteFail(ip, name, true);
    throw new AuthError('RECOVERY_INVALID', 'Risposte non corrette o recupero non disponibile');
  }
  db.updateUser(u.id, { pwHash: await hashPassword(password), mustChange: false });
  dropSessions(u.id);
  for (const [key] of keysFor(ip, name, true)) fails.delete(key);
  fails.delete(`${ipKey(ip)}|${name.toLowerCase()}`);
  accountFails.delete(name.toLowerCase());
  try { fs.rmSync(FIRST_RUN_FILE, { force: true }); } catch { /* facoltativo */ }
  console.log(`[accesso] password dell'amministratore "${u.username}" reimpostata con le domande di recupero (ip ${ip})`);
}

// ---------- password per scaricare il certificato (telefoni) ----------
// Il certificato HTTPS (solo la parte pubblica) si scarica da una pagina raggiungibile senza accesso, ma solo
// con questa password, scelta dall'amministratore. Nel file resta solo l'hash scrypt.
const CERT_FILE = path.join(DATA, 'cert-access.json');
let certHash = null;
try { certHash = JSON.parse(fs.readFileSync(CERT_FILE, 'utf8')).hash || null; } catch { /* non impostata */ }

export const certPasswordSet = () => !!certHash;

export async function setCertPassword(password) {
  checkPassword(password);
  certHash = await hashPassword(password);
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(CERT_FILE, JSON.stringify({ hash: certHash }), { mode: 0o600 });
}

export function clearCertPassword() {
  certHash = null;
  try { fs.rmSync(CERT_FILE, { force: true }); } catch { /* già assente */ }
}

/** Verifica la password del certificato, con lo stesso blocco dopo i tentativi falliti del recupero. */
export async function verifyCertPassword(password, { ip }) {
  const wait = lockRemaining(ip, 'cert', true);
  if (wait > 0) throw new AuthError('LOCKED', `Troppi tentativi: riprova tra ${Math.ceil(wait / 60)} minuti`, { retryAfter: wait });
  const ok = certHash ? await verifyPassword(String(password || ''), certHash) : (await verifyPassword(String(password || ''), await getDummy()), false);
  if (!ok) {
    noteFail(ip, 'cert', true);
    throw new AuthError('CERT_PW_WRONG', 'Password non corretta');
  }
  for (const [key] of keysFor(ip, 'cert', true)) fails.delete(key);
}

// ---------- primo avvio ----------
/** Se non esiste alcun utente crea "admin" con una password casuale (da cambiare al primo accesso). */
export async function ensureAdmin() {
  if (db.userCount() > 0) return null;
  const username = cleanName(process.env.ADMIN_USERNAME || 'admin');
  const fromEnv = !!process.env.ADMIN_PASSWORD;
  const password = process.env.ADMIN_PASSWORD || randomPassword();
  checkPassword(password);
  await createUser({ username, displayName: 'Amministratore', role: 'admin', password, mustChange: !fromEnv });
  if (!fromEnv) {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(FIRST_RUN_FILE, `Utente:   ${username}\nPassword: ${password}\n\nCambia la password al primo accesso: questo file viene eliminato dopo il cambio.\n`, { mode: 0o600 });
  }
  const line = '='.repeat(60);
  console.log(`\n${line}\n PRIMO AVVIO: creato l'amministratore\n   utente:   ${username}\n   password: ${fromEnv ? '(da ADMIN_PASSWORD)' : password}\n${fromEnv ? '' : ` (salvata anche in ${FIRST_RUN_FILE})\n`}${line}\n`);
  return { username };
}
