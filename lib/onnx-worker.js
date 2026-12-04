// I modelli di riconoscimento girano qui, in un thread a parte: un'inferenza occupa la CPU per secondi e, nel thread
// del server, fermava interfaccia, video e allarmi. Il thread principale manda i tensori e riceve i risultati.
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import * as ort from 'onnxruntime-web';

ort.env.wasm.numThreads = workerData.threads;
ort.env.logLevel = 'error';
const sessions = new Map(); // percorso del modello -> InferenceSession

async function session(file) {
  let s = sessions.get(file);
  if (!s) sessions.set(file, (s = await ort.InferenceSession.create(fs.readFileSync(file), workerData.options)));
  return s;
}

let chain = Promise.resolve(); // un'inferenza alla volta
parentPort.on('message', ({ id, file, feeds }) => {
  chain = chain.then(async () => {
    try {
      const s = await session(file);
      if (!feeds) return parentPort.postMessage({ id, result: { inputNames: s.inputNames, outputNames: s.outputNames } });
      const input = Object.fromEntries(Object.entries(feeds).map(([k, v]) => [k, new ort.Tensor(v.type, v.data, v.dims)]));
      const out = await s.run(input);
      const result = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { type: v.type, dims: v.dims, data: v.data.slice() }]));
      // I risultati si cedono al thread principale (nessuna seconda copia): ogni vettore ha il suo buffer.
      return parentPort.postMessage({ id, result }, Object.values(result).map((t) => t.data.buffer));
    } catch (err) {
      return parentPort.postMessage({ id, error: err.message });
    }
  });
});
