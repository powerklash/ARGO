// "Estrai video 24 ore": unisce in un solo MP4 scaricabile tutti i filmati di un giorno, uno dopo l'altro in ordine di
// orario (quelli che si sovrappongono nel tempo, per esempio di telecamere diverse, vengono comunque messi in fila).
//
// Solo l'amministratore. Un solo lavoro alla volta, in secondo piano a bassa priorità. I filmati possono avere
// risoluzione e codec diversi, quindi ognuno è prima portato a un formato comune (1280x720, 15 fotogrammi al secondo,
// H.264, senza audio) e poi i pezzi si uniscono senza ricodificare. Il risultato è TEMPORANEO (non è un archivio): sta in
// data/exports ed è scaricabile per 24 ore, oppure finché non se ne chiede un altro, poi il file viene cancellato.
// I filmati originali non si toccano.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as db from './db.js';
import * as archive from './archive.js';
import { DATA } from './paths.js';
import { cleanEnv } from './child-env.js';

export const EXPORT_DIR = path.join(DATA, 'exports');
const MAX_SPAN = 25 * 3600_000; // un giorno con il cambio dell'ora legale dura al massimo 25 ore
export const TTL = 24 * 3600_000; // how long the finished video stays downloadable
const SEGMENT_TIMEOUT = 3600_000;
const MIN_FREE = 2 * 1024 ** 3; // stop when less than 2 GiB are free: the disk is shared with the database and the events

const job = { state: 'idle', total: 0, done: 0, skipped: 0, from: 0, to: 0, bytes: 0, file: null, expiresAt: 0 };
let current = null; // { cancelled, proc }

export function status() { const available = !!outputFile(); return { ...job, file: job.file ? path.basename(job.file) : null, available }; }
/** The finished video, or null when there is none or it is older than 24 hours (then the file is deleted). */
export function outputFile() {
  if (job.state !== 'done' || !job.file) return null;
  if (Date.now() >= job.expiresAt) { expire(); return null; }
  return fs.existsSync(job.file) ? job.file : null;
}
function expire() {
  removeOld();
  Object.assign(job, { state: 'idle', file: null, bytes: 0, expiresAt: 0 });
}
const sweep = setInterval(() => { if (job.state === 'done' && Date.now() >= job.expiresAt) expire(); }, 600_000);
sweep.unref();
export function cancel() { if (current) { current.cancelled = true; current.proc?.kill(); } }

function ffmpeg(args, ctl, timeoutMs) {
  return new Promise((resolve) => {
    const p = process.platform === 'win32'
      ? spawn('ffmpeg', args, { env: cleanEnv(), windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] })
      : spawn('nice', ['-n', '10', 'ffmpeg', ...args], { env: cleanEnv(), stdio: ['ignore', 'ignore', 'ignore'] });
    ctl.proc = p;
    if (ctl.cancelled) p.kill();
    const kill = setTimeout(() => p.kill(), timeoutMs);
    p.on('close', (code) => { clearTimeout(kill); ctl.proc = null; resolve(code === 0); });
    p.on('error', () => { clearTimeout(kill); ctl.proc = null; resolve(false); });
  });
}

/** File del filmato: quello locale oppure, se è stato archiviato, la copia ripresa dall'archivio; null se non c'è. */
async function sourceOf(c) {
  const local = path.join(db.EVENTS_DIR, c.clip);
  try { if (fs.statSync(local).size > 0) return local; } catch { /* non è sul CT */ }
  if (c.archived && archive.isConfigured() && archive.CLIP_RE.test(c.clip)) {
    try { return await archive.cachedFile(c.clip); } catch { /* archivio non raggiungibile */ }
  }
  return null;
}

