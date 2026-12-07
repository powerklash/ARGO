// Importazione di video da un disco esterno (chiavetta o disco USB già montato): ogni file diventa un evento come quelli
// registrati da Argo (copia nel CT, immagine, anteprima leggera, riconoscimento di persone/volti/veicoli, ricerca nel Registro).
//
// Solo l'amministratore la usa. Si leggono soltanto cartelle sotto /mnt, /media e /srv (dopo aver risolto i collegamenti
// simbolici); i file di partenza non si toccano mai. Un solo lavoro alla volta; un file già importato (stesso percorso,
// stessa dimensione, stessa data) non si importa due volte.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cleanEnv } from './child-env.js';
import { DATA } from './paths.js';
import * as db from './db.js';
import { listUsb } from './usbdisks.js';

export const IMPORT_CAM_ID = 'cam_0000c0de'; // "telecamera" dei video senza telecamera scelta (solo amministratore)
export const IMPORT_CAM_NAME = 'Importato';
export const VIDEO_RE = /\.(mp4|m4v|mov|mkv|avi|webm|ts|mts|m2ts|mpg|mpeg|3gp|wmv|dav)$/i;
const NATIVE_RE = /\.(mp4|m4v|mov)$/i; // si copiano così come sono; gli altri si convertono in MP4
const SKIP_DIRS = new Set(['system volume information', '$recycle.bin', 'lost+found', '.trash', '.trashes', '.spotlight-v100', '.fseventsd']);
const MAX_FILES = 5000;
const MAX_DEPTH = 8;
const MAX_LIST = 2000;
const MAX_FILE_BYTES = 8 * 1024 ** 3;
const MIN_FREE = 2 * 1024 ** 3;
const roots = () => (process.env.ARGO_IMPORT_ROOTS ? process.env.ARGO_IMPORT_ROOTS.split(path.delimiter) : ['/mnt', '/media', '/srv']); // la variabile serve solo alle prove

const realRoots = () => roots().map((r) => { try { return fs.realpathSync(r); } catch { return null; } }).filter(Boolean);

/** Percorso assoluto di una cartella leggibile sotto le radici consentite, risolto; altrimenti errore. */
export function safeDir(p) {
  if (typeof p !== 'string' || !p || p.includes('\0') || !path.isAbsolute(p)) throw new Error('Cartella non valida');
  let real;
  try { real = fs.realpathSync(p); } catch { throw new Error('Cartella non trovata'); }
  if (!realRoots().some((r) => real.startsWith(r + path.sep))) throw new Error('Cartella non consentita: scegli una cartella in /mnt, /media o /srv');
  if (!fs.statSync(real).isDirectory()) throw new Error('Cartella non trovata');
  return real;
}

/** Dischi USB montati e altre cartelle di montaggio da cui partire. */
export function places() {
  const out = [];
  const seen = new Set();
  for (const d of listUsb()) {
    if (!d.mountpoint) continue;
    seen.add(d.mountpoint);
    out.push({ path: d.mountpoint, label: [d.label, d.model].filter(Boolean).join(' · ') || d.name, size: d.size, usb: true });
  }
  for (const r of roots()) {
    let names = [];
    try { names = fs.readdirSync(r, { withFileTypes: true }); } catch { continue; }
    for (const e of names) {
      const p = path.join(r, e.name);
      if (seen.has(p) || e.name.startsWith('.') || !e.isDirectory()) continue;
      out.push({ path: p, label: e.name, size: 0, usb: false });
    }
  }
  return out;
}

/** Contenuto di una cartella: sottocartelle e video (senza seguire collegamenti simbolici). */
export function browse(dir) {
  const real = safeDir(dir);
  const dirs = [];
  const files = [];
  let truncated = false;
  for (const e of fs.readdirSync(real, { withFileTypes: true })) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name.toLowerCase())) continue;
    if (dirs.length + files.length >= MAX_LIST) { truncated = true; break; }
    if (e.isDirectory()) dirs.push(e.name);
    else if (e.isFile() && VIDEO_RE.test(e.name)) {
      try { const s = fs.statSync(path.join(real, e.name)); files.push({ name: e.name, size: s.size, mtime: Math.round(s.mtimeMs) }); } catch { /* sparito */ }
    }
  }
  dirs.sort((a, b) => a.localeCompare(b));
  files.sort((a, b) => a.name.localeCompare(b.name));
  let parent = null;
  try { parent = safeDir(path.dirname(real)); } catch { /* sopra la radice: non si sale */ }
  return { path: real, parent, dirs, files, truncated };
}

const keyOf = (base, abs, s) => `${path.relative(base, abs).split(path.sep).join('/')}|${s.size}|${Math.round(s.mtimeMs)}`;

