// Importazione di video da un disco esterno (chiavetta o disco USB già montato): ogni file diventa un evento come quelli
// registrati da Argo (copia nel CT, immagine, anteprima leggera, riconoscimento di persone/volti/veicoli, ricerca nel Registro).
//
// Solo l'amministratore la usa. Si leggono soltanto cartelle sotto /mnt, /media e /srv (dopo aver risolto i collegamenti
// simbolici); i file di partenza non si toccano mai. Un solo lavoro alla volta; un file già importato (stesso percorso,
// stessa dimensione, stessa data) non si importa due volte, e nemmeno lo stesso file (nome, dimensione e data uguali) trovato
// in un'altra cartella, su un altro disco o già caricato dal browser: i doppioni si saltano e a fine lavoro stanno nel report.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { cleanEnv } from './child-env.js';
import { DATA } from './paths.js';
import * as db from './db.js';
import { listUsb } from './usbdisks.js';
import * as archive from './archive.js';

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

/** Cartella dell'archivio di Argo (percorso reale), se è locale: i suoi video sono già eventi di Argo, importarli li duplicherebbe. */
const archiveRoot = () => { const r = archive.localRoot(); if (!r) return null; try { return fs.realpathSync(r); } catch { return null; } };
const inArchive = (real, ar = archiveRoot()) => !!ar && (real === ar || real.startsWith(ar + path.sep));

/** Percorso assoluto di una cartella leggibile sotto le radici consentite, risolto; altrimenti errore. */
export function safeDir(p) {
  if (typeof p !== 'string' || !p || p.includes('\0') || !path.isAbsolute(p)) throw new Error('Cartella non valida');
  let real;
  try { real = fs.realpathSync(p); } catch { throw new Error('Cartella non trovata'); }
  if (!realRoots().some((r) => real.startsWith(r + path.sep))) throw new Error('Cartella non consentita: scegli una cartella in /mnt, /media o /srv');
  if (!fs.statSync(real).isDirectory()) throw new Error('Cartella non trovata');
  if (inArchive(real)) throw new Error('Questa è la cartella dell\'archivio di Argo: i suoi video sono già in Argo');
  return real;
}

/** Dischi USB montati e altre cartelle di montaggio da cui partire. */
export function places() {
  const out = [];
  const seen = new Set();
  const ar = archiveRoot();
  for (const d of listUsb()) {
    if (!d.mountpoint || inArchive(d.mountpoint, ar)) continue;
    seen.add(d.mountpoint);
    out.push({ path: d.mountpoint, label: [d.label, d.model].filter(Boolean).join(' · ') || d.name, size: d.size, usb: true });
  }
  for (const r of roots()) {
    let names = [];
    try { names = fs.readdirSync(r, { withFileTypes: true }); } catch { continue; }
    for (const e of names) {
      const p = path.join(r, e.name);
      if (seen.has(p) || e.name.startsWith('.') || !e.isDirectory() || inArchive(p, ar)) continue;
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
  const ar = archiveRoot();
  let truncated = false;
  for (const e of fs.readdirSync(real, { withFileTypes: true })) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name.toLowerCase()) || inArchive(path.join(real, e.name), ar)) continue;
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

/** Identità di un video senza il percorso: nome|dimensione|data (la stessa per un file su disco e per lo stesso file caricato dal browser). */
const identityOf = (name, size, mtimeMs) => `${name}|${size}|${Math.round(mtimeMs)}`;
/** Identità ricavata dalla chiave salvata in un evento già importato ("cartella/nome|dimensione|data" o "upload:nome|dimensione|data"). */
export function identityFromKey(key) {
  if (typeof key !== 'string') return null;
  const parts = key.replace(/^upload:/, '').split('|');
  if (parts.length < 3) return null;
  const mtime = parts.pop();
  const size = parts.pop();
  return `${parts.join('|').split('/').pop()}|${size}|${mtime}`;
}
/** Identità di tutti i video già importati. */
const knownIdentities = () => {
  const m = new Map();
  for (const r of db.importedEvents()) { const i = identityFromKey(r.k); if (i && !m.has(i)) m.set(i, { id: r.id, ts: r.ts }); }
  return m;
};

const keyOf = (base, abs, s) => `${path.relative(base, abs).split(path.sep).join('/')}|${s.size}|${Math.round(s.mtimeMs)}`;

/** Elenco dei video di una cartella (e delle sottocartelle). */
export function scan(dir, recursive = true) {
  const base = safeDir(dir);
  const ar = archiveRoot();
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
      if (e.isDirectory()) { if (recursive && depth < MAX_DEPTH && !inArchive(abs, ar)) walk(abs, depth + 1); continue; }
      if (!e.isFile() || !VIDEO_RE.test(e.name)) continue;
      let s;
      try { s = fs.statSync(abs); } catch { continue; }
      if (files.length >= MAX_FILES) { truncated = true; return; }
      files.push({ abs, name: e.name, size: s.size, mtimeMs: s.mtimeMs, key: keyOf(base, abs, s), identity: identityOf(e.name, s.size, s.mtimeMs), rel: path.relative(base, abs).split(path.sep).join('/') });
    }
  };
  walk(base, 0);
  return { base, files, truncated };
}