const SEGMENT_ARGS = ['-map', '0:v:0', '-an', '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=15',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-threads', '2', '-f', 'mpegts'];

const freeBytes = () => { try { const s = fs.statfsSync(DATA); return s.bavail * s.bsize; } catch { return Infinity; } };

function removeOld() { // the video is temporary: at most one file exists
  try { for (const f of fs.readdirSync(EXPORT_DIR)) if (/^argo-24h-.*\.mp4$/.test(f)) { try { fs.rmSync(path.join(EXPORT_DIR, f), { force: true }); } catch { /* in use */ } } } catch { /* no folder */ }
}

async function run(clips, from, to, ctl) {
  let tmp = null;
  const parts = [];
  try {
    fs.mkdirSync(EXPORT_DIR, { recursive: true });
    tmp = fs.mkdtempSync(path.join(EXPORT_DIR, 'work-'));
    for (const c of clips) {
      if (ctl.cancelled) break;
      if (freeBytes() < MIN_FREE) { job.state = 'error'; job.error = 'space'; return; }
      const src = await sourceOf(c);
      if (ctl.cancelled) break;
      const seg = path.join(tmp, `${String(parts.length).padStart(6, '0')}.ts`);
      if (src && await ffmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file', '-f', 'mov', '-i', src, ...SEGMENT_ARGS, seg], ctl, SEGMENT_TIMEOUT) && fs.existsSync(seg)) parts.push(seg);
      else { fs.rmSync(seg, { force: true }); if (!ctl.cancelled) job.skipped++; }
      job.done++;
    }
    if (ctl.cancelled) { job.state = 'cancelled'; return; }
    if (!parts.length) { job.state = 'error'; job.error = 'none'; return; }
    const list = path.join(tmp, 'list.txt');
    fs.writeFileSync(list, parts.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
    const day = new Date(from + (to - from) / 2); // the middle always falls inside the chosen day, whatever the server time zone
    const pad = (n) => String(n).padStart(2, '0');
    const out = path.join(EXPORT_DIR, `argo-24h-${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}.mp4`);
    const tmpOut = `${out}.part`;
    const ok = await ffmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', tmpOut], ctl, SEGMENT_TIMEOUT);
    if (ctl.cancelled) { fs.rmSync(tmpOut, { force: true }); job.state = 'cancelled'; return; }
    if (!ok || !fs.existsSync(tmpOut)) { fs.rmSync(tmpOut, { force: true }); job.state = 'error'; job.error = 'failed'; return; }
    removeOld();
    fs.renameSync(tmpOut, out);
    job.file = out;
    job.bytes = fs.statSync(out).size;
    job.expiresAt = Date.now() + TTL;
    job.state = 'done';
  } catch (err) {
    console.error(`[estrazione 24 ore] ${err.message}`);
    job.state = 'error';
    job.error = 'failed';
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    if (job.state !== 'done') removeOld(); // an interrupted or failed run leaves no stale file around
  }
}

/** Avvia l'estrazione dei filmati con inizio in [from, to) (millisecondi); `camIds` limita le telecamere. */
export function start({ from, to, camIds = null }) {
  if (current) throw new Error('Estrazione già in corso');
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MAX_SPAN) throw new Error('Giorno non valido');
  const clips = db.clipsBetween(from, to, camIds);
  if (!clips.length) throw new Error('Nessun video in questo giorno');
  removeOld(); // asking for a new video discards the previous one right away
  Object.assign(job, { state: 'running', total: clips.length, done: 0, skipped: 0, from, to, bytes: 0, file: null, expiresAt: 0, error: undefined });
  const ctl = { cancelled: false, proc: null };
  current = ctl;
  run(clips, from, to, ctl).catch((err) => { console.error(`[estrazione 24 ore] ${err.message}`); job.state = 'error'; job.error = 'failed'; }).finally(() => { current = null; });
  return status();
}

/** Toglie i resti di un lavoro interrotto (riavvio dell'app) e il file dell'ultima estrazione. */
export function cleanLeftovers() {
  try { fs.rmSync(EXPORT_DIR, { recursive: true, force: true }); } catch { /* niente da togliere */ }
}