/** Elenco dei video di una cartella (e delle sottocartelle). */
export function scan(dir, recursive = true) {
  const base = safeDir(dir);
  const files = [];
  let truncated = false;
  const walk = (d, depth) => {
    let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of list) {
      if (truncated) return;
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name.toLowerCase())) continue;
      const abs = path.join(d, e.name);
      if (e.isDirectory()) { if (recursive && depth < MAX_DEPTH) walk(abs, depth + 1); continue; }
      if (!e.isFile() || !VIDEO_RE.test(e.name)) continue;
      let s;
      try { s = fs.statSync(abs); } catch { continue; }
      if (files.length >= MAX_FILES) { truncated = true; return; }
      files.push({ abs, name: e.name, size: s.size, mtimeMs: s.mtimeMs, key: keyOf(base, abs, s) });
    }
  };
  walk(base, 0);
  return { base, files, truncated };
}

/** Riassunto per l'anteprima (prima di importare). */
export function preview(dir, recursive = true) {
  const { files, truncated } = scan(dir, recursive);
  const known = db.importedKeys();
  const fresh = files.filter((f) => !known.has(f.key));
  return {
    found: files.length,
    already: files.length - fresh.length,
    toImport: fresh.length,
    bytes: fresh.reduce((n, f) => n + f.size, 0),
    tooBig: fresh.filter((f) => f.size > MAX_FILE_BYTES).length,
    truncated,
    max: MAX_FILES,
  };
}

// ---------- ffprobe / conversione ----------
function run(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { env: cleanEnv(), windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => { if (out.length < 200_000) out += d; });
    p.stderr.on('data', () => {});
    const kill = setTimeout(() => p.kill(), timeoutMs);
    p.on('close', (code) => { clearTimeout(kill); resolve({ code, out }); });
    p.on('error', () => { clearTimeout(kill); resolve({ code: -1, out: '' }); });
  });
}

/** Durata e data di registrazione (creation_time del file, se plausibile) di un video. */
export async function probe(file) {
  const r = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:format_tags=creation_time', '-of', 'json', file], 30_000);
  let durationMs = 0;
  let createdMs = 0;
  try {
    const f = JSON.parse(r.out).format || {};
    durationMs = Math.max(0, Math.round(Number(f.duration) * 1000)) || 0;
    const c = Date.parse(f.tags?.creation_time || '');
    if (c > Date.UTC(2000, 0, 1) && c < Date.now() + 86400_000) createdMs = c;
  } catch { /* file non leggibile */ }
  return { ok: r.code === 0 && durationMs > 0, durationMs, createdMs };
}

