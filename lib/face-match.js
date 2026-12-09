// Confronto di un'impronta del volto con le persone note.
//
// Prima si prendeva il singolo campione più simile: un solo campione sbagliato o sfocato di una persona bastava ad
// attirare altri volti. Ora ogni persona ha un punteggio costruito sui suoi due campioni migliori (la media), e il
// candidato vince solo se stacca la seconda persona più simile di un margine; altrimenti il caso è ambiguo.
export const AMBIGUITY_MARGIN = 0.04;

export const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/**
 * `samples`: [{ personId, embedding }] di soggetti della stessa specie. Restituisce
 * { sim, personId, second, ambiguous }: `sim` è il punteggio della persona migliore, `second` quello della seconda.
 * `ambiguous` è vero se anche la seconda supera la soglia e dista meno di AMBIGUITY_MARGIN dalla prima.
 */
export function matchPerson(vec, samples, threshold, similarity = dot) {
  const byPerson = new Map(); // personId -> i due punteggi più alti
  for (const s of samples) {
    if (s.embedding.length !== vec.length) continue;
    const sim = similarity(vec, s.embedding);
    const top = byPerson.get(s.personId);
    if (!top) byPerson.set(s.personId, [sim, -Infinity]);
    else if (sim > top[0]) { top[1] = top[0]; top[0] = sim; } else if (sim > top[1]) top[1] = sim;
  }
  const scores = [];
  for (const [personId, [a, b]] of byPerson) scores.push({ personId, sim: b === -Infinity ? a : (a + b) / 2 });
  scores.sort((x, y) => y.sim - x.sim);
  const best = scores[0] ?? { sim: -1, personId: null };
  const second = scores[1]?.sim ?? -1;
  const ambiguous = best.sim >= threshold && second >= threshold && best.sim - second < AMBIGUITY_MARGIN;
  return { sim: best.sim, personId: best.personId, second, ambiguous };
}
