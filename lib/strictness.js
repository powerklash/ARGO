// Quanto un soggetto deve vedersi bene per essere riconosciuto (livello 1 = prende tutto … 5 = solo se evidente).
//
// Il modello dice cosa vede, non quanta parte del soggetto è in vista: per scartare i pezzi (una ruota presa per
// un'auto) si combinano la sicurezza del rilevamento, la grandezza nell'immagine e, per i veicoli, il taglio sul bordo.
const VEHICLE = { score: [0.45, 0.55, 0.62, 0.7, 0.8], area: [0, 0.004, 0.01, 0.02, 0.04] };
const ANIMAL = { score: [0.4, 0.45, 0.55, 0.65, 0.75], area: [0, 0.0015, 0.004, 0.01, 0.025] };
const FACE_PX = [18, 28, 40, 56, 72];
const FACE_SCORE = [0, 0, 0.8, 0.85, 0.9];

const index = (level) => Math.max(1, Math.min(5, Math.round(Number(level)) || 1)) - 1;
const share = (o, size) => (o.w * o.h) / (size.w * size.h);
const touchesEdge = (o, size) => {
  const m = size.w * 0.01;
  return o.x <= m || o.y <= m || o.x + o.w >= size.w - m || o.y + o.h >= size.h - m;
};

export function vehicleVisible(o, size, level) {
  const i = index(level);
  if (o.score < VEHICLE.score[i] || share(o, size) < VEHICLE.area[i]) return false;
  // Tagliato dal bordo: dal livello 3 deve restarne un pezzo grande e allungato (un'auto intera non è quasi quadrata
  // come una ruota); al livello 5 non deve toccare il bordo.
  if (i < 2 || !touchesEdge(o, size) || o.cls === 'motorcycle' || o.cls === 'bicycle') return true;
  if (i === 4) return false;
  return share(o, size) >= VEHICLE.area[i] * 3 && o.w / o.h >= (i === 2 ? 1.15 : 1.35);
}

export function animalVisible(o, size, level) {
  const i = index(level);
  return o.score >= ANIMAL.score[i] && share(o, size) >= ANIMAL.area[i];
}

export const faceVisible = (face, level) => face.w > FACE_PX[index(level)] && (face.score ?? 1) >= FACE_SCORE[index(level)];
