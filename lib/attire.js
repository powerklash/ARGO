// Persone in costume o svestite negli eventi, per poterle trovare ed eliminare. Tutto in locale: l'encoder di immagini
// CLIP ViT-B/32 (OpenAI, licenza MIT) confronta il riquadro di ogni persona con descrizioni fisse, le cui impronte sono
// già calcolate in attire-text.json (nessun modello di testo nel server). Il modello si scarica con
// `node tools/get-models.mjs --attire`. L'analisi parte solo su richiesta dell'amministratore.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cleanEnv } from './child-env.js';
import { DATA } from './paths.js';
import { remoteSession } from './onnx-client.js';
import * as db from './db.js';
import * as archive from './archive.js';
import * as recognition from './recognition.js';

export const MODEL_FILE = 'clip_vit_b32_vision_q8.onnx';
const modelPath = () => path.join(DATA, 'models', MODEL_FILE);
const TEXT = JSON.parse(fs.readFileSync(new URL('./attire-text.json', import.meta.url), 'utf8'));
const SIZE = 224;
const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];
const MAX_PEOPLE = 4;

/** Dall'impronta dell'immagine alla probabilità (0..1) che la persona sia in costume o svestita. */
export function probability(embedding) {
  const norm = Math.hypot(...embedding) || 1;
  const sims = TEXT.vectors.map((t) => t.reduce((sum, v, i) => sum + v * embedding[i], 0) / norm);
  const max = Math.max(...sims);
  const exp = sims.map((s) => Math.exp((s - max) * 100)); // 100 = scala delle somiglianze di CLIP
  return exp.slice(0, TEXT.positive).reduce((a, b) => a + b, 0) / exp.reduce((a, b) => a + b, 0);
}

function pixels(file, crop) {
  return new Promise((resolve, reject) => {
    const vf = `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=${SIZE}:${SIZE}:flags=bicubic`;
    const p = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vf', vf, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { env: cleanEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    p.stdout.on('data', (c) => chunks.push(c));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error('ffmpeg: immagine non leggibile'))));
  });
}

/** Il riquadro della persona con un po' di margine, dentro l'immagine. */
function cropOf(person, size) {
  const x = Math.max(0, Math.floor(person.x - person.w * 0.08));
  const y = Math.max(0, Math.floor(person.y - person.h * 0.04));
  return { x, y, w: Math.max(2, Math.min(size.w - x, Math.ceil(person.w * 1.16))), h: Math.max(2, Math.min(size.h - y, Math.ceil(person.h * 1.08))) };
}

let session = null;
/** Punteggio di un'immagine: il più alto tra le persone che mostra (0 se non ce ne sono). */
export async function scoreImage(file) {
  const size = recognition.jpegSize(fs.readFileSync(file));
  const people = (await recognition.detectObjects(file, size))
    .filter((o) => o.cls === 'person' && o.h > 60).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX_PEOPLE);
  if (!people.length) return 0;
  const ort = await import('onnxruntime-web');
  session ||= await remoteSession(modelPath(), { threads: 2, options: { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false, logSeverityLevel: 4 } });
  let best = 0;
  for (const person of people) {
    const rgb = await pixels(file, cropOf(person, size));
    const input = new Float32Array(3 * SIZE * SIZE);
    for (let c = 0; c < 3; c++) for (let i = 0; i < SIZE * SIZE; i++) input[c * SIZE * SIZE + i] = (rgb[i * 3 + c] / 255 - MEAN[c]) / STD[c];
    const out = await session.run({ pixel_values: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
    best = Math.max(best, probability(out.image_embeds.data));
  }
  return best;
}

/** Immagine di un evento, anche se è già nell'archivio di rete. */
async function scoreEvent(e) {
  let file = path.join(db.EVENTS_DIR, e.snapshot);
  if (!fs.existsSync(file)) file = await archive.cachedFile(e.snapshot);
  return scoreImage(file);
}

const state = { running: false, done: 0, total: 0, failed: 0, error: null };
export const status = () => ({ ...state, ready: fs.existsSync(modelPath()), pending: db.countEventsWithoutAttire() });

const failedIds = new Set(); // falliti in un giro precedente: si ritentano per ultimi, per non bloccare gli altri
/** Analizza in background gli eventi con immagine che non hanno ancora un punteggio. */
export function scan({ score = scoreEvent } = {}) {
  if (state.running) return status();
  const ids = db.eventsWithoutAttire().sort((a, b) => failedIds.has(a) - failedIds.has(b));
  Object.assign(state, { running: true, done: 0, total: ids.length, failed: 0, error: null });
  (async () => {
    let consecutive = 0;
    for (const id of ids) {
      const e = db.getEvent(id);
      if (e) {
        try {
          const value = await score(e);
          const fresh = db.getEvent(id); // nel frattempo può essere cambiato o sparito
          if (fresh) db.updateEvent(id, { meta: { ...(fresh.meta || {}), attire: +value.toFixed(2) } });
          failedIds.delete(id);
          consecutive = 0;
        } catch (err) {
          failedIds.add(id);
          state.failed++;
          state.error = err.message;
          console.error(`[costume] ${err.message}`);
          if (++consecutive >= 10) break; // modello rotto o archivio irraggiungibile: inutile insistere
        }
      }
      state.done++;
    }
  })().catch((err) => { state.error = err.message; console.error(`[costume] ${err.message}`); })
    .finally(() => { state.running = false; });
  return status();
}

export const __test = { text: TEXT };
