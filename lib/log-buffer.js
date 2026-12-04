// Ultime righe di log tenute in memoria per il bug report (il servizio non può leggere il journal di sistema).
// Va importato per primo da server.js: da quel momento anche console.log/warn/error finiscono qui.
const MAX = 1500;
const lines = []; // { first, last, level, text, key, n }

// Le righe che si ripetono (cambiano solo orari, porte e numeri) si contano invece di spingere fuori il resto.
const keyOf = (text) => text.replace(/\d+/g, '#');
const RECENT = 12;

// Chi vuole sapere degli errori man mano che arrivano (lib/alerts.js): riceve il testo di ogni riga d'errore.
const errorListeners = new Set();
export const onError = (fn) => errorListeners.add(fn);

export function add(level, chunk) {
  for (const raw of String(chunk).split(/\r?\n/)) {
    const text = raw.trimEnd().slice(0, 600);
    if (!text) continue;
    const key = level + keyOf(text);
    const now = Date.now();
    const same = lines.slice(-RECENT).find((l) => l.key === key);
    if (same) { same.n++; same.last = now; same.text = text; continue; }
    lines.push({ first: now, last: now, level, text, key, n: 1 });
    if (lines.length > MAX) lines.shift();
    if (level === 'E') for (const fn of errorListeners) { try { fn(text); } catch { /* un ascoltatore non deve bloccare i log */ } }
  }
}

export const dump = () => lines.map((l) => `${new Date(l.first).toISOString()} ${l.level} ${l.text}${l.n > 1 ? `  (×${l.n}, last ${new Date(l.last).toISOString()})` : ''}`);

for (const [method, level] of [['log', 'I'], ['warn', 'W'], ['error', 'E']]) {
  const original = console[method].bind(console);
  console[method] = (...args) => {
    original(...args);
    add(level, args.map((a) => (a instanceof Error ? a.stack || a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };
}
