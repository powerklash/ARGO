// Ricerca nelle Impostazioni: filtra le sezioni (fieldset) e le singole voci in base alle parole digitate.

/** Minuscole e senza accenti, così «allarmi» trova «Allarmi» e «reglages» trova «Réglages». */
export const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Parole della ricerca (senza accenti, senza doppioni). */
export const words = (query) => [...new Set(fold(query).split(/\s+/).filter(Boolean))];

/** Vero se ogni parola compare nel testo (già normalizzato con `fold`). */
export const matchesAll = (ws, text) => ws.every((w) => text.includes(w));

// Testo di un nodo senza le <option> dei menu (sarebbero rumore: ogni lingua, ogni telecamera…).
function textOf(node) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('option') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let out = '';
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out += n.nodeValue + ' ';
  return fold(out);
}

// Voci di una sezione: i figli diretti, aprendo i gruppi di caselle (.checks).
function itemsOf(fieldset) {
  const items = [];
  for (const child of fieldset.children) {
    if (child.tagName === 'LEGEND') continue;
    if (child.classList.contains('checks')) items.push(...child.children); else items.push(child);
  }
  return items;
}

/**
 * Applica la ricerca alla finestra: una sezione il cui titolo contiene tutte le parole resta intera; altrimenti restano
 * le voci (titolo della sezione compreso nel confronto) che le contengono. Senza testo mostra tutto.
 * Restituisce quante sezioni restano visibili.
 */
export function applySearch(root, query) {
  const ws = words(query);
  let shown = 0;
  for (const fs of root.querySelectorAll('fieldset')) {
    const items = itemsOf(fs);
    const legend = fs.querySelector(':scope > legend');
    const legendText = legend ? textOf(legend) : '';
    let any = false;
    const wholeSection = !ws.length || matchesAll(ws, legendText);
    for (const item of items) {
      const hit = wholeSection || matchesAll(ws, legendText + ' ' + textOf(item));
      item.classList.toggle('set-hide', !hit);
      any ||= hit;
    }
    // Una sezione senza voci proprie (vuota o ancora in caricamento) si mostra solo se il titolo corrisponde.
    const visible = wholeSection || any;
    fs.classList.toggle('set-hide', !visible);
    if (visible) shown++;
  }
  return shown;
}
