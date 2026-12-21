// Eventi delle telecamere: movimento, persone, veicoli, animali, pacchi e campanello.
//
//  - interroga ogni hub/telecamera Reolink (GetEvents) e riconosce il momento in cui uno
//    stato passa da 0 a 1;
//  - invia subito l'evento ai browser aperti (lampo rosso, notifica, popup del campanello);
//  - salva nel database l'evento con istantanea e, se richiesto, un breve filmato;
//  - le telecamere a batteria che dormono NON vengono interrogate: lo farebbe svegliare.
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { cleanEnv } from './child-env.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import * as reolink from './reolink.js';
import * as eufyMotion from './eufy-motion.js';
import * as eufyPush from './eufy-push.js';
import * as eufyClip from './eufy-clip.js';
import * as recognition from './recognition.js';
import { audioFilterArgs } from './audio-filter.js';
import { recordDecision, isExcluded } from './record-policy.js';
import { override } from './cam-notify.js';
import { publicEvent } from './public-event.js';
import * as reolinkHub from './reolink-hub.js';
import * as archive from './archive.js';
import * as live from './live-connections.js';
import * as db from './db.js';
import { getSettings } from './settings.js';
import { createSlots, withRetry } from './clip-slots.js';

export const bus = new EventEmitter();
const POLL_MS = 1500;
const MOTION_DELAY_MS = 3500; // attesa per capire se il movimento è una persona/un veicolo

let ctx = { getCameras: () => [], patchCamera: () => {} };
const state = new Map(); // camId -> stato di rilevamento
const caps = new Map(); // camId -> { battery, doorbell, support }
const blocked = new Map(); // chiave sessione -> timestamp di ripresa
let timer = null;
const clipSlots = createSlots();

const st = (id) => {
  if (!state.has(id)) state.set(id, { last: {}, firstPoll: true, sleeping: false, online: true, lastEventAt: {}, aiAt: 0, motionTimer: null });
  return state.get(id);
};

export const getCaps = (id) => caps.get(id) || null;
export const getStatus = (id) => {
  const s = state.get(id);
  return s ? { sleeping: s.sleeping, online: s.online } : null;
};

// ---------- salvataggio ----------
const pad = (n) => String(n).padStart(2, '0');
function eventFile(cam, ts, kind, ext) {
  const d = new Date(ts);
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const name = `${cam.id}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${kind}.${ext}`;
  fs.mkdirSync(path.join(db.EVENTS_DIR, day), { recursive: true });
  return { rel: `${day}/${name}`, abs: path.join(db.EVENTS_DIR, day, name) };
}

function fetchFrame(cam) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: '127.0.0.1', port: Number(process.env.GO2RTC_API_PORT) || 1984, path: `/api/frame.jpeg?src=${encodeURIComponent(`${cam.id}_main`)}`, timeout: 15000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => (res.statusCode === 200 ? resolve(Buffer.concat(chunks)) : reject(new Error(`HTTP ${res.statusCode}`))));
      },
    );
    req.on('timeout', () => req.destroy(new Error('tempo scaduto')));
    req.on('error', reject);
  });
}

export async function takeSnapshot(cam) {
  if (cam.brand === 'reolink') {
    try { return await reolink.snapshot(cam); } catch { /* ripiego sul flusso video */ }
  }
  return fetchFrame(cam);
}

function recordClip(cam, seconds, abs, extraSec = 25) {
  return new Promise((resolve) => {
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y', '-rtsp_transport', 'tcp', '-i', `rtsp://127.0.0.1:8554/${cam.id}_main`,
      '-t', String(seconds), '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'copy', ...audioFilterArgs(cam), '-c:a', 'aac', '-movflags', '+faststart', abs,
    ];
    const p = spawn('ffmpeg', args, { env: cleanEnv(), windowsHide: true });
    const kill = setTimeout(() => p.kill(), (seconds + extraSec) * 1000);
    p.on('close', (code) => {
      clearTimeout(kill);
      resolve(code === 0 && fs.existsSync(abs) && fs.statSync(abs).size > 2000);
    });
    p.on('error', () => resolve(false));
  });
}

