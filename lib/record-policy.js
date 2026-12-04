// Quali tipi di evento una telecamera registra. Si esclude per telecamera (cam.skipKinds); incendio e allagamento si
// registrano sempre.
export const SKIPPABLE = ['person', 'vehicle', 'pet', 'package', 'visitor', 'face', 'motion'];

export const cleanSkipKinds = (list) => (Array.isArray(list) ? SKIPPABLE.filter((k) => list.includes(k)) : []);
export const isExcluded = (cam, kind) => !!cam?.skipKinds?.includes(kind);

/**
 * Che fare di un nuovo evento: 'store', 'skip' oppure 'review'. 'review' vale per un movimento escluso che l'analisi
 * dell'immagine può ancora riconoscere come persona, animale o veicolo da registrare (telecamere senza AI, filmati
 * dell'hub): si salva in prova e, se resta di un tipo escluso, si cancella. `canClassify` = l'analisi è possibile e la
 * telecamera non segnala già da sé il tipo.
 */
export function recordDecision(cam, kind, canClassify) {
  if (!isExcluded(cam, kind)) return 'store';
  const wantsOther = ['person', 'vehicle', 'pet'].some((k) => !isExcluded(cam, k));
  return kind === 'motion' && canClassify && wantsOther ? 'review' : 'skip';
}
