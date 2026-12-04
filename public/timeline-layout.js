// Disposizione dei filmati sulla timeline (senza DOM, così si prova da sola): una traccia per telecamera e, quando due
// filmati della stessa telecamera si sovrappongono, righe in più perché restino distinti.

/**
 * `clips`: [{ camId, camName, ts, dur }] (ts in ms, dur in secondi), in qualunque ordine.
 * `minMs`: durata minima occupata a video (un filmato corto ha comunque una larghezza visibile).
 * Restituisce [{ camId, camName, rows: [[clip, …], …] }] ordinate per nome.
 */
export function layoutTracks(clips, minMs = 0) {
  const byCam = new Map();
  for (const c of [...clips].sort((a, b) => a.ts - b.ts)) {
    let track = byCam.get(c.camId);
    if (!track) byCam.set(c.camId, (track = { camId: c.camId, camName: c.camName, rows: [], ends: [] }));
    let row = track.ends.findIndex((end) => end <= c.ts);
    if (row < 0) row = track.rows.push([]) - 1;
    track.rows[row].push(c);
    track.ends[row] = c.ts + Math.max(c.dur * 1000, minMs);
  }
  return [...byCam.values()].map(({ ends, ...t }) => t).sort((a, b) => a.camName.localeCompare(b.camName)); // eslint-disable-line no-unused-vars
}

const STEPS = [1, 5, 10, 30, 60, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800].map((s) => s * 1000);

/** Passo delle tacche (ms) perché distino almeno `minPx` pixel, con `pxPerMs` pixel per millisecondo. */
export const tickStep = (pxPerMs, minPx = 90) => STEPS.find((s) => s * pxPerMs >= minPx) || STEPS.at(-1);

/** Istanti delle tacche tra `from` e `to`, allineati all'ora locale. */
export function ticks(from, to, step) {
  const offset = new Date(from).getTimezoneOffset() * 60_000;
  const out = [];
  for (let t = Math.ceil((from - offset) / step) * step + offset; t <= to; t += step) out.push(t);
  return out;
}

// ---------- riproduzione a orologio ----------
export const endOf = (c) => c.ts + c.dur * 1000;

/** Filmati in corso all'istante `t`, uno per telecamera (il più recente se si sovrappongono), in ordine di inizio. */
export function activeAt(clips, t) {
  const byCam = new Map();
  for (const c of clips) if (c.ts <= t && t < endOf(c) && !(byCam.get(c.camId)?.ts > c.ts)) byCam.set(c.camId, c);
  return [...byCam.values()].sort((a, b) => a.ts - b.ts);
}

/** Per saltare i vuoti: il prossimo inizio dopo `t`, oppure null. */
export const nextStart = (clips, t) => clips.reduce((best, c) => (c.ts > t && (best === null || c.ts < best) ? c.ts : best), null);
