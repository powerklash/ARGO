// Trascrizione dell'audio degli eventi, tutta in locale: Whisper (OpenAI, licenza MIT) in formato ONNX, eseguito con
// onnxruntime-web come gli altri modelli. Nessun audio lascia questo computer.
//
// Il lavoro pesante (decodifica dell'audio con ffmpeg, spettrogramma, modello) sta in un processo figlio a bassa priorità
// (lib/transcribe-cli.js): il server resta reattivo. I modelli si scaricano con `node tools/get-models.mjs --transcribe`
// e stanno in data/models/whisper-<modello>/.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cleanEnv } from './child-env.js';
import { DATA } from './paths.js';
import * as db from './db.js';
import { getSettings } from './settings.js';
import { bus } from './events.js';

export const MODELS_DIR = path.join(DATA, 'models');

/** Modelli disponibili: `base` (~80 MB) è il predefinito, `small` (~250 MB) capisce meglio l'italiano ma è 3-4 volte più lento. */
export const MODELS = {
  base: { layers: 6, heads: 8, headDim: 64 },
  small: { layers: 12, heads: 12, headDim: 64 },
};
export const MODEL_FILES = { encoder: 'encoder_model_int8.onnx', decoder: 'decoder_model_merged_int8.onnx', vocab: 'vocab.json' };
export const modelDir = (name) => path.join(MODELS_DIR, `whisper-${name}`);

/** Lingue per cui Whisper ha un token dedicato (le altre si possono aggiungere qui). `auto` = la riconosce il modello. */
export const LANGUAGES = { auto: null, it: 50274, en: 50259, fr: 50265, de: 50261, es: 50262, pt: 50267, nl: 50271 };

const SOT = 50258, EOT = 50257, TRANSCRIBE = 50359, NO_TIMESTAMPS = 50363, NO_CAPTIONS = 50362;
const FIRST_LANG = 50259, LAST_LANG = 50357;
const SAMPLE_RATE = 16000, WINDOW = 30 * SAMPLE_RATE, N_FFT = 400, HOP = 160, N_MELS = 80, N_FRAMES = 3000;
const MAX_TOKENS = 224;
const MAX_WINDOWS = 10; // al massimo 5 minuti di audio per evento (i video lunghi importati non bloccano la coda)
const SILENCE_RMS = 0.003; // sotto questa soglia (circa -50 dB) non c'è nulla da trascrivere: Whisper inventerebbe frasi

// ---------- spettrogramma (come WhisperFeatureExtractor: 80 bande mel, scala Slaney) ----------
const hzToMel = (f) => (f < 1000 ? f / (200 / 3) : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27));
const melToHz = (m) => (m < 15 ? m * (200 / 3) : 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)));

let filters = null;
function melFilters() {
  if (filters) return filters;
  const bins = N_FFT / 2 + 1;
  const points = Array.from({ length: N_MELS + 2 }, (_, i) => melToHz(hzToMel(0) + ((hzToMel(8000) - hzToMel(0)) * i) / (N_MELS + 1)));
  filters = new Float32Array(N_MELS * bins);
  for (let m = 0; m < N_MELS; m++) {
    const [lo, mid, hi] = [points[m], points[m + 1], points[m + 2]];
    const norm = 2 / (hi - lo); // normalizzazione Slaney: area costante
    for (let k = 0; k < bins; k++) {
      const f = (k * SAMPLE_RATE) / N_FFT;
      const w = Math.max(0, Math.min((f - lo) / (mid - lo), (hi - f) / (hi - mid)));
      filters[m * bins + k] = w * norm;
    }
  }
  return filters;
}

let trig = null;
function trigTables() {
  if (trig) return trig;
  const bins = N_FFT / 2 + 1;
  const cos = new Float32Array(bins * N_FFT), sin = new Float32Array(bins * N_FFT), win = new Float32Array(N_FFT);
  for (let n = 0; n < N_FFT; n++) win[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N_FFT); // Hann periodica
  for (let k = 0; k < bins; k++) for (let n = 0; n < N_FFT; n++) { cos[k * N_FFT + n] = Math.cos((2 * Math.PI * k * n) / N_FFT); sin[k * N_FFT + n] = Math.sin((2 * Math.PI * k * n) / N_FFT); }
  return (trig = { cos, sin, win, bins });
}

