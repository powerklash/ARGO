// Riconoscimento di volti e mezzi sulle istantanee degli eventi. Tutto in locale.
//
//  - YOLOX-S (OpenCV Zoo): trova persone, veicoli e animali nell'immagine;
//  - tipo e colore del mezzo: dalla classe rilevata e dai pixel della carrozzeria;
//  - YuNet + SFace (OpenCV Zoo): trova il volto, lo allinea e ne calcola l'impronta (128 numeri);
//    l'impronta si confronta con quelle già nel database e l'evento prende il nome della persona,
//    oppure nasce una nuova persona ancora senza nome da identificare nell'interfaccia.
//
// Runtime: onnxruntime-web (WebAssembly, nessuno script di installazione). I modelli stanno in
// data/models (si scaricano con tools/get-models.mjs). Le immagini si leggono con ffmpeg.
import { spawn } from 'node:child_process';
import { cleanEnv } from './child-env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as db from './db.js';
import { vehicleVisible, animalVisible, faceVisible, dropPeopleAsAnimals, isWholeVehicle } from './strictness.js';
import { remoteSession } from './onnx-client.js';
import { clusterSubjectsAsync, subjectScore, learnedGroupThreshold, GROUP_FACES_PER_SUBJECT, matchPerson, autoAccepts, objectAutoAccepts, learnsSample, MIN_AUTO_SAMPLES, dot, personCore, coreSim, CENTROID_MARGIN, CENTROID_ISOLATED, profileOutliers } from './face-match.js';
import { faceQuality } from './face-quality.js';
import { bus, removeFiles } from './events.js';
import { getSettings } from './settings.js';
import { DATA } from './paths.js';

export const MODELS_DIR = path.join(DATA, 'models');
const FILES = {
  yolox: 'object_detection_yolox_2022nov.onnx',
  yunet: 'face_detection_yunet_2023mar.onnx',
  sface: 'face_recognition_sface_2021dec.onnx',
  mobilenet: 'image_classification_mobilenetv2_2022apr.onnx', // facoltativo: impronta dei singoli animali
};
const REQUIRED = ['yolox', 'yunet', 'sface'];
const modelPath = (k) => path.join(MODELS_DIR, FILES[k]);

// ---------- stato ----------
let ort = null;
const sessions = {};
let loadError = null;

async function runtime() {
  if (ort) return ort;
  try {
    ort = await import('onnxruntime-web');
    // Pochi thread: ogni thread in più moltiplica la memoria del modello (fino a GB) e occupa tutte le CPU del CT.
    ort.env.wasm.numThreads = Number(process.env.ARGO_ORT_THREADS) || Math.max(1, Math.min(2, (await import('node:os')).cpus().length - 1));
    ort.env.logLevel = 'error';
  } catch (err) {
    loadError = `onnxruntime-web non installato (${err.code || err.message})`;
    throw new Error(loadError);
  }
  return ort;
}

async function session(key) {
  if (sessions[key]) return sessions[key];
  const lib = await runtime();
  if (!fs.existsSync(modelPath(key))) throw new Error(`modello mancante: ${FILES[key]}`);
  const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false, logSeverityLevel: 4 };
  // Nel server il modello gira in un thread a parte, per non bloccare le richieste; il processo dei riquadri è già a parte.
  sessions[key] = process.env.ARGO_ORT_INLINE === '1'
    ? await lib.InferenceSession.create(fs.readFileSync(modelPath(key)), options)
    : await remoteSession(modelPath(key), { threads: lib.env.wasm.numThreads, options });
  return sessions[key];
}
export async function status() {
  const models = Object.fromEntries(Object.keys(FILES).map((k) => [k, fs.existsSync(modelPath(k))]));
  let runtimeOk = !!ort;
  if (!ort) { try { await runtime(); runtimeOk = true; } catch { runtimeOk = false; } }
  return {
    ready: runtimeOk && REQUIRED.every((k) => models[k]),
    pets: runtimeOk && models.mobilenet && models.yolox, // riconoscimento dei singoli animali disponibile
    runtime: runtimeOk, models, error: runtimeOk ? null : loadError,
  };
}

