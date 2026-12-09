// Confronto di un'impronta del volto con le persone note.
//
// Prima si prendeva il singolo campione più simile: un solo campione sbagliato o sfocato di una persona bastava ad
// attirare altri volti. Ora ogni persona ha un punteggio costruito sui suoi due campioni migliori (la media), e il
// candidato vince solo se stacca di un margine la seconda persona più simile *con un nome*; altrimenti il caso è
// ambiguo. Le persone ancora senza nome non contano per l'ambiguità: spesso sono la stessa persona divisa in più
// soggetti, e trattarle come rivali metteva fra i suggerimenti troppi volti.
export const AMBIGUITY_MARGIN = 0.03;

export const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/**
 * `samples`: [{ personId, embedding }] di soggetti della stessa specie. Restituisce
 * { sim, personId, second, ambiguous }: `sim` è il punteggio della persona migliore, `second` quello della rivale.
 * `ambiguous` è vero se anche la rivale supera la soglia e dista meno del margine dalla prima. Ogni campione può
 * avere `named` (la sua persona ha un nome).
 */
export function matchPerson(vec, samples, threshold, similarity = dot, { margin = AMBIGUITY_MARGIN, namedOnly = true } = {}) {
  const byPerson = new Map(); // personId -> i due punteggi più alti
  for (const s of samples) {
    if (s.embedding.length !== vec.length) continue;
    const sim = similarity(vec, s.embedding);
    const top = byPerson.get(s.personId);
    if (!top) byPerson.set(s.personId, [sim, -Infinity, !!s.named]);
    else if (sim > top[0]) { top[1] = top[0]; top[0] = sim; } else if (sim > top[1]) top[1] = sim;
  }
  const scores = [];
  for (const [personId, [a, b, named]] of byPerson) scores.push({ personId, named, sim: b === -Infinity ? a : (a + b) / 2 });
  scores.sort((x, y) => y.sim - x.sim);
  const best = scores[0] ?? { sim: -1, personId: null };
  const rival = scores.slice(1).find((x) => !namedOnly || x.named);
  const second = rival?.sim ?? -1;
  const ambiguous = best.sim >= threshold && second >= threshold && best.sim - second < margin;
  return { sim: best.sim, personId: best.personId, second, ambiguous };
}