/** Spettrogramma log-mel di una finestra (fino a 30 s di campioni a 16 kHz): Float32Array [80 × 3000]. */
export function logMel(samples) {
  const { cos, sin, win, bins } = trigTables();
  const fb = melFilters();
  const pad = N_FFT / 2;
  const n = Math.min(samples.length, WINDOW);
  // Come nell'estrattore originale: audio completato con zeri fino a 30 s e riflesso solo all'inizio (center=True).
  const at = (i) => (i < 0 ? samples[-i] ?? 0 : i < n ? samples[i] : 0);
  const mel = new Float32Array(N_MELS * N_FRAMES);
  const frame = new Float32Array(N_FFT);
  const power = new Float32Array(bins);
  // Oltre la fine dell'audio i fotogrammi sono tutti uguali (silenzio assoluto): si calcolano una volta sola.
  const real = Math.min(N_FRAMES, Math.ceil(n / HOP) + 2);
  const spectrum = (t) => {
    for (let i = 0; i < N_FFT; i++) frame[i] = at(t * HOP + i - pad) * win[i];
    for (let k = 0; k < bins; k++) {
      let re = 0, im = 0;
      const o = k * N_FFT;
      for (let i = 0; i < N_FFT; i++) { re += frame[i] * cos[o + i]; im -= frame[i] * sin[o + i]; }
      power[k] = re * re + im * im;
    }
    const col = new Float32Array(N_MELS);
    for (let m = 0; m < N_MELS; m++) {
      let s = 0;
      const o = m * bins;
      for (let k = 0; k < bins; k++) s += fb[o + k] * power[k];
      col[m] = Math.log10(Math.max(s, 1e-10));
    }
    return col;
  };
  for (let t = 0; t < real; t++) { const c = spectrum(t); for (let m = 0; m < N_MELS; m++) mel[m * N_FRAMES + t] = c[m]; }
  if (real < N_FRAMES) { frame.fill(0); const z = spectrum(N_FRAMES + 100); for (let t = real; t < N_FRAMES; t++) for (let m = 0; m < N_MELS; m++) mel[m * N_FRAMES + t] = z[m]; }
  let max = -Infinity;
  for (let i = 0; i < mel.length; i++) if (mel[i] > max) max = mel[i];
  for (let i = 0; i < mel.length; i++) mel[i] = (Math.max(mel[i], max - 8) + 4) / 4;
  return mel;
}

// ---------- testo (BPE a livello di byte, come GPT-2) ----------
function byteDecoder() {
  const bs = [];
  for (let i = 33; i <= 126; i++) bs.push(i);
  for (let i = 161; i <= 172; i++) bs.push(i);
  for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n++); }
  return new Map(cs.map((c, i) => [String.fromCodePoint(c), bs[i]]));
}

/** Da id di token a testo. `vocab` è il vocab.json del modello (token → id). */
export function makeDetokenizer(vocab) {
  const byId = new Map();
  for (const [tok, id] of Object.entries(vocab)) byId.set(id, tok);
  const bytes = byteDecoder();
  return (ids) => {
    const out = [];
    for (const id of ids) {
      if (id >= EOT) continue; // token speciali (lingua, compito, tempi)
      const tok = byId.get(id);
      if (tok === undefined) continue;
      for (const ch of tok) { const b = bytes.get(ch); if (b !== undefined) out.push(b); }
    }
    return Buffer.from(out).toString('utf8').replace(/\uFFFD/g, '').trim();
  };
}

// ---------- modello ----------
let ortLib = null;
async function runtime(threads) {
  if (!ortLib) {
    ortLib = await import('onnxruntime-web');
    ortLib.env.wasm.numThreads = threads;
    ortLib.env.logLevel = 'error';
  }
  return ortLib;
}

/** Quali file del modello mancano (vuoto = pronto). */
export const missingFiles = (name) => Object.values(MODEL_FILES).filter((f) => !fs.existsSync(path.join(modelDir(name), f)));

export async function loadModel(name, { threads = 1 } = {}) {
  const cfg = MODELS[name];
  const dir = modelDir(name);
  const missing = missingFiles(name);
  if (!cfg || missing.length) throw new Error(`modello mancante: ${missing.join(', ') || name}`);
  const ort = await runtime(threads);
  const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false, logSeverityLevel: 4 };
  const [encoder, decoder] = await Promise.all([
    ort.InferenceSession.create(fs.readFileSync(path.join(dir, MODEL_FILES.encoder)), options),
    ort.InferenceSession.create(fs.readFileSync(path.join(dir, MODEL_FILES.decoder)), options),
  ]);
  const detok = makeDetokenizer(JSON.parse(fs.readFileSync(path.join(dir, MODEL_FILES.vocab), 'utf8')));
  return { ort, cfg, encoder, decoder, detok };
}