// Anteprima leggera di ogni filmato (H.264, larghezza massima 854, bitrate basso): serve alla riproduzione nell'elenco
// eventi (e rende guardabili anche i filmati HEVC). L'originale resta alla massima qualità per il download.
const previewQueue = [];
let previewRunning = false;
function makePreview(event, clipRel, durationMs = 0, { archiveAfter = false } = {}) {
  previewQueue.push({ event, clipRel, durationMs, archiveAfter });
  pumpPreviews();
}
function pumpPreviews() {
  if (previewRunning) return;
  const job = previewQueue.shift();
  if (!job) return;
  previewRunning = true;
  const src = path.join(db.EVENTS_DIR, job.clipRel);
  const rel = job.clipRel.replace(/\.mp4$/, '_p.mp4');
  const dst = path.join(db.EVENTS_DIR, rel);
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-vf', "scale='min(854,iw)':-2",
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '31', '-pix_fmt', 'yuv420p', '-threads', '1', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', dst];
  const p = process.platform === 'win32' ? spawn('ffmpeg', args, { env: cleanEnv(), windowsHide: true }) : spawn('nice', ['-n', '10', 'ffmpeg', ...args], { env: cleanEnv() });
  const kill = setTimeout(() => p.kill(), Math.max(180000, Math.min(2 * 3600_000, job.durationMs * 0.5))); // i video lunghi (importati) hanno più tempo
  const done = (ok) => {
    clearTimeout(kill);
    if (ok && db.getEvent(job.event.id)) { // l'evento può essere stato eliminato nel frattempo
      db.updateEvent(job.event.id, { preview: rel });
      bus.emit('event-update', { id: job.event.id, camId: job.event.camId, preview: rel });
      bus.emit('preview-ready', { id: job.event.id });
    } else fs.rmSync(dst, { force: true });
    // Video importato più vecchio dei giorni d'archivio: finita l'analisi va subito nell'archivio (se fallisce, ci pensa il passaggio periodico)
    if (job.archiveAfter) archive.archiveEvent(job.event.id).catch((err) => console.error(`[archivio] filmato importato non spostato: ${err.message}`));
    previewRunning = false;
    pumpPreviews();
  };
  p.on('close', (code) => done(code === 0 && fs.existsSync(dst) && fs.statSync(dst).size > 1000));
  p.on('error', () => done(false));
}

async function store(cam, kind, ts, meta = null, given = null, review = false) {
  const s = getSettings().events;
  if (!s.enabled) return null;
  if (review) { // movimento escluso: si registra solo se l'immagine mostra qualcosa che la telecamera tiene
    given ||= await takeSnapshot(cam);
    kind = await keptKind(cam, given);
    if (!kind) return null;
  }
  const event = { ts, camId: cam.id, camName: cam.name, kind, meta };
  const fromPush = meta?.source === 'eufy-push';
  // Telecamera a batteria che ha segnalato l'evento via cloud: non la si sveglia per un'istantanea né per il filmato.
  if (s.snapshot && !(fromPush && cam.battery && !given)) {
    try {
      const f = eventFile(cam, ts, kind, 'jpg');
      const jpg = given || await takeSnapshot(cam);
      fs.writeFileSync(f.abs, jpg);
      event.snapshot = f.rel;
      event.bytes = jpg.length;
    } catch (err) {
      console.warn(`[eventi] istantanea di «${cam.name}» non riuscita: ${err.message}`); // l'evento si registra lo stesso, senza immagine
    }
  }
  event.id = db.insertEvent(event);
  bus.emit('event', event);
  bus.emit('stored', event); // il riconoscimento (volti, mezzi) si aggancia qui
  if (s.clipSeconds > 0 && !(fromPush && cam.battery)) {
    const release = clipSlots.take();
    if (!release) console.warn(`[eventi] filmato di «${cam.name}» non registrato: ${clipSlots.running} registrazioni già in corso`);
    else {
      const f = eventFile(cam, ts, kind, 'mp4');
      withRetry(() => recordClip(cam, s.clipSeconds, f.abs))
        .then((ok) => {
          if (!ok) { console.warn(`[eventi] filmato di «${cam.name}» non registrato: il video della telecamera non è partito`); return; }
          let clipBytes = 0;
          try { clipBytes = fs.statSync(f.abs).size; } catch { /* dimensione non disponibile */ }
          db.updateEvent(event.id, { clip: f.rel, bytes: (event.bytes || 0) + clipBytes });
          makePreview(event, f.rel);
          bus.emit('event-update', { id: event.id, camId: cam.id, clip: f.rel });
        })
        .finally(release);
    }
  }
  if (fromPush && cam.battery && s.clipSeconds > 0 && !event.clip) fetchBatteryClip(event, cam, meta?.eufy?.clip);
  return event;
}