// ---------- immagini (ffmpeg → pixel RGB) ----------
function ffmpegRaw(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-v', 'error', ...args, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-frames:v', '1', '-'], { env: cleanEnv(), windowsHide: true });
    const chunks = [];
    let err = '';
    p.stdout.on('data', (c) => chunks.push(c));
    p.stderr.on('data', (c) => (err += c));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg: ${err.slice(0, 200)}`))));
  });
}

function jpegSize(buf) {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error('JPEG non valido');
}

/** Regione (x, y, w, h in pixel dell'originale) → RGB inserita in un quadrato `size` (bordi grigi). */
async function letterbox(file, region, size) {
  const r = region;
  const crop = r ? `crop=${Math.round(r.w)}:${Math.round(r.h)}:${Math.round(r.x)}:${Math.round(r.y)},` : '';
  const rgb = await ffmpegRaw(['-i', file, '-vf', `${crop}scale=${size}:${size}:force_original_aspect_ratio=decrease,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=0x727272`]);
  const rw = r ? r.w : null;
  return { rgb, size, region: r, rw };
}

// Fattore di scala e scostamento del letterbox, per riportare i riquadri nell'immagine originale.
function lbGeometry(srcW, srcH, size) {
  const scale = Math.min(size / srcW, size / srcH);
  return { scale, padX: (size - srcW * scale) / 2, padY: (size - srcH * scale) / 2 };
}

// ---------- utilità di rilevamento ----------
function iou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter + 1e-9);
}
function nms(items, thr) {
  const out = [];
  for (const it of [...items].sort((a, b) => b.score - a.score)) {
    if (out.every((o) => o.cls !== it.cls || iou(o, it) < thr)) out.push(it);
  }
  return out;
}

// ---------- YOLOX: persone, veicoli, animali ----------
const COCO = { 0: 'person', 1: 'bicycle', 2: 'car', 3: 'motorcycle', 5: 'bus', 7: 'truck', 15: 'cat', 16: 'dog' };
const VEHICLE_CLASSES = new Set(['bicycle', 'car', 'motorcycle', 'bus', 'truck']);
const ANIMAL_COCO = new Set(['cat', 'dog']);

async function detectObjects(file, size, minScore = 0.35) {
  const { rgb } = await letterbox(file, null, 640);
  return inferObjects(rgb, size, minScore);
}

/** YOLOX su un'immagine già ridotta a 640×640 (letterbox) proveniente da un'immagine `size` (w, h). */
async function inferObjects(rgb, size, minScore = 0.35) {
  const s = await session('yolox');
  const N = 640;
  const plane = N * N;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) { // RGB -> BGR, piano per piano, 0..255
    input[i] = rgb[i * 3 + 2];
    input[plane + i] = rgb[i * 3 + 1];
    input[2 * plane + i] = rgb[i * 3];
  }
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, N, N]) });
  const d = out[s.outputNames[0]].data; // [8400, 85]: cx, cy, w, h, obj, 80 classi (già con sigmoide)
  const { scale, padX, padY } = lbGeometry(size.w, size.h, N);
  const found = [];
  let o = 0;
  for (const stride of [8, 16, 32]) {
    const n = N / stride;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++, o += 85) {
        const obj = d[o + 4];
        if (obj < 0.2) continue;
        // Come in YOLOX: a ogni punto vince una sola classe (la più sicura fra tutte le 80). Prima ogni classe veniva
        // valutata per conto suo, e una persona accovacciata o di spalle diventava anche «gatto» o «cane».
        let best = 0;
        for (let c = 1; c < 80; c++) if (d[o + 5 + c] > d[o + 5 + best]) best = c;
        for (const [id, name] of Object.entries(COCO)) {
          if (ANIMAL_COCO.has(name) && Number(id) !== best) continue;
          const score = obj * d[o + 5 + Number(id)];
          if (score < minScore) continue;
          const cx = (d[o] + x) * stride, cy = (d[o + 1] + y) * stride;
          const w = Math.exp(d[o + 2]) * stride, h = Math.exp(d[o + 3]) * stride;
          found.push({ cls: name, score, x: (cx - w / 2 - padX) / scale, y: (cy - h / 2 - padY) / scale, w: w / scale, h: h / scale });
        }
      }
    }
  }
  return dropPeopleAsAnimals(nms(found, 0.45).map((b) => ({
    ...b,
    x: Math.max(0, b.x), y: Math.max(0, b.y),
    w: Math.min(size.w - Math.max(0, b.x), b.w), h: Math.min(size.h - Math.max(0, b.y), b.h),
  })));
}

// ---------- colore del mezzo ----------
function classifyPixel(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const v = max / 255, sat = max === 0 ? 0 : (max - min) / max;
  if (v < 0.2) return 'black';
  if (sat < 0.2) return v > 0.75 ? 'white' : v > 0.5 ? 'silver' : v > 0.3 ? 'grey' : 'black';
  let h;
  const dlt = max - min;
  if (max === r) h = ((g - b) / dlt) % 6;
  else if (max === g) h = (b - r) / dlt + 2;
  else h = (r - g) / dlt + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 345) return 'red';
  if (h < 40) return v < 0.55 ? 'brown' : 'orange';
  if (h < 70) return v < 0.45 ? 'brown' : 'yellow';
  if (h < 170) return 'green';
  if (h < 260) return 'blue';
  return h < 300 ? 'blue' : 'red';
}

async function vehicleColor(file, box) {
  // Zona della carrozzeria: centro del riquadro, senza tetto e vetri in alto né asfalto in basso.
  const region = { x: box.x + box.w * 0.15, y: box.y + box.h * 0.35, w: box.w * 0.7, h: box.h * 0.5 };
  if (region.w < 8 || region.h < 8) return null;
  const W = 48, H = 32;
  const rgb = await ffmpegRaw(['-i', file, '-vf', `crop=${Math.round(region.w)}:${Math.round(region.h)}:${Math.round(region.x)}:${Math.round(region.y)},scale=${W}:${H}`]);
  const votes = {};
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const c = classifyPixel(rgb[i], rgb[i + 1], rgb[i + 2]);
    votes[c] = (votes[c] || 0) + 1;
  }
  return Object.entries(votes).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

// ---------- volti: YuNet + SFace ----------
const TEMPLATE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

async function detectFaces(file, region, size) {
  const s = await session('yunet');
  const N = 640;
  const srcW = region ? region.w : size.w, srcH = region ? region.h : size.h;
  const { rgb } = await letterbox(file, region, N);
  const plane = N * N;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = rgb[i * 3 + 2];
    input[plane + i] = rgb[i * 3 + 1];
    input[2 * plane + i] = rgb[i * 3];
  }
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, N, N]) });
  const get = (prefix, stride) => out[s.outputNames.find((n) => n === `${prefix}_${stride}`)].data;
  const { scale, padX, padY } = lbGeometry(srcW, srcH, N);
  const faces = [];
  for (const stride of [8, 16, 32]) {
    const cls = get('cls', stride), obj = get('obj', stride), bbox = get('bbox', stride), kps = get('kps', stride);
    const cols = N / stride;
    for (let idx = 0; idx < cls.length; idx++) {
      const score = Math.sqrt(Math.min(Math.max(cls[idx], 0), 1) * Math.min(Math.max(obj[idx], 0), 1));
      if (score < 0.6) continue;
      const r = Math.floor(idx / cols), c = idx % cols;
      const cx = (c + bbox[idx * 4]) * stride, cy = (r + bbox[idx * 4 + 1]) * stride;
      const w = Math.exp(bbox[idx * 4 + 2]) * stride, h = Math.exp(bbox[idx * 4 + 3]) * stride;
      const pts = [];
      for (let n = 0; n < 5; n++) {
        pts.push([((kps[idx * 10 + 2 * n] + c) * stride - padX) / scale, ((kps[idx * 10 + 2 * n + 1] + r) * stride - padY) / scale]);
      }
      faces.push({ cls: 'face', score, x: (cx - w / 2 - padX) / scale, y: (cy - h / 2 - padY) / scale, w: w / scale, h: h / scale, pts });
    }
  }
  return nms(faces, 0.3);
}

/** Trasformazione di similarità (scala + rotazione + traslazione) dai 5 punti del volto al modello 112×112. */
function similarity(src, dst) {
  const n = src.length;
  const mx = src.reduce((s, p) => s + p[0], 0) / n, my = src.reduce((s, p) => s + p[1], 0) / n;
  const nx = dst.reduce((s, p) => s + p[0], 0) / n, ny = dst.reduce((s, p) => s + p[1], 0) / n;
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i][0] - mx, sy = src[i][1] - my, dx = dst[i][0] - nx, dy = dst[i][1] - ny;
    num1 += sx * dx + sy * dy;
    num2 += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  const a = num1 / den, b = num2 / den;
  return { a, b, tx: nx - (a * mx - b * my), ty: ny - (b * mx + a * my) };
}

/** Volto allineato 112×112 (RGB) dai pixel `img` (w×h), con campionamento bilineare. */
function alignFace(img, w, h, pts) {
  const { a, b, tx, ty } = similarity(pts, TEMPLATE);
  const det = a * a + b * b;
  const out = new Float32Array(3 * 112 * 112);
  const plane = 112 * 112;
  for (let v = 0; v < 112; v++) {
    for (let u = 0; u < 112; u++) {
      const x = (a * (u - tx) + b * (v - ty)) / det;
      const y = (-b * (u - tx) + a * (v - ty)) / det;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      for (let ch = 0; ch < 3; ch++) {
        const px = (xx, yy) => (xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : img[(yy * w + xx) * 3 + ch]);
        out[ch * plane + v * 112 + u] = (px(x0, y0) * (1 - fx) + px(x0 + 1, y0) * fx) * (1 - fy) + (px(x0, y0 + 1) * (1 - fx) + px(x0 + 1, y0 + 1) * fx) * fy;
      }
    }
  }
  return out;
}

async function embed(aligned) {
  const s = await session('sface');
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', aligned, [1, 3, 112, 112]) });
  const v = Float32Array.from(out[s.outputNames[0]].data);
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

const cosine = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

let faceCache = null;
export const invalidateFaces = () => { faceCache = null; };
const knownFaces = () => (faceCache ??= db.allFaces(MIN_AUTO_SAMPLES));

/**
 * Soggetti ancora senza nome più simili a quello registrato `personId` (stessa specie), dal più al meno simile.
 * Punteggio: vedi sotto (stesso criterio dei due campioni migliori usato per riconoscere).
 */
export function similarUnnamed(personId, limit = 200) {
  const target = db.personSpecies(personId);
  const people = db.listPersons().filter((p) => (p.species ?? null) === target);
  const unnamed = new Set(people.filter((p) => !p.name).map((p) => p.id));
  const named = new Set(people.filter((p) => p.name).map((p) => p.id));
  const byNamed = new Map(), theirs = new Map();
  for (const f of knownFaces()) {
    if ((f.species ?? null) !== target) continue;
    if (named.has(f.personId)) (byNamed.get(f.personId) ?? byNamed.set(f.personId, []).get(f.personId)).push(f);
    else if (unnamed.has(f.personId)) (theirs.get(f.personId) ?? theirs.set(f.personId, []).get(f.personId)).push(f);
  }
  if (!byNamed.has(personId)) return [];
  // Come nel riconoscimento: un volto vale la media delle sue due somiglianze migliori con i campioni di un registrato
  // (un solo campione simile non basta); il soggetto da identificare vale quanto il suo volto migliore.
  const faceScore = (u, samples) => {
    const sims = samples.filter((m) => m.embedding.length === u.embedding.length).map((m) => similarity2(u.embedding, m.embedding, target)).sort((x, y) => y - x);
    if (!sims.length) return -1;
    const top = sims.slice(0, 2);
    return top.reduce((x, y) => x + y, 0) / top.length;
  };
  // Volti sfocati o di profilo somigliano un po' a tutti: si toglie al punteggio la "somiglianza media con tutti i
  // registrati" del volto (correzione dell'effetto hub, come CSLS), così in cima vanno quelli che somigliano proprio a questo.
  const allNamed = [...byNamed.values()].flat();
  const hub = (u) => {
    const sims = allNamed.filter((m) => m.embedding.length === u.embedding.length).map((m) => similarity2(u.embedding, m.embedding, target)).sort((x, y) => y - x).slice(0, 5);
    return sims.length ? sims.reduce((x, y) => x + y, 0) / sims.length : 0;
  };
  const rc = getSettings().recognition || {};
  const thr = ({ people: rc.faceThreshold || 0.363, pets: rc.petThreshold || 0.82, vehicles: rc.vehicleThreshold || 0.85 })[db.subjectGroupOfSpecies(target)] || 0.363;
  const out = [];
  for (const [id, fs] of theirs) {
    // Compare solo sotto il registrato a cui somiglia di più: non può somigliare a due persone insieme.
    let best = { pid: null, sim: -1, score: -Infinity };
    for (const [pid, samples] of byNamed) {
      for (const u of fs) {
        const sim = faceScore(u, samples);
        if (sim > best.sim) best = { pid, sim, score: 2 * sim - hub(u) };
      }
    }
    if (best.pid === personId && best.sim >= thr * 0.75) out.push({ id, sim: +best.sim.toFixed(3), score: +best.score.toFixed(3) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

const GROUP_MAX_SUBJECTS = 500; // più soggetti di questi renderebbero il calcolo lento: si prendono i più recenti
const groupThreshold = (kind) => {
  const rc = getSettings().recognition || {};
  return ({ people: rc.faceThreshold || 0.363, pets: rc.petThreshold || 0.82, vehicles: rc.vehicleThreshold || 0.85 })[kind];
};
const spread = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]));
const pause = () => new Promise((r) => setImmediate(r));

/** Immagini (poche, distribuite) di ogni soggetto senza nome di una scheda: personId -> { species, vecs }. */
function unnamedProfiles(kind) {
  const people = db.listPersons().filter((p) => !p.name && db.subjectGroupOfSpecies(p.species) === kind);
  const bySubject = new Map(people.map((p) => [p.id, { p, species: p.species ?? null, vecs: [] }]));
  for (const f of knownFaces()) bySubject.get(f.personId)?.vecs.push(f.embedding);
  return [...bySubject.values()].filter((x) => x.vecs.length).map((x) => ({ ...x, vecs: spread(x.vecs, GROUP_FACES_PER_SUBJECT) }));
}

/**
 * «Raggruppa simili»: riunisce in gruppi i soggetti ancora senza nome che sembrano lo stesso (legame medio sopra la soglia
 * appresa, vedi lib/face-match.js), senza mai mettere insieme quelli che l'utente ha già detto essere diversi. Se un gruppo
 * somiglia a uno con nome, lo propone come destinazione (`into`). Non cambia nulla nei dati: sono solo proposte.
 */
export async function groupSimilar(kind, onProgress = () => {}) {
  const base = groupThreshold(kind);
  const threshold = learnedGroupThreshold(base, db.groupFeedback(kind));
  let all = unnamedProfiles(kind).sort((a, b) => b.p.id - a.p.id);
  const truncated = all.length > GROUP_MAX_SUBJECTS;
  all = all.slice(0, GROUP_MAX_SUBJECTS);
  const apart = db.apartPairs();
  const cache = new Map();
  const score = (i, j) => {
    const k = i * all.length + j;
    if (!cache.has(k)) cache.set(k, subjectScore(all[i].vecs, all[j].vecs, (a, b) => similarity2(a, b, all[i].species)));
    return cache.get(k);
  };
  // Il confronto di tutte le coppie è la parte lenta: si cede il passo al server fra una riga e l'altra.
  const rows = all.length;
  for (let i = 0; i < rows; i++) {
    for (let j = i + 1; j < rows; j++) if (all[i].species === all[j].species) score(i, j);
    if (i % 8 === 7) { onProgress({ phase: 'compare', done: i + 1, total: rows }); await pause(); }
  }
  const blocked = (i, j) => all[i].species !== all[j].species || apart.has(`${Math.min(all[i].p.id, all[j].p.id)}:${Math.max(all[i].p.id, all[j].p.id)}`);
  const groups = await clusterSubjectsAsync(rows, (i, j) => (all[i].species === all[j].species ? score(i, j) : -1), threshold, blocked,
    async (st) => { onProgress({ phase: 'cluster', done: st.total - st.left, total: st.total }); await pause(); });
  // Soggetti con nome: se un gruppo somiglia a uno di loro lo si propone come destinazione.
  const named = new Map(db.listPersons().filter((p) => p.name && db.subjectGroupOfSpecies(p.species) === kind).map((p) => [p.id, p]));
  const namedFaces = knownFaces().filter((f) => f.named && named.has(f.personId));
  return {
    threshold, base, truncated,
    learned: db.groupFeedback(kind).reduce((n, f) => ({ same: n.same + (f.same ? 1 : 0), apart: n.apart + (f.same ? 0 : 1) }), { same: 0, apart: 0 }),
    groups: groups.map((g) => {
      const subjects = g.members.map((i) => all[i]);
      let into = null;
      for (const s of subjects) { // ogni immagine salvata del soggetto si confronta con i soggetti già con nome
        const pool = namedFaces.filter((f) => (f.species ?? null) === s.species);
        for (const v of s.vecs) {
          const m = matchPerson(v, pool, 0, (a, b) => similarity2(a, b, s.species));
          const cand = m.personId != null && named.get(m.personId);
          if (cand && m.sim >= base * 0.75 && (!into || m.sim > into.sim)) into = { id: cand.id, name: cand.name, crop: cand.crop, sim: +m.sim.toFixed(3) };
        }
      }
      return {
        score: g.score, into,
        members: subjects.map((s) => ({ id: s.p.id, crop: s.p.crop, faces: s.p.faces, events: s.p.events })),
      };
    }),
  };
}

// Il raggruppamento gira in background (una sola volta per scheda): la pagina chiede l'avanzamento e riceve i gruppi a lavoro finito.
const groupJobs = new Map();
export function groupJobStatus(kind) {
  const j = groupJobs.get(kind);
  if (!j) return { running: false, idle: true };
  return { running: j.running, phase: j.phase, done: j.done, total: j.total, error: j.error ?? null, result: j.running ? null : j.result ?? null };
}
export function startGroupJob(kind) {
  if (groupJobs.get(kind)?.running) return groupJobStatus(kind);
  const j = { running: true, phase: 'compare', done: 0, total: 0, result: null, error: null };
  groupJobs.set(kind, j);
  groupSimilar(kind, (p) => Object.assign(j, p))
    .then((r) => { j.result = r; }, (err) => { j.error = String(err?.message || err); console.error('[raggruppa simili]', err); })
    .finally(() => { j.running = false; });
  return groupJobStatus(kind);
}

/** Somiglianza fra due soggetti già salvati (per registrare le risposte dell'utente). */
function pairScore(aId, bId) {
  const vecs = (id) => knownFaces().filter((f) => f.personId === id).map((f) => f.embedding);
  const sp = db.personSpecies(aId);
  return subjectScore(spread(vecs(aId), GROUP_FACES_PER_SUBJECT), spread(vecs(bId), GROUP_FACES_PER_SUBJECT), (a, b) => similarity2(a, b, sp));
}

/** L'utente conferma un gruppo: ricorda con quale somiglianza i soggetti si sono rivelati lo stesso (il primo è il riferimento). */
export function confirmGroup(kind, ids) {
  const [head, ...rest] = ids;
  for (const id of rest) { const s = pairScore(head, id); if (s > -1) db.addGroupFeedback(kind, +s.toFixed(4), true); }
}

/**
 * L'utente dice che `id` (o l'intero gruppo, con `all`) non è lo stesso degli altri del gruppo `ids`: le coppie non si
 * riproporranno insieme e la somiglianza vista fa salire la soglia.
 */
export function rejectGroup(kind, ids, id, all = false) {
  const pairs = [];
  if (all) { const small = ids.slice(0, 30); /* oltre 30 membri le coppie sarebbero troppe: bastano le prime */ for (let i = 0; i < small.length; i++) for (let j = i + 1; j < small.length; j++) pairs.push([small[i], small[j]]); }
  else for (const o of ids) if (o !== id) pairs.push([id, o]);
  const seen = new Set();
  for (const [a, b] of pairs) {
    db.setApart(a, b);
    if (seen.size < 12 && !seen.has(a) && !seen.has(b)) { // poche risposte per volta, perché un solo «no» non pesi come dieci
      const s = pairScore(a, b);
      if (s > -1) db.addGroupFeedback(kind, +s.toFixed(4), false);
      seen.add(a); seen.add(b);
    }
  }
}

// Veicolo: impronta = 1000 uscite di MobileNetV2 (forma) + 11 valori del colore (frazione di pixel per colore).
const COLOR_LIST = ['white', 'black', 'grey', 'silver', 'red', 'orange', 'yellow', 'green', 'blue', 'brown', 'other'];
const VEH_SHAPE = 1000;
const isVehicleSpecies = (s) => VEHICLE_CLASSES.has(s);

/** Somiglianza: coseno per volti e animali; per i veicoli 70% forma + 30% colore. */
function similarity2(a, b, species) {
  if (!isVehicleSpecies(species)) return cosine(a, b);
  let sh = 0, ca = 0, cb = 0, cc = 0;
  for (let i = 0; i < VEH_SHAPE; i++) sh += a[i] * b[i];
  for (let i = VEH_SHAPE; i < a.length; i++) { ca += a[i] * a[i]; cb += b[i] * b[i]; cc += a[i] * b[i]; }
  const col = ca && cb ? cc / Math.sqrt(ca * cb) : 0;
  return 0.7 * sh + 0.3 * col;
}

/** Volti: punteggio per persona e margine sul secondo (lib/face-match.js). Animali e veicoli: campione più simile, come prima. */
function bestMatch(vec, species = null, threshold = 0) {
  const same = knownFaces().filter((f) => (f.species ?? null) === species);
  if (species == null) return matchPerson(vec, same, threshold);
  // Per persona vale il campione più simile (come prima); `auto` e `rivalSim` servono solo all'auto riconoscimento.
  const per = new Map();
  for (const f of same) {
    if (f.embedding.length !== vec.length) continue;
    const sim = similarity2(vec, f.embedding, species);
    const cur = per.get(f.personId);
    if (!cur || sim > cur.sim) per.set(f.personId, { sim, personId: f.personId, auto: f.auto, named: f.named });
  }
  const ranked = [...per.values()].sort((a, b) => b.sim - a.sim);
  const best = ranked[0] ?? { sim: -1, personId: null, auto: false };
  const rival = ranked.slice(1).find((x) => x.named);
  return { sim: best.sim, personId: best.personId, ambiguous: false, auto: !!best.auto, rivalSim: rival?.sim ?? -1 };
}

/** Nuovo soggetto non riconosciuto: se somiglia a uno già presente (ma sotto la soglia) lo si segnala come suggerimento. */
const SUGGEST_MARGIN = 0.14;
function suggestSimilar(newId, match, threshold) {
  if (!getSettings().recognition.suggest) return;
  if (match.personId != null && match.sim >= threshold - SUGGEST_MARGIN && (match.sim < threshold || match.ambiguous)) db.setSuggestion(newId, match.personId, +match.sim.toFixed(3));
}

async function saveCrop(file, box, ts, tag) {
  // Miniatura con un po' di contesto attorno e una linea rossa che cerchia il soggetto (nella stessa immagine ce ne
  // possono essere più d'uno: così si vede quale è quello riconosciuto). Il ritaglio resta sempre dentro l'immagine.
  let size;
  try { size = jpegSize(fs.readFileSync(file)); } catch { return null; }
  const m = 0.8;
  const x0 = Math.max(0, Math.floor(box.x - box.w * m)), y0 = Math.max(0, Math.floor(box.y - box.h * m));
  const x1 = Math.min(size.w, Math.ceil(box.x + box.w * (1 + m))), y1 = Math.min(size.h, Math.ceil(box.y + box.h * (1 + m)));
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 8 || ch < 8) return null;
  const bx = Math.max(0, Math.round(box.x - x0)), by = Math.max(0, Math.round(box.y - y0));
  const bw = Math.max(2, Math.min(cw - bx, Math.round(box.w))), bh = Math.max(2, Math.min(ch - by, Math.round(box.h)));
  const t = Math.max(2, Math.round(Math.max(cw, ch) / 90));
  const rel = `faces/${ts}_${tag}.jpg`;
  fs.mkdirSync(path.join(db.EVENTS_DIR, 'faces'), { recursive: true });
  await new Promise((resolve) => {
    const vf = `crop=${cw}:${ch}:${x0}:${y0},drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=0xff3030:t=${t},scale=320:-2`;
    const p = spawn('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', vf, '-frames:v', '1', '-q:v', '4', path.join(db.EVENTS_DIR, rel)], { env: cleanEnv(), windowsHide: true });
    p.on('close', resolve);
    p.on('error', resolve);
  });
  return fs.existsSync(path.join(db.EVENTS_DIR, rel)) ? rel : null;
}
/** Cerca il volto di una persona (riquadro `person`) e restituisce { personId, sim } oppure null. */
async function recogniseFace(file, size, person, event, threshold, seen = null) {
  // Prima testa e spalle (il volto è più grande e a risoluzione piena), poi la persona intera
  // (ritratti ravvicinati), infine l'intera immagine.
  const pad = 0.1;
  const fit = (x, y, w, h) => {
    const r = { x: Math.max(0, x), y: Math.max(0, y) };
    r.w = Math.min(w, size.w - r.x);
    r.h = Math.min(h, size.h - r.y);
    return r;
  };
  const regions = [
    fit(person.x - person.w * pad, person.y - person.h * 0.05, person.w * (1 + 2 * pad), person.h * 0.55),
    fit(person.x - person.w * pad, person.y - person.h * pad, person.w * (1 + 2 * pad), person.h * (1 + 2 * pad)),
    fit(0, 0, size.w, size.h),
  ].filter((r) => r.w >= 40 && r.h >= 40);
  let region = null;
  let face = null;
  for (const r of regions) {
    const found = (await detectFaces(file, r, size)).filter((f) => faceVisible(f, getSettings().recognition.faceStrict)).sort((a, b) => b.score * b.w - a.score * a.w)[0];
    if (found) { region = r; face = found; break; }
  }
  if (!face) return null;
  // Pixel della regione a risoluzione piena (limitata a 1024 px per lato) per l'allineamento.
  const maxSide = Math.max(region.w, region.h);
  const k = Math.min(1, 1024 / maxSide);
  const W = Math.round(region.w * k), H = Math.round(region.h * k);
  const rgb = await ffmpegRaw(['-i', file, '-vf', `crop=${Math.round(region.w)}:${Math.round(region.h)}:${Math.round(region.x)}:${Math.round(region.y)},scale=${W}:${H}`]);
  const pts = face.pts.map(([x, y]) => [x * k, y * k]);
  const aligned = alignFace(rgb, W, H, pts);
  // Solo volti frontali, nitidi e sicuri: un volto di profilo, sfocato o dubbio non identifica nessuno (né lo assegna a una
  // persona, né ne crea una, né diventa un campione). L'evento resta nella ricerca generale come persona.
  const quality = faceQuality(pts, aligned, face.score);
  if (!quality.ok) { console.log(`[volti] evento ${event.id}: volto non usato per riconoscere (${quality.reason}, profilo ${quality.yaw}, nitidezza ${quality.sharp}, sicurezza ${face.score.toFixed(2)})`); return null; }
  const vec = await embed(aligned);
  const match = bestMatch(vec, null, threshold);
  // Ambiguo (due persone quasi ugualmente somiglianti): non si assegna a caso, nasce un soggetto con il suggerimento.
  let personId = match.sim >= threshold && !match.ambiguous ? match.personId : null;
  // Auto riconoscimento: una persona con l'opzione attiva (e abbastanza immagini) riceve da sola anche i volti poco
  // sotto la soglia, senza il «Somiglia a X». Sono assegnazioni meno certe: l'evento si lega alla persona ma
  // l'impronta non diventa un campione (altrimenti la persona si «allargherebbe» da sola a ogni passaggio).
  const autoLow = personId == null && autoAccepts(match, threshold);
  if (autoLow) personId = match.personId;
  if (personId != null && seen?.has(personId)) return { personId, sim: match.sim, dup: true }; // già riconosciuta in questo evento
  if (personId == null) {
    personId = db.createPerson(null); suggestSimilar(personId, match, threshold); // persona nuova, ancora senza nome
  } else if (autoLow || !learnsSample(match.sim, threshold, match.named)) {
    console.log(`[volti] evento ${event.id}: volto riconosciuto ma non salvato come campione (${autoLow ? 'auto riconoscimento sotto soglia' : 'somiglianza appena sopra la soglia'})`);
    db.linkSubject(event.id, personId);
    seen?.add(personId);
    return { personId, sim: match.sim, weak: true };
  }
  const abs = { x: region.x + face.x, y: region.y + face.y, w: face.w, h: face.h };
  const crop = await saveCrop(file, abs, event.ts, `${event.id}f${personId}`);
  db.insertFace({ personId, eventId: event.id, embedding: vec, crop, ts: event.ts });
  db.linkSubject(event.id, personId);
  seen?.add(personId);
  invalidateFaces();
  return { personId, sim: match.sim };
}

// ---------- animali ----------
// Come per i volti: dell'animale ritagliato si calcola un'impronta (qui da MobileNetV2: le 1000 uscite, centrate e
// normalizzate) e si confronta con quelle già note della stessa specie; se nessuna somiglia abbastanza nasce un nuovo
// animale, ancora senza nome, a cui dare il nome dalla scheda Persone. Distingue bene animali diversi per aspetto
// (colore, taglia, pelo); due animali quasi identici possono essere confusi: la soglia è regolabile nelle impostazioni.
const ANIMAL_CLASSES = new Set(['cat', 'dog', 'bird', 'horse', 'sheep', 'cow']);
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** Tutti gli animali ben visibili, dal più in evidenza. */
function animalsIn(objects, size) {
  const level = getSettings().recognition.petStrict;
  return objects
    .filter((o) => ANIMAL_CLASSES.has(o.cls) && o.w * o.h > 40 * 40 && animalVisible(o, size, level))
    .sort((a, b) => b.w * b.h * b.score - a.w * a.h * a.score);
}
const mainAnimal = (objects, size) => animalsIn(objects, size)[0];

async function petEmbed(file, size, box) {
  const m = 0.1;
  const x = Math.max(0, Math.round(box.x - box.w * m)), y = Math.max(0, Math.round(box.y - box.h * m));
  const w = Math.max(16, Math.min(size.w - x, Math.round(box.w * (1 + 2 * m))));
  const h = Math.max(16, Math.min(size.h - y, Math.round(box.h * (1 + 2 * m))));
  // Ritaglio → lato corto a 256 → quadrato centrale 224 (come l'addestramento del modello).
  const rgb = await ffmpegRaw(['-i', file, '-vf', `crop=${w}:${h}:${x}:${y},scale=256:256:force_original_aspect_ratio=increase,crop=224:224`]);
  const plane = 224 * 224;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) input[c * plane + i] = (rgb[i * 3 + c] / 255 - MEAN[c]) / STD[c];
  const s = await session('mobilenet');
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, 224, 224]) });
  const v = Float32Array.from(out[s.outputNames[0]].data);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  for (let i = 0; i < v.length; i++) v[i] -= mean;
  const norm = Math.hypot(...v) || 1;
  return v.map((e) => e / norm);
}

/** Riconosce (o crea) l'animale del riquadro `animal`; restituisce { petId, species, sim } oppure null. */
async function recognisePet(file, size, animal, event, threshold, seen = null) {
  const vec = await petEmbed(file, size, animal);
  const species = animal.cls;
  const match = bestMatch(vec, species, threshold);
  let petId = match.sim >= threshold ? match.personId : null;
  const autoLow = petId == null && objectAutoAccepts(match, threshold); // auto riconoscimento: poco sotto soglia, senza nuova immagine
  if (autoLow) petId = match.personId;
  if (petId != null && seen?.has(petId)) return { petId, species, sim: match.sim, dup: true }; // già riconosciuto in questo evento
  if (petId == null) { petId = db.createPerson(null, species); suggestSimilar(petId, match, threshold); }
  else if (autoLow) {
    console.log(`[animali] evento ${event.id}: riconosciuto ma non salvato come campione (auto riconoscimento sotto soglia)`);
    db.linkSubject(event.id, petId); seen?.add(petId);
    return { petId, species, sim: match.sim, weak: true };
  }
  const crop = await saveCrop(file, animal, event.ts, `${event.id}p${petId}`);
  db.insertFace({ personId: petId, eventId: event.id, embedding: vec, crop, ts: event.ts });
  db.linkSubject(event.id, petId);
  seen?.add(petId);
  invalidateFaces();
  return { petId, species, sim: match.sim };
}

// ---------- singoli veicoli ----------
/** Frazione di pixel della carrozzeria per colore (vettore di 11 valori, in ordine di COLOR_LIST). */
async function colorVector(file, box) {
  const region = { x: box.x + box.w * 0.15, y: box.y + box.h * 0.35, w: box.w * 0.7, h: box.h * 0.5 };
  const v = new Float32Array(COLOR_LIST.length);
  if (region.w < 8 || region.h < 8) { v[COLOR_LIST.length - 1] = 1; return v; }
  const rgb = await ffmpegRaw(['-i', file, '-vf', `crop=${Math.round(region.w)}:${Math.round(region.h)}:${Math.round(region.x)}:${Math.round(region.y)},scale=48:32`]);
  let n = 0;
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const idx = COLOR_LIST.indexOf(classifyPixel(rgb[i], rgb[i + 1], rgb[i + 2]));
    v[idx < 0 ? COLOR_LIST.length - 1 : idx]++;
    n++;
  }
  for (let i = 0; i < v.length; i++) v[i] /= n || 1;
  return v;
}

/** Impronta di un veicolo: 1000 valori di forma (MobileNetV2) + vettore dei colori. */
async function vehicleVec(file, size, vehicle) {
  const shape = await petEmbed(file, size, vehicle); // lunghezza 1000
  const color = await colorVector(file, vehicle);
  const vec = new Float32Array(VEH_SHAPE + color.length);
  vec.set(shape, 0);
  vec.set(color, VEH_SHAPE);
  return vec;
}

/** Riconosce (o crea) il veicolo del riquadro `vehicle`; restituisce { vehicleId, sim } oppure null. */
async function recogniseVehicle(file, size, vehicle, event, threshold, seen = null) {
  const vec = await vehicleVec(file, size, vehicle);
  const species = vehicle.cls;
  const match = bestMatch(vec, species);
  let id = match.sim >= threshold ? match.personId : null;
  const autoLow = id == null && objectAutoAccepts(match, threshold); // auto riconoscimento: poco sotto soglia, senza nuova immagine
  if (autoLow) id = match.personId;
  if (id != null && seen?.has(id)) return { vehicleId: id, species, sim: match.sim, dup: true }; // già riconosciuto in questo evento
  if (id == null) { id = db.createPerson(null, species); suggestSimilar(id, match, threshold); }
  else if (autoLow) {
    console.log(`[veicoli] evento ${event.id}: riconosciuto ma non salvato come campione (auto riconoscimento sotto soglia)`);
    db.linkSubject(event.id, id); seen?.add(id);
    return { vehicleId: id, species, sim: match.sim, weak: true };
  }
  const crop = await saveCrop(file, vehicle, event.ts, `${event.id}v${id}`);
  db.insertFace({ personId: id, eventId: event.id, embedding: vec, crop, ts: event.ts });
  db.linkSubject(event.id, id);
  seen?.add(id);
  invalidateFaces();
  return { vehicleId: id, species, sim: match.sim };
}

// ---------- analisi di un evento ----------
/** Veicolo principale: prima i motorizzati (auto, camion, bus, moto) sicuri, poi il più grande; la bici solo se non c'è altro. */
function vehiclesIn(objects, size) {
  const level = getSettings().recognition.vehicleStrict;
  const motor = new Set(['car', 'truck', 'bus', 'motorcycle']);
  const rank = (o) => (motor.has(o.cls) ? 1 : 0);
  return objects
    .filter((o) => VEHICLE_CLASSES.has(o.cls) && o.w * o.h > 40 * 40 && vehicleVisible(o, size, level))
    .sort((a, b) => rank(b) - rank(a) || b.w * b.h * b.score - a.w * a.h * a.score);
}
const mainVehicle = (objects, size) => vehiclesIn(objects, size)[0];
const MAX_SUBJECTS = 4; // quante persone, animali o veicoli si riconoscono al massimo in un evento

/** Che cosa mostra un movimento: 'person', 'pet', 'vehicle' oppure null. */
function kindFromObjects(objects, size) {
  if (objects.some((o) => o.cls === 'person' && o.score >= 0.5 && o.h > 60)) return 'person';
  if (animalsIn(objects, size).some((o) => o.score >= 0.5)) return 'pet';
  return vehiclesIn(objects, size).some((o) => o.score >= 0.5) ? 'vehicle' : null;
}

/** Classifica un'immagine prima di decidere se registrare l'evento. */
export const classifyJpeg = async (buf) => kindFromObjects(await objectsInJpeg(buf), jpegSize(buf));

export async function analyze(event, { faces = true, ids = false, seen: sharedSeen = null } = {}) {
  const cfg = getSettings().recognition;
  if (!event.snapshot || (!cfg.faces && !cfg.vehicles && !cfg.pets && !cfg.vehicleIds)) return null;
  const file = path.join(db.EVENTS_DIR, event.snapshot);
  if (!fs.existsSync(file)) return null; // immagine spostata nell'archivio di rete (o persa): non c'è nulla da analizzare
  const size = jpegSize(fs.readFileSync(file));
  const objects = await detectObjects(file, size);
  const patch = { meta: { ...(event.meta || {}), analysedAt: Date.now(), objects: objects.map((o) => ({ cls: o.cls, score: +o.score.toFixed(2) })) } };

  if (cfg.vehicles) {
    const vehicle = mainVehicle(objects, size);
    if (vehicle) {
      patch.vehicleType = vehicle.cls;
      patch.vehicleColor = await vehicleColor(file, vehicle);
    }
  }
  // Un semplice "movimento" (telecamere senza rilevamento AI, es. Eufy) diventa persona o veicolo se l'immagine li mostra.
  if (event.kind === 'motion') {
    const found = kindFromObjects(objects, size);
    if (found && (found !== 'vehicle' || patch.vehicleType)) patch.kind = found;
  }
  // Un video può mostrare più persone, più animali o più veicoli: si riconoscono tutti (fino a MAX_SUBJECTS per
  // gruppo) e ognuno viene legato all'evento; `seen` evita di contare due volte lo stesso soggetto nello stesso evento.
  const seen = sharedSeen || new Set();
  let linked = false;
  if (cfg.faces && faces) {
    const people = objects.filter((o) => o.cls === 'person' && o.h > 60).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX_SUBJECTS);
    for (const person of people) {
      const r = await recogniseFace(file, size, person, event, cfg.faceThreshold, seen).catch((err) => { console.error(`[volti] ${err.message}`); return null; });
      if (r) linked = true;
    }
  }
  if (cfg.vehicleIds && (faces || ids) && !event.meta?.vehicle && fs.existsSync(modelPath('mobilenet'))) {
    for (const vehicle of vehiclesIn(objects, size).filter((o) => isWholeVehicle(o, size)).slice(0, MAX_SUBJECTS)) { // solo veicoli interi
      const r = await recogniseVehicle(file, size, vehicle, event, cfg.vehicleThreshold, seen).catch((err) => { console.error(`[veicoli] ${err.message}`); return null; });
      if (r) {
        linked = true;
        if (!patch.meta.vehicle) patch.meta.vehicle = { id: r.vehicleId, species: r.species, sim: +r.sim.toFixed(2) }; // il principale
      }
    }
  }
  if (cfg.pets && faces && fs.existsSync(modelPath('mobilenet'))) {
    for (const animal of animalsIn(objects, size).slice(0, MAX_SUBJECTS)) {
      const r = await recognisePet(file, size, animal, event, cfg.petThreshold, seen).catch((err) => { console.error(`[animali] ${err.message}`); return null; });
      if (r) {
        linked = true;
        if (!patch.meta.pet) patch.meta.pet = { id: r.petId, species: r.species, sim: +r.sim.toFixed(2) };
      }
    }
  }
  db.updateEvent(event.id, patch);
  if (linked) { // persona (o animale) e veicolo "principali" dell'evento, ricavati da tutti i soggetti riconosciuti
    db.syncMains(event.id);
    const fresh = db.getEvent(event.id);
    patch.personId = fresh.personId;
    patch.vehicleId = fresh.vehicleId;
  }
  bus.emit('event-update', { id: event.id, camId: event.camId, ...patch });
  return patch;
}

// ---------- riquadri che seguono la figura nel filmato ----------
// Per ogni filmato si cercano persone/veicoli/animali a pochi fotogrammi al secondo; i riquadri (coordinate relative
// 0..1) restano in un file a parte e l'interfaccia li disegna in sovraimpressione: nel video non c'è nulla di inciso.
function probeVideo(file) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file], { env: cleanEnv(), windowsHide: true });
    let out = '';
    p.stdout.on('data', (c) => (out += c));
    p.on('error', reject);
    p.on('close', () => {
      try {
        const j = JSON.parse(out);
        resolve({ w: j.streams[0].width, h: j.streams[0].height, duration: Number(j.format.duration) || 0 });
      } catch { reject(new Error('ffprobe: video non leggibile')); }
    });
  });
}

function videoFrames(file, fps) {
  return new Promise((resolve, reject) => {
    const vf = `fps=${fps},scale=640:640:force_original_aspect_ratio=decrease,pad=640:640:(ow-iw)/2:(oh-ih)/2:color=0x727272,format=rgb24`;
    const args = ['-v', 'error', '-i', file, '-an', '-vf', vf, '-f', 'rawvideo', '-'];
    const p = process.platform === 'win32' ? spawn('ffmpeg', args, { env: cleanEnv(), windowsHide: true }) : spawn('nice', ['-n', '10', 'ffmpeg', ...args], { env: cleanEnv() });
    const chunks = [];
    p.stdout.on('data', (c) => chunks.push(c));
    p.on('error', reject);
    p.on('close', () => {
      const all = Buffer.concat(chunks);
      const n = Math.floor(all.length / (640 * 640 * 3));
      resolve(Array.from({ length: n }, (_, i) => all.subarray(i * 640 * 640 * 3, (i + 1) * 640 * 640 * 3)));
    });
  });
}

const TRACK_LETTER = { person: 'p', bicycle: 'v', car: 'v', motorcycle: 'v', bus: 'v', truck: 'v', cat: 'a', dog: 'a', bird: 'a', horse: 'a', sheep: 'a', cow: 'a' };

export async function trackEvent(eventId) {
  if (!getSettings().recognition.boxes) return null;
  const e = db.getEvent(eventId);
  const rel = e && (e.preview || (!e.archived && e.clip));
  if (!rel || e.tracks) return null;
  const file = path.join(db.EVENTS_DIR, rel);
  if (!fs.existsSync(file)) return null;
  const info = await probeVideo(file);
  // Costo: ~2 s di CPU per fotogramma. Massimo 24 fotogrammi per filmato (≈ 1-3 al secondo); fra l'uno e l'altro il riquadro si interpola.
  const fps = Math.max(0.8, Math.min(3, 24 / Math.max(1, info.duration)));
  const want = e.kind === 'person' || e.kind === 'face' ? ['p'] : e.kind === 'vehicle' ? ['v'] : e.kind === 'pet' ? ['a'] : ['p', 'v', 'a'];
  const frames = await videoFrames(file, fps);
  const boxes = [];
  const r3 = (v) => Math.round(v * 1000) / 1000;
  for (let i = 0; i < frames.length; i++) {
    const found = (await inferObjects(frames[i], info, 0.3))
      .filter((o) => want.includes(TRACK_LETTER[o.cls]) && o.w * o.h > 24 * 24)
      .map((o) => [TRACK_LETTER[o.cls], r3(o.x / info.w), r3(o.y / info.h), r3(o.w / info.w), r3(o.h / info.h)]);
    boxes.push([r3(i / fps), found]);
  }
  const out = rel.replace(/(_p)?\.mp4$/, '_t.json');
  fs.writeFileSync(path.join(db.EVENTS_DIR, out), JSON.stringify({ v: 1, fps, boxes }));
  db.updateEvent(eventId, { tracks: out });
  bus.emit('event-update', { id: eventId, camId: e.camId, tracks: out });
  return out;
}

/** Oggetti (persone, veicoli, animali) in un'immagine JPEG: serve a chi deve escluderli (es. controllo allagamenti). */
export function objectsInJpeg(buf) {
  const run = queue.then(async () => { // in coda: il modello non può girare due volte insieme
    const tmp = path.join(DATA, `tmp-objects-${process.pid}-${Date.now()}.jpg`);
    fs.writeFileSync(tmp, buf);
    try {
      return await detectObjects(tmp, jpegSize(buf), 0.3);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  });
  queue = run.catch(() => {});
  return run;
}

// ---------- coda di lavoro ----------
let queue = Promise.resolve();
let pending = 0;
let batchTotal = 0; // eventi messi in coda dall'ultima volta che la coda era vuota (per la barra di avanzamento)
function enqueue(event, opts) {
  pending++;
  batchTotal++;
  queue = queue.then(() => analyze(event, opts)).catch((err) => console.error(`[riconoscimento] ${err.message}`)).finally(() => { pending--; if (!pending) batchTotal = 0; bus.emit('recognised', { id: event.id }); });
}
let pendingTracks = 0;
function enqueueTrack(id) {
  const ev = db.getEvent(id);
  if (!ev || (ev.meta?.objects && !ev.meta.objects.length)) return; // analizzato e senza nulla da seguire: niente riquadri (costano minuti di CPU)
  if (pendingTracks >= 12) return; // coda lunga (molti eventi di fila): i riquadri si recuperano più tardi, il riconoscimento ha la precedenza
  pendingTracks++;
  trackChain = trackChain.then(() => runTrackProcess(id)).catch(() => {}).finally(() => { pendingTracks--; });
}
let trackChain = Promise.resolve();
/** Un processo figlio per evento (a bassa priorità su Linux): il server resta reattivo mentre il modello lavora. */
function runTrackProcess(id) {
  return new Promise((resolve) => {
    const script = fileURLToPath(new URL('./track-cli.js', import.meta.url));
    // Il processo figlio apre il database con node:sqlite: senza questa opzione stampa l'avviso «ExperimentalWarning» a ogni evento.
    const node = ['--disable-warning=ExperimentalWarning', script, String(id)];
    const p = process.platform === 'win32' ? spawn(process.execPath, node, { windowsHide: true, env: { ...process.env, ARGO_ORT_THREADS: '1', ARGO_ORT_INLINE: '1' } }) : spawn('nice', ['-n', '15', process.execPath, ...node], { env: { ...process.env, ARGO_ORT_THREADS: '1', ARGO_ORT_INLINE: '1' } });
    const kill = setTimeout(() => p.kill(), 10 * 60_000);
    // Gli avvisi di Node («(node:123) ... Warning» e «(Use `node --trace-warnings ...`») non sono errori: non vanno nel Registro.
    p.stderr.on('data', (c) => {
      const text = String(c).split(/\r?\n/).filter((l) => l.trim() && !/^\(node:\d+\) \w*Warning:|^\(Use `node --trace-warnings/.test(l.trim())).join('\n');
      if (text) console.error(text);
    });
    p.on('error', () => { clearTimeout(kill); resolve(); });
    p.on('close', () => {
      clearTimeout(kill);
      const e = db.getEvent(id);
      if (e?.tracks) bus.emit('event-update', { id, camId: e.camId, tracks: e.tracks });
      resolve();
    });
  });
}

