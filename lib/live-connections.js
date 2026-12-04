// Connessioni che restano aperte dopo il controllo d'accesso iniziale: il canale degli eventi (SSE) e i WebSocket del
// video. Il permesso si verifica quando si aprono; questo registro serve a chiuderle quando il permesso sparisce
// (utente disabilitato o eliminato, sessioni revocate, ruolo o telecamere cambiati, uscita) invece di lasciarle
// attive finché il browser non le chiude da solo.
//
// Ogni connessione dichiara a chi appartiene ({ userId, sessionHash }), che cosa è (`kind`: 'events' | 'video') ed
// eventualmente la telecamera (`camId`); `close()` la chiude. Il registro non importa nulla: chi gestisce sessioni e
// permessi (lib/auth.js) chiama le funzioni qui sotto, e un controllo periodico (setValidator) ripulisce comunque le
// connessioni la cui sessione non è più valida (scaduta, cancellata da un altro processo, ecc.).
const conns = new Set();
let validator = null;

/** Registra una connessione. Restituisce la funzione che la toglie dal registro (da chiamare alla sua chiusura). */
export function register({ userId, sessionHash, kind, camId = null, close }) {
  const c = { userId, sessionHash, kind, camId, close };
  conns.add(c);
  return () => conns.delete(c);
}

/** Chiude (e toglie dal registro) le connessioni per cui `pred` è vero. Restituisce quante ne ha chiuse. */
export function closeWhere(pred) {
  let n = 0;
  for (const c of [...conns]) {
    if (!pred(c)) continue;
    conns.delete(c);
    n++;
    try { c.close(); } catch { /* già chiusa */ }
  }
  return n;
}

/** Tutte le connessioni di un utente, tranne quelle della sessione `exceptHash` (es. chi cambia la propria password). */
export const closeUser = (userId, exceptHash = null) => closeWhere((c) => c.userId === userId && c.sessionHash !== exceptHash);
export const closeSession = (sessionHash) => closeWhere((c) => c.sessionHash === sessionHash);
/** I video di un utente: si riaprono da soli e, se la telecamera non è più permessa, il nuovo accesso viene rifiutato. */
export const closeUserVideo = (userId) => closeWhere((c) => c.userId === userId && c.kind === 'video');
export const count = () => conns.size;

/** `fn(conn)` → false se la sessione della connessione non è più valida. Controllata ogni `everyMs`. */
export function setValidator(fn, everyMs = 30_000) {
  validator = fn;
  setInterval(() => closeWhere((c) => { try { return !validator(c); } catch { return false; } }), everyMs).unref();
}
