// Che cosa si risponde quando una richiesta lancia un errore. Gli `Error` scritti dall'app (validazioni, motivi dati dai
// dispositivi) arrivano all'utente; i guasti interni (bug, database, file) no: restano nel log e fuori esce un messaggio
// generico, senza percorsi, query o dettagli del server.
const NETWORK = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'ECONNABORTED']);
const BUG_TYPES = [TypeError, ReferenceError, RangeError, SyntaxError, EvalError, URIError];

/** { status, message, code, internal }: `internal` = va scritto nel log con lo stack. */
export function describeError(err) {
  const net = [err?.code, err?.cause?.code].find((c) => NETWORK.has(c));
  if (net) return { status: 502, message: `Il dispositivo o il servizio non risponde (${net})`, code: 'UNREACHABLE', internal: false };
  const system = typeof err?.code === 'string' && (err.code.startsWith('ERR_') || err.syscall || err.path);
  if (!(err instanceof Error) || system || BUG_TYPES.some((t) => err instanceof t)) {
    return { status: 500, message: 'Errore interno: i dettagli sono nel log del server', code: 'INTERNAL', internal: true };
  }
  return { status: 400, message: err.message, internal: false };
}
