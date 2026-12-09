// Notifiche per telecamera: per ogni tipo di evento una telecamera può ereditare le scelte generali dell'app (nessuna voce),
// forzare l'avviso ('on') o spegnerlo ('off'). Per la telecamera «off» comanda sempre, anche se le scelte generali dicono sì;
// «on» avvisa anche se il tipo non è tra quelli scelti nel dispositivo (non salta però le telecamere escluse dal dispositivo,
// i soggetti silenziati né l'interruttore «Avvisi» della telecamera). Incendio e allagamento non si possono spegnere.
export const NOTIFY_KINDS = ['person', 'vehicle', 'pet', 'face', 'package', 'motion', 'visitor'];

/** Ripulisce l'oggetto arrivato dal browser: solo tipi noti con 'on' o 'off'; "eredita" = voce assente. */
export function cleanNotify(input) {
  const out = {};
  if (input && typeof input === 'object') for (const k of NOTIFY_KINDS) if (input[k] === 'on' || input[k] === 'off') out[k] = input[k];
  return out;
}

/** 'on', 'off' oppure null (eredita) per il tipo `kind` sulla telecamera `cam`. */
export const override = (cam, kind) => cam?.notify?.[kind] ?? null;
