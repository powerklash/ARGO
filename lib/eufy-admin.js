// Controllo, una volta per stazione e per avvio, che l'accesso Eufy di Argo sia quello dell'amministratore della telecamera
// (tools/eufy-login/admin-check.mjs): altrimenti l'avvio del video viene rifiutato con "account non valido". Scrive solo nel log.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DATA, ROOT } from './paths.js';

const TOOL_DIR = path.join(ROOT, 'tools', 'eufy-login');
const checked = new Set();

export function check(station, log = () => {}) {
  if (checked.has(station) || !fs.existsSync(path.join(TOOL_DIR, 'node_modules'))) return;
  checked.add(station);
  let out = '';
  const child = spawn(process.execPath, ['admin-check.mjs', String(station)], {
    cwd: TOOL_DIR, env: { ...process.env, DATA_DIR: DATA }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const timer = setTimeout(() => child.kill(), 30000);
  child.stdout.on('data', (b) => { out += b; });
  child.stderr.on('data', (b) => { out += b; });
  child.on('error', () => clearTimeout(timer));
  child.on('close', () => { clearTimeout(timer); if (out.trim()) log(out.trim().split('\n').pop().slice(0, 300)); });
}
