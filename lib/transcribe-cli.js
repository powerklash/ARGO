// Trascrive l'audio di un evento in un processo a parte (il modello occupa la CPU per decine di secondi).
// Uso: node lib/transcribe-cli.js <idEvento>
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db.js';
import { getSettings } from './settings.js';
import * as transcribe from './transcribe.js';

try {
  const e = db.getEvent(Number(process.argv[2]));
  const cfg = getSettings().transcription;
  if (e?.clip && (cfg.enabled || process.env.ARGO_TRANSCRIBE_FORCE === '1')) {
    // L'originale può essere già in archivio (non più qui): allora si usa l'anteprima leggera, che ha lo stesso audio.
    const file = [e.clip, e.preview].filter(Boolean).map((r) => path.join(db.EVENTS_DIR, r)).find((f) => fs.existsSync(f));
    if (file) {
      const samples = await transcribe.readAudio(file);
      let result = { text: '', lang: cfg.language };
      if (samples.length) {
        const model = await transcribe.loadModel(cfg.model, { threads: Number(process.env.ARGO_ORT_THREADS) || 1 });
        result = await transcribe.transcribeSamples(model, samples, { language: cfg.language });
      }
      // Anche «nessun parlato» si registra (testo vuoto): l'evento non viene ritrascritto a ogni avvio.
      const t = { text: result.text, lang: result.lang, model: cfg.model, at: Date.now() };
      for (let attempt = 0; ; attempt++) { // il database può essere occupato dal server per un attimo: si riprova
        try { db.setTranscript(e.id, t); break; } catch (err) {
          if (attempt >= 5 || !/locked|busy/i.test(err.message)) throw err;
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      }
    }
  }
} catch (err) {
  console.error(`[trascrizione] ${err.message}`);
  process.exitCode = 1;
}
process.exit();