export function start() {
  bus.on('stored', (event) => {
    const cfg = getSettings().recognition;
    if ((cfg.faces || cfg.vehicles || cfg.pets || cfg.vehicleIds) && event.snapshot) enqueue(event);
  });
  // Quando l'anteprima di un filmato è pronta si calcolano i riquadri; all'avvio si recuperano quelli mancanti.
  bus.on('preview-ready', ({ id }) => { if (getSettings().recognition.boxes) enqueueTrack(id); });
  setTimeout(() => {
    status().then((st) => { if (st.ready && getSettings().recognition.boxes) for (const r of db.eventsWithoutTracks(60)) enqueueTrack(r.id); }).catch(() => {});
  }, 90_000).unref();
}

/**
 * Analizza gli eventi già salvati (ultimi 200 con immagine). Quelli mai analizzati lo sono per intero;
 * con `again` anche gli altri vengono ricalcolati, ma solo per i veicoli (i volti non si duplicano).
 */
export async function reprocess({ again = false } = {}) {
  const st = await status();
  if (!st.ready) throw new Error('Modelli o runtime non installati');
  const list = db.eventsWithoutRecognition(REPROCESS_LIMIT);
  let queued = 0;
  for (const e of list) {
    if (!e.meta?.objects) { enqueue(e); queued++; continue; }
    if (!again) continue;
    if (!db.getEvent(e.id)?.subjects?.length) {
      // Nulla di riconosciuto in questo evento (ad esempio i soggetti sono stati cancellati): si rifà per intero.
      const { vehicle, pet, ...meta } = e.meta; // eslint-disable-line no-unused-vars
      db.updateEvent(e.id, { meta });
      enqueue({ ...e, meta }, { faces: true, ids: true });
    } else enqueue(e, { faces: false, ids: true }); // i volti già imparati non si duplicano
    queued++;
  }
  return { queued };
}