/** Copia il video in `dest` (.mp4): MP4/MOV così come sono, gli altri convertiti (prima senza ricodificare, poi con ricodifica). */
async function place(src, dest, size) {
  if (NATIVE_RE.test(src)) { await fs.promises.copyFile(src, dest); return size; }
  const base = ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a:0?'];
  const tail = ['-movflags', '+faststart', dest];
  let r = await run('ffmpeg', [...base, '-c', 'copy', ...tail], 6 * 3600_000);
  if (r.code !== 0 || !fs.existsSync(dest)) {
    fs.rmSync(dest, { force: true });
    r = await run('ffmpeg', [...base, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', ...tail], 6 * 3600_000);
  }
  if (r.code !== 0 || !fs.existsSync(dest)) { fs.rmSync(dest, { force: true }); throw new Error('Video non convertibile in MP4'); }
  return fs.statSync(dest).size;
}

// ---------- lavoro ----------
const job = { running: false, cancel: false, total: 0, done: 0, imported: 0, skipped: 0, failed: 0, current: '', errors: [], startedAt: 0, finishedAt: 0, camName: '', stopped: '' };
export const status = () => ({ ...job, errors: [...job.errors] });

const freeBytes = () => { try { const s = fs.statfsSync(DATA); return s.bavail * s.bsize; } catch { return Infinity; } };
const note = (text) => { job.errors.push(text); if (job.errors.length > 8) job.errors.shift(); };

/** Un file già sul computer di Argo diventa un evento. null = non è un video leggibile. */
async function importOne(f, cam, importClip) {
  const info = await probe(f.abs);
  if (!info.ok) return null;
  const ts = info.createdMs || Math.round(f.mtimeMs);
  const meta = { source: 'usb-import', importKey: f.key, importName: f.name, hubEnd: ts + info.durationMs };
  return (await importClip(cam, { ts, meta, force: true, durationMs: info.durationMs, download: (dest) => place(f.abs, dest, f.size) })) || false;
}

/**
 * Avvia l'importazione (in secondo piano). `cam` = { id, name, … } della telecamera a cui attribuire i video;
 * `importClip` = lib/events.js. Restituisce subito; l'avanzamento sta in `status()`.
 */
export function start({ dir, recursive = true, cam, importClip }) {
  if (job.running) throw new Error('Un\'importazione è già in corso');
  const { files } = scan(dir, recursive);
  const known = db.importedKeys();
  const todo = files.filter((f) => !known.has(f.key));
  Object.assign(job, { running: true, cancel: false, total: todo.length, done: 0, imported: 0, skipped: files.length - todo.length, failed: 0, current: '', errors: [], startedAt: Date.now(), finishedAt: 0, camName: cam.name, stopped: '' });
  (async () => {
    try {
      for (const f of todo) {
        if (job.cancel) { job.stopped = 'cancelled'; break; }
        job.current = f.name;
        try {
          if (f.size > MAX_FILE_BYTES) { job.skipped++; note(`${f.name}: video troppo grande`); continue; }
          if (freeBytes() < MIN_FREE + f.size) { job.stopped = 'space'; break; }
          const ev = await importOne(f, cam, importClip);
          if (ev === null) { job.failed++; note(`${f.name}: video non leggibile`); continue; }
          if (ev) job.imported++; else job.skipped++;
        } catch (err) {
          job.failed++;
          note(`${f.name}: ${String(err.message || err).slice(0, 160)}`);
        } finally { job.done++; }
      }
    } finally { Object.assign(job, { running: false, current: '', finishedAt: Date.now() }); }
  })().catch((err) => console.error(`[importazione] ${err.message}`));
}

export const cancel = () => { job.cancel = true; };

// ---------- caricamento dal browser (trascinando i file) ----------
// Il file arriva a pezzi (così una richiesta non supera mai i limiti di tempo del server) in una cartella provvisoria; a
// caricamento completo segue la stessa strada dei file del disco.
export const CHUNK_MAX = 16 * 1024 ** 2;
const UPLOAD_DIR = path.join(DATA, 'import-tmp');
const uploadFile = (id) => {
  if (!/^[0-9a-f]{32}$/.test(String(id))) throw new Error('Caricamento non valido');
  return path.join(UPLOAD_DIR, `${id}.part`);
};

/** Cancella i caricamenti rimasti a metà (tutti all'avvio, poi quelli fermi da un giorno). */
export function cleanUploads(olderThanMs = 0) {
  let names = [];
  try { names = fs.readdirSync(UPLOAD_DIR); } catch { return; }
  for (const n of names) {
    const p = path.join(UPLOAD_DIR, n);
    try { if (Date.now() - fs.statSync(p).mtimeMs >= olderThanMs) fs.rmSync(p, { force: true }); } catch { /* sparito */ }
  }
}

/** Aggiunge un pezzo al caricamento `id`; `offset` deve coincidere con quanto già ricevuto. */
export function addChunk(id, offset, data) {
  const file = uploadFile(id);
  if (offset === 0) { cleanUploads(86400_000); fs.mkdirSync(UPLOAD_DIR, { recursive: true }); fs.rmSync(file, { force: true }); }
  let have = 0;
  try { have = fs.statSync(file).size; } catch { /* primo pezzo */ }
  if (!data.length || have !== offset) throw new Error('Caricamento non valido');
  const fail = (msg) => { fs.rmSync(file, { force: true }); throw new Error(msg); };
  if (have + data.length > MAX_FILE_BYTES) fail('Video troppo grande');
  if (freeBytes() < MIN_FREE + data.length) fail('Spazio libero insufficiente');
  fs.appendFileSync(file, data);
  return have + data.length;
}

let queue = Promise.resolve(); // un video caricato alla volta
/** Chiude il caricamento `id` e ne fa un evento: { imported } oppure { already }. */
export function finishUpload({ id, name, size, mtime, cam, importClip }) {
  const part = uploadFile(id);
  const base = path.basename(String(name || '').replace(/\\/g, '/')).replace(/[\x00-\x1f]/g, '').slice(-120);
  const ext = VIDEO_RE.exec(base)?.[0].toLowerCase();
  const done = queue.then(async () => {
    const abs = ext ? part.replace(/\.part$/, ext) : part;
    try {
      let have = -1;
      try { have = fs.statSync(part).size; } catch { /* mai arrivato */ }
      if (!ext) throw new Error('Formato video non supportato');
      if (have !== size) throw new Error('Caricamento non valido');
      const mtimeMs = Number.isFinite(mtime) && mtime > Date.UTC(2000, 0, 1) && mtime < Date.now() + 86400_000 ? Math.round(mtime) : Date.now();
      const key = `upload/${base}|${size}|${Math.round(Number(mtime)) || 0}`;
      if (db.importedKeys().has(key)) return { already: true };
      if (freeBytes() < MIN_FREE + size) throw new Error('Spazio libero insufficiente');
      fs.renameSync(part, abs);
      const ev = await importOne({ abs, name: base, size, mtimeMs, key }, cam, importClip);
      if (!ev) throw new Error('Video non leggibile');
      return { imported: true };
    } finally {
      fs.rmSync(part, { force: true });
      fs.rmSync(abs, { force: true });
    }
  });
  queue = done.catch(() => {});
  return done;
}
