// Controlli puri per servire file: percorsi richiesti dal browser e intestazione Range.
import path from 'node:path';

/**
 * Percorso relativo sicuro (con "/") a partire da quello già decodificato dell'URL, oppure null. Il permesso va sempre
 * controllato su QUESTO valore, lo stesso che poi si apre: mai sul testo ricevuto.
 */
export function safeRel(raw) {
  const s = String(raw).replaceAll('\\', '/');
  if (!s || s.includes('\0') || s.startsWith('/') || /^[a-z]:/i.test(s)) return null;
  if (s.split('/').some((seg) => seg === '..' || seg === '.')) return null;
  return path.posix.normalize(s);
}

/**
 * Intestazione Range per un file di `size` byte: null = file intero (assente o non riconosciuta),
 * 'invalid' = fuori dal file (risposta 416), altrimenti { start, end } compresi.
 */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || start >= size || start > end) return 'invalid';
  return { start, end };
}
