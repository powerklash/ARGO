// Pagina a cui tornare dopo l'accesso (?next=): solo pagine di questo sito. Lo decide il parser degli URL, non un
// confronto sul testo: il browser toglie tabulazioni e a capo, quindi "/<tab>/sito.com" diventerebbe "//sito.com",
// cioè un altro sito.
export function safeNext(raw, origin) {
  try {
    const u = new URL(raw || '/', origin);
    if (u.origin !== origin || u.pathname.toLowerCase().startsWith('/login.html')) return '/';
    return u.pathname + u.search + u.hash;
  } catch {
    return '/';
  }
}