/** Divide i file in da importare e doppioni (già importati, oppure ripetuti nella stessa cartella con lo stesso nome, dimensione e data). */
function sortDuplicates(files) {
  const known = knownIdentities();
  const inScan = new Set();
  const fresh = [];
  const duplicates = [];
  for (const f of files) {
    const ev = known.get(f.identity);
    if (ev) duplicates.push({ name: f.name, path: f.rel, size: f.size, reason: 'imported', eventId: ev.id, eventTs: ev.ts });
    else if (inScan.has(f.identity)) duplicates.push({ name: f.name, path: f.rel, size: f.size, reason: 'repeated' });
    else { inScan.add(f.identity); fresh.push(f); }
  }
  return { fresh, duplicates };
}

/**
 * Controllo dei video scelti sul computer di chi usa il browser (cartella o file): arrivano solo nome, dimensione e data.
 * Risponde come `preview`, più gli indici dei file da caricare e l'elenco dei doppioni.
 */
export function checkFiles(list) {
  const items = (Array.isArray(list) ? list : []).slice(0, MAX_FILES).map((f, i) => ({
    i, name: String(f?.name || '').slice(0, 200), rel: String(f?.path || f?.name || '').slice(0, 400), size: Math.max(0, Number(f?.size) || 0), modified: Number(f?.modified) || 0,
  })).filter((f) => uploadName(f.name));
  for (const f of items) f.identity = identityOf(f.name, f.size, f.modified);
  const { fresh, duplicates } = sortDuplicates(items);
  return {
    found: items.length,
    already: duplicates.length,
    toImport: fresh.length,
    bytes: fresh.reduce((n, f) => n + f.size, 0),
    tooBig: fresh.filter((f) => f.size > MAX_FILE_BYTES).length,
    truncated: Array.isArray(list) && list.length > MAX_FILES,
    max: MAX_FILES,
    fresh: fresh.map((f) => f.i),
    duplicates: duplicates.slice(0, MAX_REPORT),
    duplicatesTotal: duplicates.length,
  };
}

/** Riassunto per l'anteprima (prima di importare). */
export function preview(dir, recursive = true) {
  const { files, truncated } = scan(dir, recursive);
  const { fresh, duplicates } = sortDuplicates(files);
  return {
    found: files.length,
    already: duplicates.length,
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

const NAME_DATE_RE = /(?<!\d)((?:19|20)\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])[-_ T.]?([01]\d|2[0-3])[-_.:]?([0-5]\d)[-_.:]?([0-5]\d)(?!\d)/;
/** Fuso orario IANA valido (es. "Europe/Rome"), altrimenti null. */
export const validZone = (tz) => {
  if (typeof tz !== 'string' || tz.length > 60) return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return null; }
};

/** Millisecondi UTC di un'ora "da muro" (anno, mese, giorno, ore…) nel fuso `tz`; senza fuso vale l'ora locale del computer. */
function wallToMs(y, mo, d, h, mi, se, tz) {
  const zone = validZone(tz);
  if (!zone) return new Date(y, mo - 1, d, h, mi, se).getTime();
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const offsetAt = (ms) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  };
  const wall = Date.UTC(y, mo - 1, d, h, mi, se);
  let ms = wall - offsetAt(wall);
  ms = wall - offsetAt(ms); // seconda passata: vicino al cambio ora legale
  return ms;
}

/**
 * Data e ora scritte nel nome del file (20240301081805, VID_20240301_081805, 2024-03-01_08-18-05…), lette come ora del
 * fuso `tz` (quello del browser di chi importa: i nomi dati dalle telecamere sono in ora locale, mentre il CT gira in UTC);
 * 0 se nel nome non ce ne sono.
 */
