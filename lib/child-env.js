// Ambiente dei programmi di terzi che Argo avvia (go2rtc, ffmpeg, ffprobe, smbclient): sono i più esposti (leggono
// flussi e file dalla rete), quindi non ricevono i segreti di Argo. Il codice di Argo avviato come processo figlio
// (strumenti Eufy, riquadri dei filmati) continua a usare process.env, perché la chiave dei segreti gli serve.
const SECRET_VARS = ['CAMAPP_SECRET_KEY', 'CAMAPP_KEY_FILE', 'ADMIN_PASSWORD'];

/** Copia dell'ambiente senza la chiave dei segreti e la password iniziale; `extra` aggiunge variabili (es. PASSWD per smbclient). */
export function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of SECRET_VARS) delete env[k];
  return { ...env, ...extra };
}