const argmax = (arr, from = 0, to = arr.length) => {
  let best = from;
  for (let i = from + 1; i < to; i++) if (arr[i] > arr[best]) best = i;
  return best;
};

/** Token da non generare mai: quelli speciali (tranne la fine) e, in apertura, lo spazio e la fine. */
function maskLogits(logits, first) {
  for (let i = EOT + 1; i < logits.length; i++) logits[i] = -Infinity; // lingua, compito, tempi: la lingua e il compito si impongono a parte
  if (first) { logits[220] = -Infinity; logits[EOT] = -Infinity; }
}

function softmaxAt(logits, idx) {
  let max = -Infinity;
  for (let i = 0; i < logits.length; i++) if (logits[i] > max) max = logits[i];
  let sum = 0;
  for (let i = 0; i < logits.length; i++) sum += Math.exp(logits[i] - max);
  return Math.exp(logits[idx] - max) / sum;
}

/** Un rumore fa «sentire» a Whisper una sillaba ("il", "ah"): una parola sola e breve non è una trascrizione. */
export const meaningful = (text) => { const w = text.match(/[\p{L}\p{N}]+/gu) || []; return w.length >= 2 || (w.length === 1 && w[0].length >= 4); };

/** Il testo pronunciato in una finestra di audio (≤30 s). Restituisce { text, lang } oppure null se non c'è parlato. */
async function decodeWindow(model, samples, langId) {
  const { ort, cfg, encoder, decoder, detok } = model;
  const feats = new ort.Tensor('float32', logMel(samples), [1, N_MELS, N_FRAMES]);
  const hidden = (await encoder.run({ [encoder.inputNames[0]]: feats }))[encoder.outputNames[0]];
  const layers = cfg.layers;
  const empty = () => new ort.Tensor('float32', new Float32Array(0), [1, cfg.heads, 0, cfg.headDim]);
  let past = null;
  const step = async (ids, useCache) => {
    const feed = { input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]), encoder_hidden_states: hidden, use_cache_branch: new ort.Tensor('bool', Uint8Array.of(useCache ? 1 : 0), [1]) };
    for (let l = 0; l < layers; l++) for (const part of ['decoder', 'encoder']) for (const kv of ['key', 'value']) {
      feed[`past_key_values.${l}.${part}.${kv}`] = past ? past[`${l}.${part}.${kv}`] : empty();
    }
    const out = await decoder.run(feed);
    const next = {};
    for (let l = 0; l < layers; l++) for (const part of ['decoder', 'encoder']) for (const kv of ['key', 'value']) {
      const key = `${l}.${part}.${kv}`;
      // Con la cache, i valori del codificatore non cambiano: il modello non li restituisce di nuovo e si tengono i vecchi.
      const fresh = out[`present.${key}`];
      next[key] = useCache && part === 'encoder' && past ? past[key] : fresh;
    }
    past = next;
    const dims = out.logits.dims;
    return out.logits.data.slice((dims[1] - 1) * dims[2]);
  };

  let lang = langId;
  if (!lang) lang = argmax(await step([SOT], false), FIRST_LANG, LAST_LANG + 1); // lingua da riconoscere
  past = null;
  let logits = await step([SOT, lang, TRANSCRIBE, NO_TIMESTAMPS], false);
  // «Nessun parlato»: il modello stesso lo segnala con un token dedicato.
  if (softmaxAt(logits, NO_CAPTIONS) > 0.6) return null;
  const tokens = [];
  for (let i = 0; i < MAX_TOKENS; i++) {
    maskLogits(logits, i === 0);
    const tok = argmax(logits);
    if (tok === EOT) break;
    tokens.push(tok);
    if (repeating(tokens)) { tokens.length -= 8; break; }
    logits = await step([tok], true);
  }
  const text = detok(tokens);
  return meaningful(text) ? { text, lang } : null;
}

/** Il modello si è incantato a ripetere la stessa frase (succede con rumori e silenzi). */
function repeating(t) {
  for (const n of [1, 2, 3, 4]) {
    const reps = n === 1 ? 10 : 6;
    if (t.length < n * reps) continue;
    let same = true;
    for (let i = 1; i < reps && same; i++) for (let j = 0; j < n; j++) if (t[t.length - 1 - j] !== t[t.length - 1 - j - i * n]) { same = false; break; }
    if (same) return true;
  }
  return false;
}

const rms = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / (a.length || 1)); };

