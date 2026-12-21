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
// Animali e veicoli: stessa idea, ma le somiglianze sono molto più alte (soglie 0.82 e 0.85), quindi si accetta meno sotto soglia.
export const AUTO_RELAX_OBJECT = 0.03;
/** Animali e veicoli: `m` = { sim, personId, auto, rivalSim }; si assegna da soli se la persona ha l'opzione e nessun'altra con nome è quasi altrettanto simile. */
export const objectAutoAccepts = (m, threshold) => !!m.auto && m.personId != null && m.sim >= threshold - AUTO_RELAX_OBJECT
  && !((m.rivalSim ?? -1) >= threshold - AUTO_RELAX_OBJECT && m.sim - m.rivalSim < AMBIGUITY_MARGIN);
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

// --- Controllo dei volti: profilo medio «pulito» -------------------------------------------------------------------
export const CORE_MIN_SIM = 0.25;     // un volto sotto questa somiglianza col profilo medio non entra nel nucleo della persona
export const CENTROID_MARGIN = 0.03;  // un volto è «other» se il nucleo di un'altra persona gli somiglia di più del proprio di questo margine
export const CENTROID_ISOLATED = 0.2; // sotto questa somiglianza col proprio nucleo il volto non è di quella persona

const unit = (c) => { const n = Math.sqrt(dot(c, c)) || 1; return c.map((x) => x / n); };
const addTo = (acc, v, k = 1) => { for (let i = 0; i < acc.length; i++) acc[i] += k * v[i]; };

/**
 * Nucleo di una persona: il profilo medio dei volti, ricalcolato più volte dopo aver tolto quelli lontani, così i volti
 * sbagliati (anche tanti, se si somigliano fra loro) non spostano la media. Ritorna { sum, ids } (somma dei vettori del nucleo).
 */
export function personCore(faces, rounds = 4) {
  const dim = faces[0].embedding.length;
  let keep = faces;
  for (let r = 0; r < rounds; r++) {
    const sum = new Float32Array(dim);
    for (const f of keep) addTo(sum, f.embedding);
    const c = unit(sum);
    const sims = faces.map((f) => dot(f.embedding, c));
    const cut = Math.max(CORE_MIN_SIM, [...sims].sort((a, b) => a - b)[sims.length >> 1] - 0.2); // anche rispetto alla somiglianza tipica
    const next = faces.filter((f, i) => sims[i] >= cut);
    if (next.length < 3) break;
    if (next.length === keep.length && next.every((f, i) => f === keep[i])) break;
    keep = next;
  }
  const sum = new Float32Array(dim);
  for (const f of keep) addTo(sum, f.embedding);
  return { sum, ids: new Set(keep.map((f) => f.id)), size: keep.length };
}

/** Somiglianza di un volto col nucleo di una persona (togliendo il volto stesso se ne fa parte). */
export const coreSim = (f, core) => {
  const s = Float32Array.from(core.sum);
  if (core.ids.has(f.id)) addTo(s, f.embedding, -1);
  return dot(f.embedding, unit(s));
};

// --- Controllo dei profili a maggioranza -----------------------------------------------------------------------------
const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };

/**
 * Di ogni immagine di un profilo guarda se somiglia alla maggioranza delle altre dello stesso profilo (mediana, quindi
 * poche immagini sbagliate non spostano il giudizio) o a un altro profilo. `items` = [{ id, personId, embedding }] della
 * stessa specie, `sim(a, b)` la somiglianza. Restituisce [{ id, personId, reason, to }]:
 *  - «other»: la mediana verso un altro profilo supera quella verso il proprio di almeno `margin`; `to` = quel profilo se la
 *    somiglianza raggiunge `floor`, altrimenti null (da riconoscere);
 *  - «isolated»: sotto `isolatedBelow` verso il proprio profilo e nessun altro migliore; `to` = null.
 * Servono almeno `minOwn` altre immagini nel profilo e `minOther` immagini nell'altro.
 */
export function profileOutliers(items, sim, { margin = 0.03, floor = 0, isolatedBelow = -1, minOwn = 3, minOther = 3 } = {}) {
  const by = new Map();
  for (const f of items) (by.get(f.personId) ?? by.set(f.personId, []).get(f.personId)).push(f);
  const out = [];
  for (const [pid, list] of by) {
    if (list.length - 1 < minOwn) continue;
    for (const f of list) {
      const own = median(list.filter((x) => x !== f).map((x) => sim(f.embedding, x.embedding)));
      let best = { s: -Infinity, pid: null };
      for (const [qid, other] of by) {
        if (qid === pid || other.length < minOther) continue;
        const s = median(other.map((x) => sim(f.embedding, x.embedding)));
        if (s > best.s) best = { s, pid: qid };
      }
      if (best.pid != null && best.s > own + margin) out.push({ id: f.id, personId: pid, reason: 'other', to: best.s >= floor ? best.pid : null });
      else if (own < isolatedBelow) out.push({ id: f.id, personId: pid, reason: 'isolated', to: null });
    }
  }
  return out;
}