/**
 * Telecamera Eufy a batteria: il filmato dell'evento sta sulla sua scheda interna. Lo si scarica (la telecamera si
 * sveglia per il download), lo si converte in mp4 e se ne ricava l'immagine dell'evento quando la notifica non l'aveva.
 */
const CLIP_FIRST_WAIT_MS = Number(process.env.EUFY_CLIP_FIRST_WAIT_MS ?? 15_000);
const CLIP_RETRY_WAIT_MS = Number(process.env.EUFY_CLIP_RETRY_WAIT_MS ?? 60_000);
const liveState = new Map(); // telecamera -> { running, lastOk }: una sola registrazione dal vivo alla volta e non più di una al minuto (batteria)
const LIVE_RETRY_WAITS_MS = [0, Number(process.env.EUFY_LIVE_RETRY_MS ?? 40_000), Number(process.env.EUFY_LIVE_RETRY_MS ?? 40_000) * 2];
const LIVE_WAKE_MS = Number(process.env.EUFY_LIVE_WAKE_MS ?? 75_000);
async function fetchBatteryClip(event, cam, clip) {
  const raw = eventFile(cam, event.ts, event.kind, 'raw');
  const mp4 = eventFile(cam, event.ts, event.kind, 'mp4');
  const jpg = eventFile(cam, event.ts, event.kind, 'jpg');
  // Il filmato (originale o ripreso dal vivo) è pronto in mp4.abs: lo si collega all'evento e se ne ricava l'immagine.
  const attach = async (how) => {
    const patch = { clip: mp4.rel, bytes: (event.bytes || 0) + fs.statSync(mp4.abs).size };
    let newImage = false;
    if (!event.snapshot && await frameFromVideo(mp4.abs, jpg.abs)) {
      patch.snapshot = jpg.rel;
      patch.bytes += fs.statSync(jpg.abs).size;
      newImage = true;
    }
    db.updateEvent(event.id, patch);
    makePreview(event, mp4.rel);
    bus.emit('event-update', { id: event.id, camId: cam.id, ...patch });
    if (newImage) bus.emit('stored', { ...event, snapshot: jpg.rel }); // ora c'è un'immagine: parte il riconoscimento
    console.log(`[eventi] filmato di «${cam.name}» ${how}`);
  };
  let downloadError = clip ? '' : 'la notifica non indica il file del filmato';
  let haveLive = false;
  try {
    // 1) Subito: si sveglia la telecamera e si registra dal vivo (non è il filmato originale, e consuma batteria). Così
    // l'evento ha un clip e un'immagine in ogni caso; a telecamera sveglia il download del punto 2 ha anche più probabilità.
    const st = liveState.get(cam.id) || {};
    if (st.badUntil > Date.now()) console.warn(`[eventi] «${cam.name}»: registrazione dal vivo sospesa (non riesce da ${st.fails} eventi di fila, si riprova più tardi per non scaricare la batteria)`);
    else if (st.running) console.warn(`[eventi] «${cam.name}»: registrazione dal vivo già in corso`);
    else if (Date.now() - (st.lastOk || 0) < 60_000) console.warn(`[eventi] «${cam.name}»: registrazione dal vivo già fatta da poco, si risparmia la batteria`);
    else {
      liveState.set(cam.id, { ...st, running: true });
      try {
        // La telecamera a batteria spesso chiude la sessione mentre sta ancora registrando l'evento: si riprova dopo un po' (3 volte).
        for (let i = 0; i < LIVE_RETRY_WAITS_MS.length && !haveLive; i++) {
          if (LIVE_RETRY_WAITS_MS[i]) await new Promise((r) => setTimeout(r, LIVE_RETRY_WAITS_MS[i]));
          if (!db.getEvent?.(event.id)) return;
          try {
            const eufy = await import('./eufy.js');
            await eufy.wake(cam, LIVE_WAKE_MS);
            const okLive = await recordClip(cam, getSettings().events.clipSeconds, mp4.abs, 20);
            if (!db.getEvent?.(event.id)) { fs.rmSync(mp4.abs, { force: true }); return; }
            if (okLive) { await attach('registrato dal vivo dopo la notifica'); haveLive = true; liveState.set(cam.id, { running: true, lastOk: Date.now(), fails: 0 }); } else console.warn(`[eventi] registrazione dal vivo di «${cam.name}» non riuscita (tentativo ${i + 1})`);
          } catch (e) {
            console.warn(`[eventi] registrazione dal vivo di «${cam.name}» non riuscita (tentativo ${i + 1}): ${e.message}`);
          }
        }
      } finally {
        // Se la registrazione dal vivo non riesce per 3 eventi di fila (la telecamera chiude la sessione, modello che non
        // la accetta) si sospende per 6 ore: ogni tentativo sveglia la telecamera e consuma batteria per niente.
        const cur = liveState.get(cam.id) || {};
        const fails = haveLive ? 0 : (cur.fails || 0) + 1;
        liveState.set(cam.id, { running: false, lastOk: cur.lastOk, fails, badUntil: !haveLive && fails >= 3 ? Date.now() + 6 * 3600_000 : 0 });
      }
    }
    // 2) Poi si chiede il filmato originale alla memoria della telecamera; se arriva, sostituisce quello registrato dal vivo.
    // Si riprova solo se il collegamento non si stabilisce. Su molti modelli la telecamera non accetta la richiesta.
    if (clip && eufyClip.available()) {
      const waits = [haveLive ? 0 : CLIP_FIRST_WAIT_MS, CLIP_RETRY_WAIT_MS];
      for (let i = 0; i < waits.length; i++) {
        await new Promise((r) => setTimeout(r, waits[i]));
        if (!db.getEvent?.(event.id)) return; // evento eliminato nel frattempo
        try {
          const { codec } = await eufyClip.download(clip, raw.abs);
          const orig = eventFile(cam, event.ts, event.kind, 'mp4'); // stesso nome: l'originale prende il posto del clip dal vivo
          const tmp = orig.abs + '.orig.mp4';
          if (!await eufyClip.toMp4(raw.abs, tmp, codec)) throw Error('conversione del video non riuscita');
          if (!db.getEvent?.(event.id)) { fs.rmSync(tmp, { force: true }); return; }
          fs.renameSync(tmp, orig.abs);
          const patch = { clip: orig.rel, bytes: (event.bytes || 0) + fs.statSync(orig.abs).size };
          db.updateEvent(event.id, patch);
          makePreview(event, orig.rel);
          bus.emit('event-update', { id: event.id, camId: cam.id, ...patch });
          console.log(`[eventi] filmato di «${cam.name}» scaricato dalla telecamera (originale)`);
          return;
        } catch (e) {
          downloadError = e.message;
          if (i === waits.length - 1 || !/Timeout connecting|collegamento P2P/i.test(e.message)) break;
          console.warn(`[eventi] filmato di «${cam.name}»: ${e.message}; riprovo tra ${Math.round(waits[i + 1] / 1000)} s`);
        }
      }
      console.warn(`[eventi] filmato di «${cam.name}» non scaricato dalla telecamera: ${downloadError}`);
    }
    if (!haveLive && !db.getEvent?.(event.id)?.clip) console.error(`[eventi] filmato di «${cam.name}» non ottenuto${downloadError ? ` (dalla telecamera: ${downloadError})` : ''}`);
  } catch (err) {
    console.error(`[eventi] filmato di «${cam.name}»: ${err.message}`);
  } finally {
    fs.rmSync(raw.abs, { force: true });
  }
}

