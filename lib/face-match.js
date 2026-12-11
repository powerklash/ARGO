// Confronto di un'impronta del volto con le persone note.
//
// Prima si prendeva il singolo campione più simile: un solo campione sbagliato o sfocato di una persona bastava ad
// attirare altri volti. Ora ogni persona ha un punteggio costruito sui suoi due campioni migliori (la media), e il
// candidato vince solo se stacca di un margine la seconda persona più simile *con un nome*; altrimenti il caso è
// ambiguo. Le persone ancora senza nome non contano per l'ambiguità: spesso sono la stessa persona divisa in più
// soggetti, e trattarle come rivali metteva fra i suggerimenti troppi volti.
export const AMBIGUITY_MARGIN = 0.03;

// Auto riconoscimento (opzione per singola persona): chi è stato confermato con abbastanza immagini può ricevere da solo
// anche i volti un po' sotto la soglia di somiglianza, che altrimenti restano «Somiglia a X, è lo stesso?».
// Il punteggio di una persona è la media dei suoi due campioni migliori, quindi 2 sono il minimo tecnico; ma due
// immagini coprono una sola posa e una sola luce. Con 8 (di solito giorno e notte, frontale e tre quarti) la media dei
// due migliori è stabile e la persona ha già visto più condizioni. Il controllo sta nel server, non solo nella pagina.
export const MIN_AUTO_SAMPLES = 8;
// Quanto sotto la soglia si accetta (0.363 -> 0.323). I suggerimenti arrivano fino a 0.14 sotto: qui solo il tratto
// più vicino, e sempre con il margine di 0.03 sulle altre persone con nome.
export const AUTO_RELAX = 0.04;
/** Vero se il confronto `m` (da matchPerson) va assegnato da solo a una persona con auto riconoscimento. */
export const autoAccepts = (m, threshold) => !!m.auto && !m.ambiguous && m.personId != null && m.sim >= threshold - AUTO_RELAX;

// Apprendimento: un volto che supera la soglia solo di poco lega l'evento alla persona ma NON diventa un campione.
// Senza questo margine una persona con volti eterogenei (es. «Corriere», in cui passano persone diverse) ha campioni
// che coprono una zona ampia, attira altri volti, che diventano campioni e la allargano ancora: la deriva che riempie
// la scheda di immagini mai scelte. Il margine vale solo per le persone con nome (quelle senza nome devono poter
// crescere per formare un gruppo). Il valore è prudente: da tarare con tools/face-check.mjs sui dati reali.
export const SAMPLE_MARGIN = 0.08;
/** Un volto riconosciuto con somiglianza `sim` su una persona con nome (`named`) diventa un nuovo campione? */
export const learnsSample = (sim, threshold, named) => !named || sim >= threshold + SAMPLE_MARGIN;

export const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/**
 * `samples`: [{ personId, embedding }] di soggetti della stessa specie. Restituisce
 * { sim, personId, second, ambiguous, auto }: `sim` è il punteggio della persona migliore, `second` quello della rivale.
 * `ambiguous` è vero se anche la rivale supera la soglia e dista meno del margine dalla prima. Ogni campione può
 * avere `named` (la sua persona ha un nome).
 */
export function matchPerson(vec, samples, threshold, similarity = dot, { margin = AMBIGUITY_MARGIN, namedOnly = true } = {}) {
  const byPerson = new Map(); // personId -> i due punteggi più alti
  for (const s of samples) {
    if (s.embedding.length !== vec.length) continue;
    const sim = similarity(vec, s.embedding);
    const top = byPerson.get(s.personId);
    if (!top) byPerson.set(s.personId, [sim, -Infinity, !!s.named, !!s.auto]);
    else if (sim > top[0]) { top[1] = top[0]; top[0] = sim; } else if (sim > top[1]) top[1] = sim;
  }
  const scores = [];
  for (const [personId, [a, b, named, auto]] of byPerson) scores.push({ personId, named, auto, sim: b === -Infinity ? a : (a + b) / 2 });
  scores.sort((x, y) => y.sim - x.sim);
  const best = scores[0] ?? { sim: -1, personId: null };
  const rival = scores.slice(1).find((x) => !namedOnly || x.named);
  const second = rival?.sim ?? -1;
  // Con l'auto riconoscimento anche la rivale conta da poco sotto la soglia: la stessa tolleranza della miglior persona.
  const floor = best.auto ? threshold - AUTO_RELAX : threshold;
  const ambiguous = best.sim >= floor && second >= floor && best.sim - second < margin;
  return { sim: best.sim, personId: best.personId, second, ambiguous, auto: !!best.auto, named: !!best.named };
}
