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

/**
 * Veicolo «intero» (per riconoscerlo e imparare le sue immagini): non tagliato dal bordo dell'immagine e abbastanza
 * grande. I pezzi (un'auto che entra nel campo, una parte lontana e minuscola) darebbero tanti riconoscimenti piccoli e
 * inutilizzabili. Gli eventi si segnalano comunque anche per i veicoli parziali.
 */
export const WHOLE_MIN_SHARE = 0.01; // almeno l'1% dell'immagine
export const isWholeVehicle = (o, size) => !touchesEdge(o, size) && share(o, size) >= WHOLE_MIN_SHARE;

export function animalVisible(o, size, level) {
  const i = index(level);
  return o.score >= ANIMAL.score[i] && share(o, size) >= ANIMAL.area[i];
}

export const faceVisible = (face, level) => face.w > FACE_PX[index(level)] && (face.score ?? 1) >= FACE_SCORE[index(level)];

const ANIMALS = new Set(['cat', 'dog', 'bird', 'horse', 'sheep', 'cow']);
const inter = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Toglie i «animali» che in realtà sono una persona: il riquadro dell'animale coincide con quello di una persona
 * (IoU alta) oppure sta quasi tutto dentro, e la persona è almeno altrettanto sicura. Una persona che porta in
 * braccio un cane (riquadro piccolo, dentro quello della persona, ma più sicuro del cane) si distingue solo se il
 * cane ha un punteggio più alto: in quel caso resta.
 */
export function dropPeopleAsAnimals(objects) {
  const people = objects.filter((o) => o.cls === 'person' && o.score >= 0.3);
  if (!people.length) return objects;
  return objects.filter((a) => {
    if (!ANIMALS.has(a.cls)) return true;
    const area = a.w * a.h;
    return !people.some((p) => {
      const i = inter(a, p);
      const iou = i / (area + p.w * p.h - i || 1);
      return iou >= 0.5 || (i / (area || 1) >= 0.8 && p.score >= a.score);
    });
  });
}