/** Un fotogramma del filmato (a `sec` secondi) in `outAbs`. */
function frameFromVideo(videoAbs, outAbs, sec = 1.5) {
  return new Promise((resolve) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(sec), '-i', videoAbs, '-frames:v', '1', '-q:v', '3', outAbs], { env: cleanEnv(), windowsHide: true });
    const kill = setTimeout(() => p.kill(), 20000);
    p.on('close', () => { clearTimeout(kill); resolve(fs.existsSync(outAbs) && fs.statSync(outAbs).size > 500); });
    p.on('error', () => { clearTimeout(kill); resolve(false); });
  });
}

/**
 * Evento da una registrazione già esistente (hub o scheda Reolink): `download(destAbs)` copia il filmato nel CT;
 * se ne ricava l'immagine, parte il riconoscimento (senza lampo né popup: l'evento è già passato) e l'anteprima leggera.
 */
export async function importClip(cam, { ts, meta, download, force = false, durationMs = 0 }) {
  // force = video scelto dall'amministratore (importazione da disco esterno): si registra sempre, senza le esclusioni delle telecamere.
  if (!force && (!getSettings().events.enabled || cam.saveEvents === false)) return null;
  // Il filmato dell'hub non dice che cosa ha visto: se il movimento è escluso lo decide l'analisi.
  const decision = force ? 'record' : recordDecision(cam, 'motion', canClassify());
  if (decision === 'skip') return null;
  if (force) for (let n = 0; n < 600 && fs.existsSync(eventFile(cam, ts, 'motion', 'mp4').abs); n++) ts += 1000; // stesso secondo: non si sovrascrive
  const f = eventFile(cam, ts, 'motion', 'mp4');
  let bytes;
  try { bytes = await download(f.abs); } catch (err) { fs.rmSync(f.abs, { force: true }); throw err; }
  const j = eventFile(cam, ts, 'motion', 'jpg');
  const hasImg = await frameFromVideo(f.abs, j.abs, force ? Math.min(1.5, durationMs / 2000) : 1.5);
  let kind = 'motion';
  if (decision === 'review') {
    kind = hasImg ? await keptKind(cam, fs.readFileSync(j.abs)) : null;
    if (!kind) { removeFiles([f.rel, j.rel]); return null; }
  } else if (force && hasImg && canClassify()) kind = (await recognition.classifyJpeg(fs.readFileSync(j.abs)).catch(() => null)) || 'motion';
  const event = { ts, camId: cam.id, camName: cam.name, kind, meta, clip: f.rel, snapshot: hasImg ? j.rel : undefined, bytes: bytes + (hasImg ? fs.statSync(j.abs).size : 0) };
  event.id = db.insertEvent(event);
  if (event.snapshot) bus.emit('stored', event);
  makePreview(event, f.rel, durationMs, { archiveAfter: force });
  bus.emit('event-update', { id: event.id, camId: cam.id, clip: f.rel });
  return event;
}