export function dateFromName(name, tz) {
  const m = NAME_DATE_RE.exec(String(name));
  if (!m) return 0;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1) return 0; // giorno inesistente (31 febbraio…)
  const ms = wallToMs(y, mo, d, h, mi, se, tz);
  return ms < Date.now() + 86400_000 ? ms : 0;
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
const MAX_REPORT = 500; // doppioni elencati nel report (il totale è sempre esatto)
const job = { running: false, cancel: false, total: 0, done: 0, imported: 0, skipped: 0, failed: 0, current: '', errors: [], duplicates: [], duplicatesTotal: 0, startedAt: 0, finishedAt: 0, camName: '', stopped: '' };
export const status = () => ({ ...job, errors: [...job.errors], duplicates: [...job.duplicates] });

const freeBytes = () => { try { const s = fs.statfsSync(DATA); return s.bavail * s.bsize; } catch { return Infinity; } };
const note = (text) => { job.errors.push(text); if (job.errors.length > 8) job.errors.shift(); };

/**
 * Avvia l'importazione (in secondo piano). `cam` = { id, name, … } della telecamera a cui attribuire i video;
 * `importClip` = lib/events.js. Restituisce subito; l'avanzamento sta in `status()`.
 */
export function start({ dir, recursive = true, cam, importClip, tz = null }) {
  if (job.running) throw new Error('Un\'importazione è già in corso');
  const { files } = scan(dir, recursive);
  const { fresh: todo, duplicates } = sortDuplicates(files);
  Object.assign(job, { running: true, cancel: false, total: todo.length, done: 0, imported: 0, skipped: duplicates.length, failed: 0, current: '', errors: [], duplicates: duplicates.slice(0, MAX_REPORT), duplicatesTotal: duplicates.length, startedAt: Date.now(), finishedAt: 0, camName: cam.name, stopped: '' });
  (async () => {
    try {
      for (const f of todo) {
        if (job.cancel) { job.stopped = 'cancelled'; break; }
        job.current = f.name;
        try {
          if (f.size > MAX_FILE_BYTES) { job.skipped++; note(`${f.name}: video troppo grande`); continue; }
          if (freeBytes() < MIN_FREE + f.size) { job.stopped = 'space'; break; }
          const info = await probe(f.abs);
          if (!info.ok) { job.failed++; note(`${f.name}: video non leggibile`); continue; }
          const ts = info.createdMs || dateFromName(f.name, tz) || Math.round(f.mtimeMs);
          const meta = { source: 'usb-import', importKey: f.key, importName: f.name, hubEnd: ts + info.durationMs };
          const ev = await importClip(cam, { ts, meta, force: true, durationMs: info.durationMs, download: (dest) => place(f.abs, dest, f.size) });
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

// ---------- video caricati dal browser (trascinati nella finestra) ----------
const UPLOAD_DIR = path.join(DATA, 'import-tmp');
let uploading = false;
export const cleanUploads = () => fs.rmSync(UPLOAD_DIR, { recursive: true, force: true }); // resti di un riavvio a metà
export const MAX_UPLOAD = MAX_FILE_BYTES;
export const uploadName = (name) => typeof name === 'string' && name.length <= 200 && !/[\0/\\]/.test(name) && VIDEO_RE.test(name);

/**
 * Salva in una cartella temporanea un video ricevuto dal browser e lo importa come gli altri; il file temporaneo si cancella
 * sempre. Uno alla volta. Restituisce { status: 'imported' | 'duplicate' | 'skipped' }.
 */
export async function importUpload({ stream, name, size, modified, cam, importClip, tz = null }) {
  if (uploading) throw new Error('Un caricamento è già in corso');
  if (freeBytes() < MIN_FREE + 2 * size) throw new Error('Spazio su disco insufficiente');
  uploading = true;
  const tmp = path.join(UPLOAD_DIR, `${randomUUID()}${path.extname(name).toLowerCase()}`);
  try {
    const key = `upload:${name}|${size}|${modified}`;
    if (knownIdentities().has(identityOf(name, size, modified))) { stream.resume(); return { status: 'duplicate' }; }
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    await pipeline(stream, fs.createWriteStream(tmp));
    const got = fs.statSync(tmp).size;
    if (!got || (size && got !== size)) throw new Error('Caricamento incompleto');
    const info = await probe(tmp);
    if (!info.ok) throw new Error('Video non leggibile');
    const ts = info.createdMs || dateFromName(name, tz) || modified || Date.now();
    const meta = { source: 'usb-import', importKey: key, importName: name, hubEnd: ts + info.durationMs, upload: true };
    const ev = await importClip(cam, { ts, meta, force: true, durationMs: info.durationMs, download: (dest) => place(tmp, dest, got) });
    return { status: ev ? 'imported' : 'skipped' };
  } finally {
    uploading = false;
    fs.rmSync(tmp, { force: true });
  }
}
