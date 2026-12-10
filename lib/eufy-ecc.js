// Chiavi ellittiche dei cifrari Eufy (ecc_private_key) per il P2P di livello 2 (lib/eufy-level2.js).
// Stanno cifrate in DATA/eufy-ciphers.json e si chiedono al cloud con tools/eufy-login/ecc.mjs la prima volta che servono.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DATA, ROOT } from './paths.js';
import * as secrets from './secrets.js';

const FILE = path.join(DATA, 'eufy-ciphers.json');
const TOOL_DIR = path.join(ROOT, 'tools', 'eufy-login');
const RETRY_AFTER_MS = 10 * 60 * 1000; // dopo un fallimento non si richiede subito di nuovo

function read() {
  try { return secrets.readSecretFile(FILE)?.data || {}; } catch { return {}; }
}

const inflight = new Map();
const failedAt = new Map();

/**
 * Chiave ellittica del cifrario `cipherId` della stazione `station` (esadecimale), o null se non si ottiene.
 * `log(msg)` riceve i problemi. Una sola richiesta alla volta per cifrario.
 */
export function get(station, cipherId, log = () => {}) {
  const name = `${station}:${cipherId}`;
  const cached = read()[name];
  if (cached) return Promise.resolve(cached);
  if (Date.now() - (failedAt.get(name) || 0) < RETRY_AFTER_MS) return Promise.resolve(null);
  if (inflight.has(name)) return inflight.get(name);
  const run = new Promise((resolve) => {
    if (!fs.existsSync(path.join(TOOL_DIR, 'node_modules'))) return resolve(null);
    let out = '';
    const child = spawn(process.execPath, ['ecc.mjs', String(station), String(cipherId)], {
      cwd: TOOL_DIR, env: { ...process.env, DATA_DIR: DATA }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => child.kill(), 60000);
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('error', (e) => { clearTimeout(timer); log(`chiave del cifrario ${cipherId}: ${e.message}`); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const key = read()[name] || null;
      if (key) log(`chiave del cifrario ${cipherId} ottenuta (${out.trim().split('\n').join('; ').slice(0, 200)})`);
      if (!key) {
        failedAt.set(name, Date.now());
        log(`chiave del cifrario ${cipherId} non ottenuta (codice ${code}): ${out.trim().split('\n').pop()?.slice(0, 200) || ''}`);
      }
      resolve(key);
    });
  }).finally(() => inflight.delete(name));
  inflight.set(name, run);
  return run;
}

const checked = new Set();
/** Una volta per stazione e per avvio: dice nel log se l'amministratore della stazione è l'account con cui Argo ha fatto l'accesso. */
export function checkAdmin(station, log = () => {}) {
  if (checked.has(station) || !fs.existsSync(path.join(TOOL_DIR, 'node_modules'))) return;
  checked.add(station);
  let out = '';
  const child = spawn(process.execPath, ['ecc.mjs', '--check', String(station)], {
    cwd: TOOL_DIR, env: { ...process.env, DATA_DIR: DATA }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const timer = setTimeout(() => child.kill(), 30000);
  child.stdout.on('data', (b) => { out += b; });
  child.stderr.on('data', (b) => { out += b; });
  child.on('error', () => clearTimeout(timer));
  child.on('close', () => { clearTimeout(timer); if (out.trim()) log(out.trim().split('\n').pop().slice(0, 200)); });
}

/** Id dell'amministratore della stazione, se già noto (lo salvano ecc.mjs e push.mjs): è l'account che la telecamera vuole nei comandi. */
export const adminId = (station) => read()[`admin:${station}`] || null;