/** L'analisi delle immagini può dire che cosa c'è in un movimento? */
const canClassify = () => {
  const r = getSettings().recognition;
  return getSettings().events.snapshot && (r.faces || r.vehicles || r.pets || r.vehicleIds);
};

/** Il tipo riconosciuto nell'immagine, se la telecamera lo registra; altrimenti null. */
async function keptKind(cam, jpg) {
  const kind = await recognition.classifyJpeg(jpg);
  return kind && !isExcluded(cam, kind) ? kind : null;
}

// ---------- file di un evento ----------
export const removeFiles = (rels) => { for (const rel of rels) if (rel) fs.rm(path.join(db.EVENTS_DIR, rel), { force: true }, () => {}); };
const removeArchived = (rel) => archive.remove(rel).catch((err) => console.error(`[archivio] filmato non cancellato (${rel}): ${err.message}`));

/** Elimina un evento con tutto ciò che gli appartiene (file, volti, copia in archivio). */
export function deleteEventData(id) {
  const e = db.deleteEvent(id);
  if (!e) return false;
  removeFiles([e.snapshot, e.clip, e.preview, e.tracks, ...e.crops]);
  if (e.archived && e.clip) removeArchived(e.clip);
  if (e.archivedAll) [e.snapshot, e.preview].forEach((rel) => rel && removeArchived(rel));
  return true;
}
// ---------- rilevamento ----------
function shouldFlash(cam, kind) {
  if (kind === 'fire' || kind === 'flood') return true; // gli allarmi lampeggiano sempre
  if (cam.alerts === false || kind === 'visitor') return false;
  const mine = override(cam, kind); // le scelte della telecamera superano quelle generali
  if (mine) return mine === 'on';
  const f = getSettings().flash;
  if (f.kinds.includes(kind)) return true;
  // Telecamera senza rilevamento persone: vale il semplice movimento.
  const sup = caps.get(cam.id)?.support;
  return kind === 'motion' && f.motionFallback && !f.kinds.includes('motion') && !(sup?.person || sup?.vehicle || sup?.pet);
}

