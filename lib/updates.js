// Controllo degli aggiornamenti: ogni sera (e all'avvio, se l'ultimo controllo è vecchio) si chiede a GitHub qual è l'ultima
// versione di Argo e, se è più nuova di quella installata, l'amministratore vede un avviso nella barra in alto.
//
// Solo lettura e solo in uscita: una richiesta HTTPS verso api.github.com (senza dati dell'utente, con un nome di client
// generico). Se l'host non è su internet la richiesta fallisce in silenzio e l'avviso non compare. L'aggiornamento vero lo fa
// un servizio di sistema (root, deploy/argo-update) su richiesta esplicita dell'amministratore: vedi server.js.
import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './paths.js';
import { getSettings } from './settings.js';

export const REPO = 'powerklash/ARGO';
const API = () => process.env.ARGO_UPDATE_API || 'https://api.github.com'; // sostituibile solo per le prove
const FILE = path.join(DATA, 'update-check.json');
export const TAG_RE = /^v(\d{4})\.(\d{1,2})\.(\d{1,3})$/; // vANNO.MESE.NUMERO, come i tag di Argo (v2026.12.2)
const EVENING_HOUR = 21; // ora locale del controllo serale
const STALE_MS = 20 * 3600_000; // all'avvio si controlla subito solo se l'ultimo controllo ha più di 20 ore
const NOTES_MAX = 6000;

/** "2026.12.2" o "v2026.12.2" → [2026, 12, 2]; null se non è una versione a calendario. */
export function parseVersion(v) {
  const m = /^v?(\d{4})\.(\d{1,2})\.(\d{1,3})$/.exec(String(v || '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** true se `candidate` è una versione a calendario più nuova di `current` (le vecchie 0.x contano come più vecchie). */
export function isNewer(candidate, current) {
  const a = parseVersion(candidate);
  if (!a) return false;
  const b = parseVersion(current);
  if (!b) return true; // versione installata non a calendario (0.x, sviluppo): qualunque versione a calendario è più nuova
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** Il tag più alto fra quelli dell'elenco di GitHub (solo nomi vANNO.MESE.NUMERO). */
export function highestTag(tags) {
  let best = null;
  for (const t of Array.isArray(tags) ? tags : []) {
    const name = typeof t === 'string' ? t : t?.name;
    if (!TAG_RE.test(String(name || ''))) continue;
    if (!best || isNewer(name, best)) best = name;
  }
  return best;
}

const cleanNotes = (s) => String(s || '').replace(/\r/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, NOTES_MAX).trim();
const releaseUrl = (tag) => `https://github.com/${REPO}/releases/tag/${tag}`;

async function getJson(url) {
  const r = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Argo-update-check', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/**
 * Chiede a GitHub l'ultima versione. Il tag più alto dell'elenco dei tag è la versione; se per quel tag c'è una release
 * pubblicata se ne prendono le note (in inglese), altrimenti si mostra solo il numero.
 */
export async function fetchLatest() {
  const tags = await getJson(`${API()}/repos/${REPO}/tags?per_page=100`);
  const tag = highestTag(tags);
  if (!tag) throw new TypeError('nessun tag');
  let notes = '';
  let publishedAt = null;
  try {
    const rel = await getJson(`${API()}/repos/${REPO}/releases/tags/${tag}`);
    notes = cleanNotes(rel?.body);
    publishedAt = typeof rel?.published_at === 'string' ? rel.published_at : null;
  } catch { /* release non ancora pubblicata: va bene lo stesso */ }
  return { tag, version: tag.slice(1), url: releaseUrl(tag), notes, publishedAt };
}

let current = '0'; // versione installata
let state = { checkedAt: null, latest: null, error: null };
let timer = null;
let running = null;

try {
  const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const l = saved?.latest;
  state = {
    checkedAt: Number(saved?.checkedAt) || null,
    latest: l && TAG_RE.test(l.tag) ? { tag: l.tag, version: l.tag.slice(1), url: releaseUrl(l.tag), notes: cleanNotes(l.notes), publishedAt: l.publishedAt || null } : null,
    error: null,
  };
} catch { /* primo avvio */ }

const save = () => { try { fs.writeFileSync(FILE, JSON.stringify({ checkedAt: state.checkedAt, latest: state.latest }), { mode: 0o600 }); } catch { /* sola lettura: pazienza */ } };

/** Controlla ora. Non lancia mai: l'esito (o l'errore, in silenzio) sta in `getState()`. */
export function checkNow() {
  if (running) return running;
  running = (async () => {
    try {
      state.latest = await fetchLatest();
      state.error = null;
    } catch (err) {
      state.error = String(err?.message || err).slice(0, 80); // offline o GitHub non risponde: si riprova alla prossima sera
    } finally {
      state.checkedAt = Date.now();
      save();
      running = null;
    }
    return getState();
  })();
  return running;
}

export function getState() {
  const latest = state.latest;
  return {
    enabled: getSettings().updates?.check !== false,
    current,
    checkedAt: state.checkedAt,
    checkError: state.error,
    latest,
    available: !!latest && isNewer(latest.tag, current),
  };
}

/** Prossimo controllo: le 21 locali (più qualche minuto a caso, per non far arrivare tutti insieme). */
export function nextEvening(now = new Date(), jitterMs = Math.floor(Math.random() * 20 * 60_000)) {
  const t = new Date(now);
  t.setHours(EVENING_HOUR, 0, 0, 0);
  if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1);
  return t.getTime() + jitterMs - now.getTime();
}

export function start(version) {
  current = String(version || '0');
  if (process.env.ARGO_UPDATES === 'off') return;
  const arm = (ms) => { clearTimeout(timer); timer = setTimeout(tick, ms); timer.unref?.(); };
  const tick = async () => {
    if (getSettings().updates?.check !== false) await checkNow();
    arm(nextEvening());
  };
  // All'avvio, se l'ultimo controllo è vecchio (il servizio era spento alle 21), si controlla fra pochi minuti.
  const stale = !state.checkedAt || Date.now() - state.checkedAt > STALE_MS;
  arm(stale ? 2 * 60_000 + Math.floor(Math.random() * 3 * 60_000) : nextEvening());
}

/** Solo per le prove. */
export const _setCurrent = (v) => { current = v; };
