// Cosa di un evento può vedere chi non è amministratore: solo i campi elencati qui. Nomi, volti e identificativi di
// persone, animali e veicoli restano fuori, sia dalle API sia dal canale in tempo reale. Un campo nuovo è nascosto
// finché non lo si aggiunge di proposito.
const FIELDS = ['id', 'ts', 'camId', 'camName', 'kind', 'snapshot', 'clip', 'preview', 'tracks', 'vehicleType', 'vehicleColor', 'plate', 'archived', 'bytes'];
const META = ['source', 'hubName', 'hubLinked', 'test'];

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));

/** Vale anche per un aggiornamento parziale (solo i campi cambiati). */
export function publicEvent(e) {
  if (!e) return e;
  const out = pick(e, FIELDS);
  if (e.meta) out.meta = pick(e.meta, META);
  if ('subjects' in e) out.subjects = [];
  return out;
}
