// Lato server del thread di riconoscimento: stessa forma di una InferenceSession (inputNames, outputNames, run).
import { Worker } from 'node:worker_threads';

let worker = null;
let seq = 0;
const waiting = new Map(); // id -> { resolve, reject }

function drop(err) {
  for (const w of waiting.values()) w.reject(err);
  waiting.clear();
  worker = null;
}

function ensure(workerData) {
  if (worker) return worker;
  const w = new Worker(new URL('./onnx-worker.js', import.meta.url), { workerData });
  w.on('message', ({ id, result, error }) => {
    const p = waiting.get(id);
    waiting.delete(id);
    if (!waiting.size) w.unref(); // da fermo non tiene acceso il processo
    if (error) p?.reject(new Error(error)); else p?.resolve(result);
  });
  w.on('error', (err) => { if (worker === w) drop(err); });
  w.on('exit', (code) => { if (worker === w) drop(new Error(`thread di riconoscimento terminato (${code})`)); });
  worker = w;
  return w;
}

function ask(workerData, message) {
  const w = ensure(workerData);
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.ref();
    w.postMessage({ id, ...message });
  });
}

/** Sessione del modello in `file`, eseguita nel thread a parte. */
export async function remoteSession(file, { threads, options }) {
  const data = { threads, options };
  const { inputNames, outputNames } = await ask(data, { file });
  return {
    inputNames,
    outputNames,
    run: (feeds) => ask(data, { file, feeds: Object.fromEntries(Object.entries(feeds).map(([k, v]) => [k, { type: v.type, dims: v.dims, data: v.data }])) }),
  };
}
