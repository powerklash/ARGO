// Qualità di un volto trovato: un volto sfocato o di profilo dà un'impronta inaffidabile e, se non somiglia a nessuno,
// creerebbe una «persona nuova» inutile. Funzioni pure, provate in test/face-quality.test.js.

/** Rotazione laterale: scostamento del naso dal centro degli occhi, in distanze fra gli occhi (0 = di fronte). `pts`: occhi sx/dx, naso, bocca. */
export function yaw(pts) {
  const [e0, e1, nose] = pts;
  const eyes = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
  if (!eyes) return Infinity;
  return Math.abs(nose[0] - (e0[0] + e1[0]) / 2) / eyes;
}

/** Nitidezza: varianza del laplaciano sulla luminosità del volto allineato (3 piani RGB, `side`×`side`, 0..255). */
export function sharpness(aligned, side = 112) {
  const plane = side * side;
  const g = new Float32Array(plane);
  for (let i = 0; i < plane; i++) g[i] = 0.299 * aligned[i] + 0.587 * aligned[plane + i] + 0.114 * aligned[2 * plane + i];
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < side - 1; y++) {
    for (let x = 1; x < side - 1; x++) {
      const i = y * side + x;
      const l = g[i - 1] + g[i + 1] + g[i - side] + g[i + side] - 4 * g[i];
      sum += l; sum2 += l * l; n++;
    }
  }
  const mean = sum / n;
  return sum2 / n - mean * mean;
}

export const MAX_YAW = 0.35;   // oltre, il volto non è di fronte (≈ 25-30° o più): per identificare servono solo volti frontali
export const MIN_SHARPNESS = 20;
export const MIN_FACE_SCORE = 0.8; // sicurezza del rilevatore di volti: sotto, spesso non è un volto vero (o è mezzo volto)

/**
 * Il volto è abbastanza di fronte, nitido e sicuro per identificare una persona? Restituisce { ok, yaw, sharp, reason }.
 * `score` (facoltativo) è la sicurezza del rilevatore. Un volto che non passa non si assegna a nessuna persona e non ne
 * crea una: l'evento resta trovabile dalla ricerca generale (persona, vestiti, ecc.), ma non entra nel riconoscimento.
 */
export function faceQuality(pts, aligned, score = 1) {
  const y = yaw(pts);
  const s = sharpness(aligned);
  const reason = y > MAX_YAW ? 'profile' : s < MIN_SHARPNESS ? 'blurry' : score < MIN_FACE_SCORE ? 'unsure' : null;
  return { ok: !reason, yaw: +y.toFixed(2), sharp: +s.toFixed(1), reason };
}