/**
 * Controllo degli animali già riconosciuti: di ogni immagine imparata si rifà il rilevamento sul ritaglio (con le
 * regole attuali, che non scambiano più una persona per un cane o un gatto). Le immagini in cui si vede una persona e
 * nessun animale sono sbagliate. Con `apply` si tolgono (un animale senza altre immagini e senza nome sparisce) e gli
 * eventi coinvolti si rianalizzano; senza, si elenca soltanto. I soggetti con nome non vengono mai eliminati.
 */
const petAuditState = { running: false, checked: 0, total: 0, bad: [], done: false, error: null };
export const petAuditStatus = () => ({ ...petAuditState, bad: undefined, moves: petAuditState.bad.filter((b) => b.action === 'move').length, removes: petAuditState.bad.filter((b) => b.action === 'remove').length, wrong: petAuditState.bad.length, subjects: new Set(petAuditState.bad.map((w) => w.personId)).size });

async function runPetAudit() {
  const rows = [];
  for (const p of db.listPersons().filter((x) => x.species && db.subjectGroupOfSpecies(x.species) === 'pets')) {
    for (const f of db.facesOfPerson(p.id, 1000)) if (f.crop) rows.push({ p, f });
  }
  petAuditState.total = rows.length;
  for (const { p, f } of rows) {
    petAuditState.checked++;
    const file = path.join(db.EVENTS_DIR, f.crop);
    if (!fs.existsSync(file)) continue;
    let objs;
    try { objs = await detectObjects(file, jpegSize(fs.readFileSync(file)), 0.3); } catch { continue; }
    const person = objs.some((o) => o.cls === 'person' && o.score >= 0.5);
    const animal = objs.some((o) => ANIMAL_CLASSES.has(o.cls) && o.score >= 0.4);
    if (person && !animal) petAuditState.bad.push({ faceId: f.id, personId: p.id, name: p.name, eventId: f.eventId, crop: f.crop, action: 'remove', reason: 'person' });
  }  // Poi il confronto con la maggioranza delle immagini del profilo: quelle che somigliano a un altro animale si spostano.
  const flagged = new Set(petAuditState.bad.map((w) => w.faceId));
  const thr = getSettings().recognition.petThreshold || 0.82;
  const person = new Map(rows.map(({ p }) => [p.id, p]));
  const evOf = new Map(rows.map(({ f }) => [f.id, f.eventId]));
  const items = db.allFaces().filter((k) => k.species && db.subjectGroupOfSpecies(k.species) === 'pets' && !flagged.has(k.id));
  for (const species of new Set(items.map((k) => k.species))) {
    for (const o of profileOutliers(items.filter((k) => k.species === species), (a, b) => similarity2(a, b, species), { floor: thr - 0.05, isolatedBelow: thr - 0.15 })) {
      petAuditState.bad.push({ faceId: o.id, personId: o.personId, eventId: evOf.get(o.id), name: person.get(o.personId)?.name, action: 'move', to: o.to, reason: o.reason });
    }
  }
}