/**
 * Registra un evento rilevato. `test` = prova da interfaccia (lampo/popup senza salvare);
 * `persist` = prova che salva davvero l'evento (marcato come test) per verificare il database.
 */
export function raise(cam, kind, { test = false, persist = false, meta = null, jpg = null } = {}) {
  const s = st(cam.id);
  const now = Date.now();
  if (kind !== 'motion' && kind !== 'visitor') s.aiAt = now;
  bus.emit('detect', { camId: cam.id, camName: cam.name, kind, ts: now, flash: shouldFlash(cam, kind), test });
  if (kind === 'visitor') bus.emit('visitor', { camId: cam.id, camName: cam.name, ts: now, test, notify: cam.alerts !== false && override(cam, 'visitor') !== 'off' });
  if (test && !persist) return;
  if (cam.saveEvents === false && kind !== 'fire' && kind !== 'flood') return; // l'utente ha escluso questa telecamera dal database
  const cooldown = getSettings().events.cooldown * 1000;
  if (!persist && kind !== 'visitor' && now - (s.lastEventAt[kind] || 0) < cooldown) return;
  s.lastEventAt[kind] = now;
  // Tipi esclusi per questa telecamera: non si registrano (lampo e avvisi restano).
  const sup = caps.get(cam.id)?.support;
  const decision = test ? 'store' : recordDecision(cam, kind, canClassify() && !(sup?.person || sup?.vehicle || sup?.pet));
  if (decision === 'skip') return;
  store(cam, kind, now, test ? { ...(meta || {}), test: true } : meta, jpg, decision === 'review').catch((err) => console.error(`[eventi] salvataggio non riuscito: ${err.message}`));
}

function handleStates(cam, res) {
  const s = st(cam.id);
  if (res.sleeping !== s.sleeping || res.online !== s.online) {
    s.sleeping = res.sleeping;
    s.online = res.online;
    bus.emit('status', { camId: cam.id, sleeping: s.sleeping, online: s.online });
  }
  if (res.support) {
    const c = caps.get(cam.id) || {};
    caps.set(cam.id, { ...c, support: res.support, doorbell: c.doorbell || res.support.visitor });
  }
  if (!res.ev) return;
  const first = s.firstPoll;
  s.firstPoll = false;
  for (const kind of Object.keys(res.ev)) {
    const on = res.ev[kind];
    const was = s.last[kind];
    s.last[kind] = on;
    if (first || !on || was) continue; // solo i fronti di salita (0 -> 1), non lo stato iniziale
    if (kind === 'md') {
      const sup = caps.get(cam.id)?.support;
      if (!(sup?.person || sup?.vehicle || sup?.pet)) { raise(cam, 'motion'); continue; }
      // Con il rilevamento AI il movimento puro si salva solo se nessuna persona/veicolo/animale segue.
      const at = Date.now();
      clearTimeout(s.motionTimer);
      s.motionTimer = setTimeout(() => { if (s.aiAt < at - 1000) raise(cam, 'motion'); }, MOTION_DELAY_MS);
    } else {
      raise(cam, kind);
    }
  }
}

async function pollGroup(key, group) {
  if ((blocked.get(key) || 0) > Date.now()) return;
  try {
    const res = await reolink.pollEvents(group[0], group.map((c) => c.params.channel || 1));
    for (const cam of group) handleStates(cam, res[cam.params.channel || 1]);
  } catch (err) {
    if (/Accesso rifiutato/.test(err.message)) blocked.set(key, Date.now() + 5 * 60_000);
  }
}

async function loop() {
  try {
    const groups = new Map();
    for (const cam of ctx.getCameras()) {
      if (cam.brand !== 'reolink' || !cam.params?.host) continue;
      const key = reolink.sessionKey(cam);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(cam);
    }
    await Promise.all([...groups].map(([k, g]) => pollGroup(k, g)));
  } finally {
    timer = setTimeout(loop, POLL_MS);
  }
}

/** Legge batteria/campanello delle telecamere Reolink (una volta, in sottofondo). */
async function detectCapabilities() {
  for (const cam of ctx.getCameras()) {
    if (cam.brand !== 'reolink' || caps.get(cam.id)?.fixed) continue;
    try {
      const c = await reolink.capabilities(cam);
      caps.set(cam.id, { ...(caps.get(cam.id) || {}), ...c, fixed: true });
      if (cam.battery === undefined && c.battery) ctx.patchCamera(cam.id, { battery: true });
    } catch { /* hub non raggiungibile: si riprova al prossimo cambio telecamere */ }
  }
}