/** Trascrive i campioni (mono, 16 kHz, float). Restituisce { text, lang } (text vuoto = nessun parlato). */
export async function transcribeSamples(model, samples, { language = 'it' } = {}) {
  const langId = LANGUAGES[language] ?? null;
  const parts = [];
  let lang = null;
  for (let w = 0; w < MAX_WINDOWS && w * WINDOW < samples.length; w++) {
    const win = samples.subarray(w * WINDOW, (w + 1) * WINDOW);
    if (rms(win) < SILENCE_RMS) continue;
    const r = await decodeWindow(model, win, langId);
    if (r) { parts.push(r.text); lang ||= r.lang; }
  }
  const code = Object.entries(LANGUAGES).find(([, id]) => id === (langId || lang))?.[0] || language;
  return { text: parts.join(' ').replace(/\s+/g, ' ').trim(), lang: code };
}

/** L'audio di un file video come campioni mono a 16 kHz. Vuoto se il video non ha audio. */
export function readAudio(file) {
  return new Promise((resolve, reject) => {
    const args = ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le', '-t', String(MAX_WINDOWS * 30), '-'];
    const p = spawn('ffmpeg', args, { env: cleanEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    const kill = setTimeout(() => p.kill(), 5 * 60_000);
    p.stdout.on('data', (c) => chunks.push(c));
    p.on('error', (err) => { clearTimeout(kill); reject(err); });
    p.on('close', (code) => {
      clearTimeout(kill);
      const buf = Buffer.concat(chunks);
      if (code !== 0 && !buf.length) return resolve(new Float32Array(0)); // niente audio (o file non leggibile): niente da trascrivere
      const n = Math.floor(buf.length / 4);
      resolve(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + n * 4))); // copia: l'offset del Buffer può non essere multiplo di 4
    });
  });
}

// ---------- integrazione con gli eventi ----------
const cfg = () => getSettings().transcription;

export function status() {
  const out = {};
  for (const name of Object.keys(MODELS)) out[name] = missingFiles(name).length === 0;
  return { models: out, ready: !!out[cfg().model] };
}

let chain = Promise.resolve();
let pending = 0;
const queued = new Set(); // eventi già in coda: non si trascrivono due volte
export const progress = () => ({ pending });

/** Trascrive un evento in un processo a parte (a bassa priorità su Linux). */
function runProcess(id, force = false) {
  return new Promise((resolve) => {
    const script = fileURLToPath(new URL('./transcribe-cli.js', import.meta.url));
    const node = ['--disable-warning=ExperimentalWarning', script, String(id)];
    const env = cleanEnv({ ARGO_ORT_THREADS: '1', ARGO_TRANSCRIBE_FORCE: force ? '1' : '0' }); // senza i segreti di Argo: il figlio non ne ha bisogno
    const p = process.platform === 'win32' ? spawn(process.execPath, node, { windowsHide: true, env }) : spawn('nice', ['-n', '15', process.execPath, ...node], { env });
    const kill = setTimeout(() => p.kill(), 30 * 60_000);
    p.stderr.on('data', (c) => {
      const text = String(c).split(/\r?\n/).filter((l) => l.trim() && !/^\(node:\d+\) \w*Warning:|^\(Use `node --trace-warnings/.test(l.trim())).join('\n');
      if (text) console.error(text);
    });
    p.on('error', () => { clearTimeout(kill); resolve(); });
    p.on('close', () => {
      clearTimeout(kill);
      const e = db.getEvent(id);
      if (e?.transcript) bus.emit('event-update', { id, camId: e.camId, transcript: e.transcript });
      resolve();
    });
  });
}

/** Mette l'evento in coda (si ignora se è già trascritto, se la funzione è spenta o se il modello manca). */
export function enqueue(id, { force = false } = {}) {
  if ((!cfg().enabled && !force) || !status().ready) return false; // il flag ferma solo l'automatico: una richiesta esplicita vale sempre
  const e = db.getEvent(id);
  if (!e?.clip || (e.transcript && !force) || queued.has(id) || pending >= 50) return false; // coda piena: il resto si recupera al prossimo avvio
  queued.add(id);
  pending++;
  chain = chain.then(() => runProcess(id, force)).catch(() => {}).finally(() => { pending--; queued.delete(id); });
  return true;
}

export function start() {
  // Il filmato è completo (e ha la sua anteprima leggera) quando l'anteprima è pronta.
  bus.on('preview-ready', ({ id }) => { enqueue(id); });
  // All'avvio si recuperano gli ultimi eventi con filmato non ancora trascritti (solo se la funzione è accesa).
  setTimeout(() => { if (cfg().enabled) for (const r of db.eventsWithoutTranscript(30)) enqueue(r.id); }, 120_000).unref();
}