/** Avvia (apply = false) il controllo in background, oppure (apply = true) toglie le immagini segnalate dall'ultimo controllo. */
export async function auditPets({ apply = false } = {}) {
  if (!apply) {
    if (petAuditState.running) return petAuditStatus();
    const st = await status();
    if (!st.ready) throw new Error('Modelli o runtime non installati');
    Object.assign(petAuditState, { running: true, checked: 0, total: 0, bad: [], done: false, error: null });
    runPetAudit().then(() => { petAuditState.done = true; })
      .catch((err) => { petAuditState.error = err.message; console.error(`[controllo animali] ${err.message}`); })
      .finally(() => { petAuditState.running = false; });
    return petAuditStatus();
  }
  if (petAuditState.running || !petAuditState.done) throw new Error('Esegui prima il controllo degli animali');
  const { removed, moved, events } = applyAudit(petAuditState.bad);
  let requeued = 0;
  for (const id of events) {
    const e = id && db.getEvent(id);
    if (!e || e.subjects?.some((x) => db.subjectGroupOfSpecies(x.species) === 'pets')) continue;
    const { pet, ...meta } = e.meta || {}; // eslint-disable-line no-unused-vars
    const patch = { meta };
    if (e.kind === 'pet' && (e.meta?.objects || []).some((o) => o.cls === 'person' && o.score >= 0.5)) patch.kind = 'person';
    db.updateEvent(id, patch);
    enqueue({ ...e, ...patch }, { faces: true, ids: true });
    requeued++;
  }
  Object.assign(petAuditState, { bad: [], done: false });
  return { removed, moved, requeued };
}


