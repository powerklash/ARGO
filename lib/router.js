// Tabella delle rotte dell'API. Ogni rotta dichiara metodo, percorso e permesso; il permesso lo controlla il server
// (server.js, handleApi) prima di chiamare il gestore, quindi una rotta nuova non può dimenticarlo. Le prova tutte
// test/authz.test.js.
//
// Permessi:
//   public    nessun accesso richiesto (entrata, recupero della password, uscita)
//   session   accesso richiesto, anche con il cambio della password ancora da fare
//   user      accesso completato
//   admin     amministratore
//   view      telecamera :id visibile all'utente (livello 1); senza accesso risulta inesistente (404)
//   control   telecamera :id con il controllo (livello 2)
//   camAdmin  amministratore, telecamera :id esistente
export const PERMS = new Set(['public', 'session', 'user', 'admin', 'view', 'control', 'camAdmin']);
export const CAMERA_PERMS = new Set(['view', 'control', 'camAdmin']);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function createRouter() {
  const routes = [];

  function add(method, pattern, perm, handler) {
    // Errori di programmazione (all'avvio, mai verso l'utente): TypeError, fuori dal controllo delle traduzioni.
    if (!PERMS.has(perm)) throw new TypeError(`Rotta ${method} ${pattern}: permesso sconosciuto "${perm}"`);
    if (CAMERA_PERMS.has(perm) && !pattern.split('/').includes(':id')) throw new TypeError(`Rotta ${method} ${pattern}: il permesso "${perm}" richiede :id (la telecamera)`);
    const keys = [];
    const source = pattern.split('/').map((seg) => (seg.startsWith(':') ? (keys.push(seg.slice(1)), '([^/]+)') : escapeRe(seg))).join('/');
    routes.push({ method, pattern, perm, handler, keys, re: new RegExp(`^${source}$`) });
  }

  /**
   * Prima rotta con lo stesso metodo e percorso: l'ordine di registrazione conta ("order" prima di ":id"). Le barre
   * doppie o finali non contano, come prima. I parametri restano come sono nell'indirizzo (non decodificati).
   */
  function match(method, pathname) {
    const clean = `/${pathname.split('/').filter(Boolean).join('/')}`;
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(clean);
      if (m) return { route: r, params: Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]])) };
    }
    return null;
  }

  return {
    routes,
    match,
    get: (p, perm, h) => add('GET', p, perm, h),
    post: (p, perm, h) => add('POST', p, perm, h),
    put: (p, perm, h) => add('PUT', p, perm, h),
    del: (p, perm, h) => add('DELETE', p, perm, h),
  };
}