// ---------- pulizia ----------
function purge() {
  // Con l'archivio attivo la durata complessiva è quella dell'archivio (0 = per sempre) e vale anche per i filmati
  // archiviati; senza archivio vale la durata degli eventi, e i filmati già in archivio non si toccano mai.
  const arch = archive.isEnabled();
  const days = arch ? archive.keepDays() : getSettings().events.retentionDays;
  const gone = db.purgeEvents(days, { includeArchived: arch });
  removeFiles(gone.local);
  gone.remote.forEach(removeArchived);
  recognition.invalidateFaces(); // i volti cancellati non devono restare nel confronto
  db.purgeAlerts(60); // gli allarmi di sistema si tengono due mesi
}

const reconcileEufy = () => eufyMotion.reconcile(ctx.getCameras(), raise, eufyPush.isActive());

export function start(context) {
  ctx = context;
  // Le notifiche push del cloud Eufy diventano eventi; finché arrivano, il movimento non si indovina più dal video.
  eufyPush.start({
    getCameras: () => ctx.getCameras(),
    onEvent: (cam, kind, opts) => raise(cam, kind, opts),
    onState: () => reconcileEufy(),
  });
  reolinkHub.start({ getCameras: () => ctx.getCameras(), importClip });
  loop();
  detectCapabilities();
  reconcileEufy();
  setTimeout(() => { for (const r of db.eventsWithoutPreview(150)) makePreview({ id: r.id }, r.clip); }, 30_000).unref(); // anteprime dei filmati già salvati
  purge();
  setInterval(purge, 6 * 3600_000).unref();
}

export const refresh = () => { reconcileEufy(); return detectCapabilities(); };

export function stop() {
  clearTimeout(timer);
  eufyPush.stop();
  reolinkHub.stop();
  eufyMotion.stopAll();
}

// ---------- canale SSE verso i browser ----------
const clients = new Set(); // { res, canSee }
const send = (type, data) => {
  const frame = (d) => `event: ${type}\ndata: ${JSON.stringify(d)}\n\n`;
  const msg = frame(data);
  let limited = null; // versione pubblica, preparata solo se serve a qualcuno
  // Gli eventi portano nomi e riconoscimenti: a chi non è amministratore va solo la versione pubblica.
  const isAlert = type === 'alert' || type === 'alert-update';
  for (const c of clients) {
    // Ogni browser riceve solo gli eventi delle telecamere che può vedere; gli allarmi di sistema solo l'amministratore.
    if (data?.camId && !c.canSee(data.camId)) continue;
    if (isAlert && !data?.camId && !c.admin) continue;
    if (c.kiosk && (type === 'event' || type === 'event-update')) continue; // l'utente kiosk non riceve gli eventi salvati
    c.res.write(c.admin || (type !== 'event' && type !== 'event-update') ? msg : (limited ??= frame(publicEvent(data))));
  }
};
for (const type of ['detect', 'visitor', 'status', 'event', 'event-update', 'privacy', 'alert', 'alert-update']) bus.on(type, (d) => send(type, d));

/**
 * canSee(idTelecamera) → true se l'utente collegato può vedere quella telecamera. `owner` = { userId, sessionHash }:
 * il canale si registra in lib/live-connections.js, così si chiude quando la sessione viene revocata.
 */
export function sseHandler(req, res, canSee = () => true, admin = false, owner = null, kiosk = false) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  for (const cam of ctx.getCameras()) {
    const s = getStatus(cam.id);
    if (s && canSee(cam.id)) res.write(`event: status\ndata: ${JSON.stringify({ camId: cam.id, ...s })}\n\n`);
  }
  const client = { res, canSee, admin, kiosk };
  clients.add(client);
  const ping = setInterval(() => res.write(': ping\n\n'), 20000);
  const unregister = owner ? live.register({ ...owner, kind: 'events', close: () => { clients.delete(client); res.end(); } }) : () => {};
  req.on('close', () => { clearInterval(ping); clients.delete(client); unregister(); });
}