/** Applica i risultati di un controllo: toglie le immagini inutilizzabili e sposta le altre nel profilo giusto, o in un nuovo soggetto «da riconoscere» (uno per profilo di partenza). */
function applyAudit(bad) {
  const fresh = new Map(); // profilo di partenza -> nuovo soggetto senza nome
  const events = new Set();
  let removed = 0, moved = 0;
  for (const b of bad) {
    if (b.eventId) events.add(b.eventId);
    if (b.action === 'remove') { removeFiles(db.removeFace(b.faceId) || []); removed++; continue; }
    let to = b.to;
    if (to == null) {
      if (!fresh.has(b.personId)) fresh.set(b.personId, db.createPerson(null, db.personSpecies(b.personId)));
      to = fresh.get(b.personId);
    }
    if (db.moveFace(b.faceId, to)) moved++;
  }
  invalidateFaces();
  return { removed, moved, events };
}

// ---------- controllo dei veicoli già riconosciuti ----------
// Come per i volti, in background: di ogni immagine di veicolo imparata si rifà il rilevamento sull'immagine dell'evento,
// si ritrova lo stesso veicolo (stessa impronta) e se ora risulterebbe tagliato dal bordo o troppo piccolo si segnala.
// Con `apply` si tolgono (un veicolo senza altre immagini e senza nome sparisce) e gli eventi si rianalizzano con le regole attuali.
const vehAuditState = { running: false, checked: 0, total: 0, bad: [], done: false, error: null, removed: 0, requeued: 0 };
export const vehicleAuditStatus = () => ({ ...vehAuditState, bad: undefined, moves: vehAuditState.bad.filter((b) => b.action === 'move').length, removes: vehAuditState.bad.filter((b) => b.action === 'remove').length, flagged: vehAuditState.bad.length, subjects: new Set(vehAuditState.bad.map((b) => b.personId)).size });

