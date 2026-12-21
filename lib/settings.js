// Impostazioni dell'app (data/settings.json). La lingua e i dispositivi audio sono
// preferenze del singolo browser e stanno in localStorage, non qui.
import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './paths.js';
import { parseOrigins } from './embed.js';

const FILE = path.join(DATA, 'settings.json');

export const EVENT_KINDS = ['person', 'vehicle', 'pet', 'face', 'package', 'motion', 'visitor', 'fire', 'flood'];
export const TRANSCRIBE_LANGUAGES = ['auto', 'it', 'en', 'fr', 'de', 'es', 'pt', 'nl']; // auto = la riconosce il modello
export const TRANSCRIBE_MODELS = ['base', 'small'];
export const HAZARD_KINDS = ['fire', 'flood'];
const FLASH_KINDS = ['person', 'vehicle', 'pet', 'face', 'package', 'motion'];
// Allarmi di sistema (lib/alerts.js): spazio dell'host e dell'archivio, telecamera offline o di nuovo in linea, batteria
// scarica, archivio non raggiungibile, copia di sicurezza fallita o vecchia, certificato in scadenza, errori generici.
export const ALERT_TYPES = ['disk-host', 'disk-archive', 'cam-offline', 'cam-online', 'battery-low', 'archive-down', 'backup', 'cert', 'error'];

const DEFAULTS = {
  wakeLimit: 60, // secondi di sveglia per le telecamere a batteria (0 = nessun limite)
  flash: { kinds: ['person'], motionFallback: true },
  events: { enabled: true, snapshot: true, clipSeconds: 10, retentionDays: 30, cooldown: 20 },
  doorbell: { popup: true, notify: true, chime: true, autoCloseSeconds: 90 },
  recognition: { faces: false, vehicles: false, pets: false, vehicleIds: false, suggest: true, boxes: true, faceThreshold: 0.363, petThreshold: 0.82, vehicleThreshold: 0.85, faceStrict: 2, petStrict: 2, vehicleStrict: 3 },
  // Allerta incendio / allagamento: per telecamera (cams[idTelecamera] = { fire, flood }); sensibilità 1 (bassa) - 3 (alta).
  hazard: { cams: {}, sensitivity: 2 },
  alerts: { enabled: true, kinds: [...ALERT_TYPES], diskMinFreeGb: 5, diskMinFreePct: 3, offlineAfterSec: 90, batteryPct: 20 },
  // Trascrizione dell'audio dei filmati degli eventi (lib/transcribe.js), in locale: lingua (auto = riconosciuta dal modello) e modello.
  transcription: { enabled: false, language: 'it', model: 'base' },
  updates: { check: true }, // controllo serale dell'ultima versione su GitHub (solo avviso: l'aggiornamento lo conferma l'amministratore)
  embed: { origins: [] }, // siti che possono mostrare Argo in un riquadro (es. Home Assistant); vuoto = nessuno
  donated: false, // l'amministratore ha confermato di aver donato: il pulsante in alto non si mostra più
};

const num = (v, min, max, def) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : def;
};
const bool = (v, def) => (typeof v === 'boolean' ? v : def);

function sanitizeHazardCams(input, base) {
  if (!input || typeof input !== 'object') return base;
  const out = {};
  for (const [id, v] of Object.entries(input)) {
    if (!/^[\w-]{1,64}$/.test(id) || !v || typeof v !== 'object') continue;
    const e = { fire: v.fire === true, flood: v.flood === true };
    if (e.fire || e.flood) out[id] = e;
  }
  return out;
}

