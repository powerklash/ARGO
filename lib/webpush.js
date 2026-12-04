// Web Push senza librerie: chiavi VAPID (RFC 8292), cifratura del messaggio aes128gcm (RFC 8291 e 8188) e invio al
// servizio di notifiche del browser (Google, Mozilla, Apple, Microsoft). Con node:crypto bastano poche righe.
//
// Il server non manda mai l'immagine né il video: solo un breve testo cifrato per il telefono o il PC che si è iscritto,
// che solo quel browser può leggere. Il servizio del browser (es. fcm.googleapis.com) vede soltanto un blocco cifrato.
import crypto from 'node:crypto';
import https from 'node:https';
import path from 'node:path';
import { DATA } from './paths.js';
import * as secrets from './secrets.js';

const FILE = path.join(DATA, 'push-vapid.json');
// Dice al servizio di notifiche chi scrive: serve un indirizzo https o mailto. Per non diffondere dati personali si usa
// la pagina pubblica del progetto (PUSH_SUBJECT per cambiarla).
const SUBJECT = () => process.env.PUSH_SUBJECT || 'https://github.com/powerklash/ARGO';
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s), 'base64url');

// ---------- chiavi del server (VAPID) ----------
let keys = null; // { d, x, y } (JWK, base64url)
let privateKey = null;
let publicB64 = null;

function loadKeys() {
  if (keys) return;
  let saved = null;
  try { saved = secrets.readSecretFile(FILE)?.data; } catch { /* illeggibile: si rifanno */ }
  if (!saved?.d || !saved.x || !saved.y) {
    const { privateKey: k } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = k.export({ format: 'jwk' });
    saved = { d: jwk.d, x: jwk.x, y: jwk.y };
    secrets.writeSecretFile(FILE, saved); // cifrate come gli altri segreti; chi perde la chiave deve solo reiscrivere i dispositivi
  }
  keys = saved;
  privateKey = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', ...saved }, format: 'jwk' });
  publicB64 = b64u(Buffer.concat([Buffer.from([4]), fromB64u(saved.x), fromB64u(saved.y)]));
}

/** Chiave pubblica del server (applicationServerKey), in base64url: la riceve il browser per iscriversi. */
export function publicKey() { loadKeys(); return publicB64; }

/** Solo per le prove: usa chiavi scelte e non tocca il disco. */
export function useKeys(k) {
  keys = k;
  privateKey = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', ...k }, format: 'jwk' });
  publicB64 = b64u(Buffer.concat([Buffer.from([4]), fromB64u(k.x), fromB64u(k.y)]));
}

/** Intestazione Authorization di VAPID per il servizio che ospita `endpoint`. */
export function vapidAuthorization(endpoint, now = Date.now()) {
  loadKeys();
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: SUBJECT() }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${publicB64}`;
}

// ---------- quali servizi di notifica si accettano ----------
// Un utente iscrive il proprio dispositivo indicando un indirizzo: se fosse qualunque, il server potrebbe essere usato per
// spedire richieste dentro la rete di casa. Si accettano solo i servizi dei browser; altri (es. UnifiedPush) si aggiungono
// con PUSH_ALLOWED_HOSTS (nomi separati da virgole).
const KNOWN_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/,
  /(^|\.)notify\.windows\.com$/,
];

export function endpointAllowed(endpoint) {
  let u;
  try { u = new URL(String(endpoint)); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443') || String(endpoint).length > 1000) return false;
  const host = u.hostname.toLowerCase();
  if (/^[\d.]+$/.test(host) || host.includes(':')) return false; // mai un indirizzo IP
  const extra = String(process.env.PUSH_ALLOWED_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return KNOWN_HOSTS.some((re) => re.test(host)) || extra.includes(host);
}

/** Chiave pubblica (65 byte, punto non compresso) e segreto di autenticazione (16 byte) di un'iscrizione: validi? */
export function keysValid(p256dh, auth) {
  try {
    const pub = fromB64u(p256dh);
    if (pub.length !== 65 || pub[0] !== 4 || fromB64u(auth).length !== 16) return false;
    const e = crypto.createECDH('prime256v1');
    e.generateKeys();
    e.computeSecret(pub); // lancia se il punto non sta sulla curva
    return true;
  } catch { return false; }
}

// ---------- cifratura del messaggio (RFC 8291, aes128gcm) ----------
/**
 * `plain` (Buffer) cifrato per il browser con chiave pubblica `uaPublic` e segreto `authSecret`. `ephemeral` ({ private,
 * public } in Buffer) e `salt` servono solo alle prove; di norma sono casuali.
 */
export function encrypt(plain, uaPublic, authSecret, { ephemeral = null, salt = crypto.randomBytes(16), recordSize = 4096 } = {}) {
  const ecdh = crypto.createECDH('prime256v1');
  if (ephemeral) ecdh.setPrivateKey(ephemeral.private); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey(); // 65 byte
  const shared = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  if (plain.length > recordSize - 17 - 1) throw new Error('Messaggio troppo lungo'); // un solo blocco: 0x02 finale e 16 byte di firma
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(recordSize, 16);
  header[20] = asPublic.length;
  asPublic.copy(header, 21);
  return Buffer.concat([header, body]);
}

// ---------- invio ----------
let transport = (url, options, body) => new Promise((resolve, reject) => {
  const req = https.request(url, { ...options, timeout: 10_000 }, (res) => {
    let text = '';
    res.on('data', (c) => { if (text.length < 2000) text += c; });
    res.on('end', () => resolve({ status: res.statusCode, text }));
  });
  req.on('timeout', () => req.destroy(new Error('tempo scaduto')));
  req.on('error', reject);
  req.end(body);
});
/** Solo per le prove: sostituisce la richiesta di rete. */
export const setTransport = (fn) => { transport = fn; };

/**
 * Invia `message` (oggetto JSON piccolo) a un'iscrizione { endpoint, p256dh, auth }.
 * Restituisce { ok, status, gone }: `gone` = l'iscrizione non esiste più (404/410) e va cancellata.
 */
export async function send(sub, message, { ttl = 600, urgency = 'normal', topic = '' } = {}) {
  if (!endpointAllowed(sub.endpoint)) return { ok: false, status: 0, gone: false, error: 'Servizio di notifiche non ammesso' };
  const body = encrypt(Buffer.from(JSON.stringify(message)), fromB64u(sub.p256dh), fromB64u(sub.auth));
  const headers = {
    Authorization: vapidAuthorization(sub.endpoint),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    'Content-Length': body.length,
    TTL: String(Math.max(0, Math.round(ttl))),
    Urgency: urgency,
  };
  if (topic) headers.Topic = String(topic).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
  try {
    const res = await transport(sub.endpoint, { method: 'POST', headers }, body);
    return { ok: res.status >= 200 && res.status < 300, status: res.status, gone: res.status === 404 || res.status === 410 };
  } catch (err) {
    return { ok: false, status: 0, gone: false, error: err.message };
  }
}