async function runVehicleAudit() {
  const people = db.listPersons().filter((x) => x.species && VEHICLE_CLASSES.has(x.species));
  const rows = [];
  for (const p of people) for (const f of db.facesOfPerson(p.id, 2000)) rows.push({ p, f });
  vehAuditState.total = rows.length;
  const embeddings = new Map(db.allFaces().filter((k) => k.species && VEHICLE_CLASSES.has(k.species)).map((k) => [k.id, k.embedding]));
  const detected = new Map(); // evento -> veicoli rilevati nell'immagine (un'immagine può avere più veicoli imparati)
  for (const { p, f } of rows) {
    vehAuditState.checked++;
    const row = db.faceRow(f.id);
    const ev = row?.event_id && db.getEvent(row.event_id);
    const file = ev?.snapshot && path.join(db.EVENTS_DIR, ev.snapshot);
    if (!file || !fs.existsSync(file)) continue;
    try {
      const size = jpegSize(fs.readFileSync(file));
      if (!detected.has(ev.id)) detected.set(ev.id, (await detectObjects(file, size, 0.3)).filter((o) => VEHICLE_CLASSES.has(o.cls) && o.w * o.h > 40 * 40));
      const stored = embeddings.get(f.id);
      if (!stored) continue;
      let best = null;
      for (const o of detected.get(ev.id).filter((x) => x.cls === p.species)) {
        const sim = similarity2(await vehicleVec(file, size, o), stored, p.species);
        if (!best || sim > best.sim) best = { sim, o };
      }
      if (best && best.sim > 0.9 && !isWholeVehicle(best.o, size)) vehAuditState.bad.push({ faceId: f.id, personId: p.id, eventId: ev.id, name: p.name, action: 'remove' });
    } catch { /* immagine illeggibile: non si giudica */ }
  }
  detected.clear();
  // Poi il confronto con la maggioranza delle immagini del profilo: quelle che somigliano a un altro veicolo si spostano.
  const flagged = new Set(vehAuditState.bad.map((b) => b.faceId));
  const thr = getSettings().recognition.vehicleThreshold || 0.85;
  const person = new Map(people.map((p) => [p.id, p]));
  const items = db.allFaces().filter((k) => k.species && VEHICLE_CLASSES.has(k.species) && !flagged.has(k.id));
  const evOf = new Map(rows.map(({ f }) => [f.id, f.eventId]));
  for (const species of new Set(items.map((k) => k.species))) {
    for (const o of profileOutliers(items.filter((k) => k.species === species), (a, b) => similarity2(a, b, species), { floor: thr - 0.05, isolatedBelow: thr - 0.15 })) {
      vehAuditState.bad.push({ faceId: o.id, personId: o.personId, eventId: evOf.get(o.id), name: person.get(o.personId)?.name, action: 'move', to: o.to, reason: o.reason });
    }
  }
}

export async function auditVehicles({ apply = false } = {}) {
  if (apply) {
    if (vehAuditState.running || !vehAuditState.done) throw new Error('Esegui prima il controllo dei veicoli');
    const { removed, moved, events } = applyAudit(vehAuditState.bad);
    let requeued = 0;
    for (const id of events) {
      const e = db.getEvent(id);
      if (!e || e.subjects?.some((x) => x.species && VEHICLE_CLASSES.has(x.species))) continue;
      const { vehicle, ...meta } = e.meta || {}; // eslint-disable-line no-unused-vars
      db.updateEvent(id, { meta });
      enqueue({ ...e, meta }, { faces: false, ids: true });
      requeued++;
    }
    Object.assign(vehAuditState, { bad: [], done: false, removed, requeued });
    return { removed, moved, requeued };
  }
  if (vehAuditState.running) return vehicleAuditStatus();
  const st = await status();
  if (!st.ready) throw new Error('Modelli o runtime non installati');
  Object.assign(vehAuditState, { running: true, checked: 0, total: 0, bad: [], done: false, error: null, removed: 0, requeued: 0 });
  runVehicleAudit().then(() => { vehAuditState.done = true; })
    .catch((err) => { vehAuditState.error = err.message; console.error(`[controllo veicoli] ${err.message}`); })
    .finally(() => { vehAuditState.running = false; });
  return vehicleAuditStatus();
}

// ---------- controllo dei volti già salvati ----------
// Le persone si identificano solo da volti frontali, nitidi e sicuri; ma nel database ci sono volti salvati con le regole
// precedenti (profili, sfocati) e gruppi eterogenei (una persona che ha raccolto volti di altre). Il controllo gira in
// background (può durare minuti) e, di ogni volto di una persona con nome, segnala:
//  - «profile» / «blurry» / «unsure»: rifatto il rilevamento sull'immagine dell'evento, il volto non è abbastanza frontale/nitido/sicuro;
//  - «other»: somiglia di più a un'altra persona con nome che ai propri compagni (e sotto la soglia con loro);
//  - «isolated»: non somiglia quasi a nessuno dei volti della sua stessa persona (con almeno 4 volti).
// Con `apply` si tolgono le immagini segnalate (gli eventi restano, senza quella persona, e si trovano dalla ricerca generale).
const faceAuditState = { running: false, checked: 0, total: 0, bad: [], done: false, at: 0, removed: 0, error: null };
export const faceAuditStatus = () => ({ ...faceAuditState, bad: undefined, moves: faceAuditState.bad.filter((b) => b.action === 'move').length, removes: faceAuditState.bad.filter((b) => b.action === 'remove').length, flagged: faceAuditState.bad.length, byReason: faceAuditState.bad.reduce((m, b) => ({ ...m, [b.reason]: (m[b.reason] || 0) + 1 }), {}), persons: new Set(faceAuditState.bad.map((b) => b.personId)).size });

const top2 = (v, samples) => {
  const sims = samples.filter((m) => m.embedding.length === v.length).map((m) => dot(v, m.embedding)).sort((a, b) => b - a).slice(0, 2);
  return sims.length ? sims.reduce((a, b) => a + b, 0) / sims.length : -1;
};