/** Valida un oggetto di impostazioni (anche parziale) e lo completa con i valori correnti. */
function sanitize(input, base) {
  const i = input || {};
  const b = base;
  return {
    wakeLimit: num(i.wakeLimit, 0, 3600, b.wakeLimit),
    flash: {
      kinds: Array.isArray(i.flash?.kinds) ? i.flash.kinds.filter((k) => FLASH_KINDS.includes(k)) : b.flash.kinds,
      motionFallback: bool(i.flash?.motionFallback, b.flash.motionFallback),
    },
    events: {
      enabled: bool(i.events?.enabled, b.events.enabled),
      snapshot: bool(i.events?.snapshot, b.events.snapshot),
      clipSeconds: num(i.events?.clipSeconds, 0, 120, b.events.clipSeconds),
      retentionDays: num(i.events?.retentionDays, 0, 3650, b.events.retentionDays),
      cooldown: num(i.events?.cooldown, 0, 600, b.events.cooldown),
    },
    doorbell: {
      popup: bool(i.doorbell?.popup, b.doorbell.popup),
      notify: bool(i.doorbell?.notify, b.doorbell.notify),
      chime: bool(i.doorbell?.chime, b.doorbell.chime),
      autoCloseSeconds: num(i.doorbell?.autoCloseSeconds, 0, 3600, b.doorbell.autoCloseSeconds),
    },
    recognition: {
      faces: bool(i.recognition?.faces, b.recognition.faces),
      vehicles: bool(i.recognition?.vehicles, b.recognition.vehicles),
      pets: bool(i.recognition?.pets, b.recognition.pets),
      faceThreshold: Math.max(0.1, Math.min(0.9, Number(i.recognition?.faceThreshold) || b.recognition.faceThreshold)),
      petThreshold: Math.max(0.5, Math.min(0.97, Number(i.recognition?.petThreshold) || b.recognition.petThreshold)),
      vehicleIds: bool(i.recognition?.vehicleIds, b.recognition.vehicleIds),
      suggest: bool(i.recognition?.suggest, b.recognition.suggest),
      boxes: bool(i.recognition?.boxes, b.recognition.boxes),
      vehicleThreshold: Math.max(0.5, Math.min(0.99, Number(i.recognition?.vehicleThreshold) || b.recognition.vehicleThreshold)),
      // Quanto il soggetto deve vedersi bene per essere riconosciuto (lib/strictness.js).
      faceStrict: num(i.recognition?.faceStrict, 1, 5, b.recognition.faceStrict),
      petStrict: num(i.recognition?.petStrict, 1, 5, b.recognition.petStrict),
      vehicleStrict: num(i.recognition?.vehicleStrict, 1, 5, b.recognition.vehicleStrict),
    },
    alerts: {
      enabled: bool(i.alerts?.enabled, b.alerts.enabled),
      kinds: Array.isArray(i.alerts?.kinds) ? ALERT_TYPES.filter((k) => i.alerts.kinds.includes(k)) : b.alerts.kinds,
      diskMinFreeGb: num(i.alerts?.diskMinFreeGb, 0, 100000, b.alerts.diskMinFreeGb),
      diskMinFreePct: num(i.alerts?.diskMinFreePct, 0, 90, b.alerts.diskMinFreePct),
      offlineAfterSec: num(i.alerts?.offlineAfterSec, 30, 3600, b.alerts.offlineAfterSec),
      batteryPct: num(i.alerts?.batteryPct, 1, 90, b.alerts.batteryPct),
    },
    transcription: {
      enabled: bool(i.transcription?.enabled, b.transcription.enabled),
      language: TRANSCRIBE_LANGUAGES.includes(i.transcription?.language) ? i.transcription.language : b.transcription.language,
      model: TRANSCRIBE_MODELS.includes(i.transcription?.model) ? i.transcription.model : b.transcription.model,
    },
    updates: { check: bool(i.updates?.check, b.updates.check) },
    donated: bool(i.donated, b.donated),
    embed: { origins: Array.isArray(i.embed?.origins) ? parseOrigins(i.embed.origins).origins : b.embed.origins },
    hazard: {
      cams: sanitizeHazardCams(i.hazard?.cams, b.hazard.cams),
      sensitivity: num(i.hazard?.sensitivity, 1, 3, b.hazard.sensitivity),
    },
  };
}

let current = structuredClone(DEFAULTS);
try {
  current = sanitize(JSON.parse(fs.readFileSync(FILE, 'utf8')), DEFAULTS);
} catch (err) {
  // Primo avvio: valori predefiniti. Un file presente ma illeggibile va segnalato, non ignorato.
  if (err.code !== 'ENOENT') console.error(`[impostazioni] settings.json non leggibile, si usano i valori predefiniti: ${err.message}`);
}

const listeners = new Set();
export const getSettings = () => current;
export const onSettings = (fn) => listeners.add(fn);

export function updateSettings(patch) {
  current = sanitize(patch, current);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(current, null, 2));
  for (const fn of listeners) fn(current);
  return current;
}