async function runFaceAudit() {
  const thr = getSettings().recognition.faceThreshold || 0.363;
  const rows = db.allFaces(MIN_AUTO_SAMPLES).filter((f) => f.species == null);
  const named = rows.filter((f) => f.named);
  const byPerson = new Map();
  for (const f of named) (byPerson.get(f.personId) ?? byPerson.set(f.personId, []).get(f.personId)).push(f);
  const meta = new Map(db.listPersons().map((p) => [p.id, p]));
  // Nucleo di ogni persona (con almeno 3 volti): il profilo medio ripulito dai volti lontani. Serve a vedere i volti sbagliati
  // anche quando sono tanti e si somigliano fra loro (per cui la somiglianza con i «compagni» resta alta).
  const cores = new Map([...byPerson].filter(([, l]) => l.length >= 3).map(([pid, l]) => [pid, personCore(l)]));
  faceAuditState.total = named.length;
  for (const f of named) {
    faceAuditState.checked++;
    const mine = byPerson.get(f.personId).filter((x) => x.id !== f.id);
    const own = top2(f.embedding, mine);
    let reason = null, to = null; // to: persona che sembra quella giusta (null = da riconoscere)
    // 1) coerenza con gli altri volti (solo persone con abbastanza volti per giudicare)
    if (mine.length >= 3 && own < thr) {
      let other = -1, otherPid = null;
      for (const [pid, list] of byPerson) if (pid !== f.personId) { const sc = top2(f.embedding, list); if (sc > other) { other = sc; otherPid = pid; } }
      if (other > own) { reason = 'other'; to = other >= thr ? otherPid : null; }
      else if (own < 0.3) reason = 'isolated';
    }
    // 1b) nucleo: il volto somiglia di più al nucleo di un'altra persona che al proprio, oppure quasi per niente al proprio
    if (!reason && cores.has(f.personId) && cores.get(f.personId).size >= 3) {
      const own = coreSim(f, cores.get(f.personId));
      let other = -1, otherPid = null;
      for (const [pid, c] of cores) if (pid !== f.personId) { const sc = coreSim(f, c); if (sc > other) { other = sc; otherPid = pid; } }
      if (other > own + CENTROID_MARGIN) { reason = 'other'; to = other >= thr ? otherPid : null; }
      else if (own < CENTROID_ISOLATED) reason = 'isolated';
    }
    // 2) qualità: si rifà il rilevamento sull'immagine dell'evento e si ritrova lo stesso volto (stessa impronta)
    if (!reason) {
      const row = db.faceRow(f.id);
      const ev = row?.event_id && db.getEvent(row.event_id);
      const file = ev?.snapshot && path.join(db.EVENTS_DIR, ev.snapshot);
      if (file && fs.existsSync(file)) {
        try {
          const size = jpegSize(fs.readFileSync(file));
          const found = await detectFaces(file, null, size);
          if (found.length) {
            const k = Math.min(1, 1024 / Math.max(size.w, size.h));
            const W = Math.round(size.w * k), H = Math.round(size.h * k);
            const rgb = await ffmpegRaw(['-i', file, '-vf', `scale=${W}:${H}`]);
            let best = null;
            for (const c of found.filter((x) => x.w > 12)) {
              const pts = c.pts.map(([x, y]) => [x * k, y * k]);
              const aligned = alignFace(rgb, W, H, pts);
              const sim = cosine(await embed(aligned), f.embedding);
              if (!best || sim > best.sim) best = { sim, q: faceQuality(pts, aligned, c.score) };
            }
            if (best && best.sim > 0.9 && !best.q.ok) { reason = best.q.reason; to = 'remove'; }
          }
        } catch { /* immagine illeggibile: il volto non si giudica */ }
      }
    }
    if (reason) faceAuditState.bad.push({ faceId: f.id, personId: f.personId, name: meta.get(f.personId)?.name, reason, action: to === 'remove' ? 'remove' : 'move', to: to === 'remove' ? null : to });
  }
}

/** Avvia (apply = false) il controllo in background, oppure (apply = true) toglie le immagini segnalate dall'ultimo controllo. */
export async function auditFaces({ apply = false } = {}) {
  if (apply) {
    if (faceAuditState.running || !faceAuditState.done) throw new Error('Esegui prima il controllo dei volti');
    const { removed, moved } = applyAudit(faceAuditState.bad);
    Object.assign(faceAuditState, { bad: [], removed, done: false });
    return { removed, moved };
  }
  if (faceAuditState.running) return faceAuditStatus();
  const st = await status();
  if (!st.ready) throw new Error('Modelli o runtime non installati');
  Object.assign(faceAuditState, { running: true, checked: 0, total: 0, bad: [], done: false, removed: 0, error: null, at: Date.now() });
  runFaceAudit().then(() => { faceAuditState.done = true; })
    .catch((err) => { faceAuditState.error = err.message; console.error(`[controllo volti] ${err.message}`); })
    .finally(() => { faceAuditState.running = false; });
  return faceAuditStatus();
}

/** Quanti degli ultimi eventi con immagine sono già stati analizzati e quanti no. */
const REPROCESS_LIMIT = 500; // quanti degli ultimi eventi con immagine si considerano
export function reprocessInfo() {
  const list = db.eventsWithoutRecognition(REPROCESS_LIMIT);
  const analysed = list.filter((e) => e.meta?.objects).length;
  return { analysed, fresh: list.length - analysed };
}

// ---------- analisi del video intero ----------
// Per un filmato (di norma importato da un disco esterno) si estraggono fotogrammi lungo tutta la durata, uno ogni ~5 s
// (da 6 a 40), e ognuno passa dalla stessa analisi dell'istantanea: persone e volti, animali, veicoli (tipo, colore, ID).
// I soggetti riconosciuti si legano all'evento (senza doppioni fra un fotogramma e l'altro), il tipo dell'evento diventa il
// più importante fra quelli visti (persona > animale > veicolo) e i riquadri nel filmato si calcolano se mancano.
const VIDEO_FRAMES_MIN = 6;
const VIDEO_FRAMES_MAX = 40;
const KIND_RANK = { person: 3, pet: 2, vehicle: 1 };
const VIDEO_KIND_OVERRIDABLE = new Set(['motion', 'vehicle', 'pet']);
const grabFrame = (video, sec, out) => new Promise((resolve) => {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(sec), '-i', video, '-frames:v', '1', '-q:v', '3', out];
  const p = spawn('ffmpeg', args, { env: cleanEnv(), windowsHide: true });
  const kill = setTimeout(() => p.kill(), 30_000);
  p.on('close', () => { clearTimeout(kill); resolve(fs.existsSync(out) && fs.statSync(out).size > 500); });
  p.on('error', () => { clearTimeout(kill); resolve(false); });
});

async function runVideoAnalysis(eventId) {
  let e = db.getEvent(eventId);
  const rel = e && e.clip && !e.archived ? e.clip : null;
  const file = rel && path.join(db.EVENTS_DIR, rel);
  if (!file || !fs.existsSync(file)) return null;
  const info = await probeVideo(file);
  const n = Math.max(VIDEO_FRAMES_MIN, Math.min(VIDEO_FRAMES_MAX, Math.ceil(info.duration / 5)));
  const seen = new Set();
  const objects = new Map(); // classe -> punteggio massimo visto
  let best = null;
  let used = 0;
  for (let i = 0; i < n; i++) {
    const tmpRel = rel.replace(/\.mp4$/, `_vf${i}.jpg`);
    const tmp = path.join(db.EVENTS_DIR, tmpRel);
    try {
      if (!(await grabFrame(file, +((info.duration * (i + 0.5)) / n).toFixed(2), tmp))) continue;
      e = db.getEvent(eventId);
      if (!e) return null; // eliminato nel frattempo
      const patch = await analyze({ ...e, snapshot: tmpRel }, { faces: true, ids: true, seen });
      if (!patch) continue;
      used++;
      for (const o of patch.meta?.objects || []) objects.set(o.cls, Math.max(objects.get(o.cls) || 0, o.score));
      const k = patch.kind || e.kind;
      if ((KIND_RANK[k] || 0) > (KIND_RANK[best] || 0)) best = k;
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  e = db.getEvent(eventId);
  if (!e) return null;
  const patch = { meta: { ...(e.meta || {}), objects: [...objects].map(([cls, score]) => ({ cls, score })), analysedAt: Date.now(), videoAnalysis: { frames: used, at: Date.now() } } };
  if (best && VIDEO_KIND_OVERRIDABLE.has(e.kind) && (KIND_RANK[best] || 0) > (KIND_RANK[e.kind] || 0)) patch.kind = best;
  db.updateEvent(eventId, patch);
  bus.emit('event-update', { id: eventId, camId: e.camId, ...patch });
  if (getSettings().recognition.boxes && !e.tracks) enqueueTrack(eventId);
  return { frames: used, kind: patch.kind || e.kind };
}

/** Mette in coda l'analisi del video intero di uno o più eventi (dopo quella delle istantanee già in coda). */
export async function analyzeVideo(ids) {
  const st = await status();
  if (!st.ready) throw new Error('Modelli o runtime non installati');
  const cfg = getSettings().recognition;
  if (!cfg.faces && !cfg.vehicles && !cfg.pets && !cfg.vehicleIds) throw new Error('Riconoscimento disattivato: attivalo nelle Impostazioni');
  let queued = 0;
  for (const id of ids) {
    const e = db.getEvent(Number(id));
    if (!e?.clip || e.archived) continue;
    queued++;
    pending++;
    batchTotal++;
    queue = queue.then(() => runVideoAnalysis(e.id)).catch((err) => console.error(`[riconoscimento] ${err.message}`)).finally(() => { pending--; if (!pending) batchTotal = 0; bus.emit('recognised', { id: e.id }); });
  }
  return { queued };
}

/** Rifà da zero l'analisi di un solo evento: cancella ciò che era stato riconosciuto e lo rimette in coda. */
export async function reanalyze(eventId) {
  const st = await status();
  if (!st.ready) throw new Error('Modelli o runtime non installati');
  const e = db.getEvent(eventId);
  if (!e?.snapshot) throw new Error('Evento senza immagine da analizzare');
  if (!fs.existsSync(path.join(db.EVENTS_DIR, e.snapshot))) throw new Error('Immagine nell\'archivio: non si può rianalizzare');
  const crops = db.clearEventRecognition(eventId);
  invalidateFaces();
  enqueue(db.getEvent(eventId), { faces: true, ids: true });
  return { crops };
}

export const queueLength = () => pending;
export const progress = () => ({ pending, total: Math.max(batchTotal, pending) });

// Funzioni interne esposte solo per i collaudi (tools e prove manuali).
const rawFull = (file, size) => ffmpegRaw(['-i', file, '-vf', `scale=${size.w}:${size.h}`]);
export const __test = { petEmbed, recognisePet, mainAnimal, jpegSize, detectObjects, detectFaces, vehicleColor, alignFace, embed, cosine, rawFull };
