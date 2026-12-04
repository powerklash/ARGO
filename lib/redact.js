// Oscura i dati privati di un testo destinato a essere pubblicato (bug report): indirizzi, credenziali, chiavi,
// seriali, e i nomi di telecamere, persone e utenti. Meglio togliere troppo che troppo poco.
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const KEEP_IP = new Set(['127.0.0.1', '0.0.0.0', '255.255.255.255']);

/** `known`: [[valore, sostituto]] — valori che solo l'installazione conosce (nomi, host, password…). */
export function makeRedactor(known = []) {
  const subs = new Map();
  for (const [value, label] of known) {
    const v = String(value ?? '').trim();
    if (v.length >= 3 && !KEEP_IP.has(v)) subs.set(v.toLowerCase(), label);
  }
  // Prima i valori più lunghi, in un solo passaggio: un nome contenuto in un altro non lascia pezzi scoperti.
  const values = [...subs.keys()].sort((a, b) => b.length - a.length).map(escape);
  const knownRe = values.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${values.join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  const ips = new Map();
  const ip = (v) => {
    if (KEEP_IP.has(v)) return v;
    if (!ips.has(v)) ips.set(v, `<ip${ips.size + 1}>`);
    return ips.get(v);
  };

  return (input) => {
    let s = String(input);
    // indirizzi con credenziali e nomi di host dentro gli URL
    s = s.replace(/\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/"']*@)?([^\s/:?#"'<]+)/gi, (m, scheme, host) =>
      scheme + (KEEP_IP.has(host) || host === 'localhost' ? host : /^\d+\.\d+\.\d+\.\d+$/.test(host) ? ip(host) : '<host>'));
    s = s.replace(/\b(password|passwd|pwd|token|secret|apikey|api_key|authorization|cookie)\b(["']?\s*[=:]\s*(?:bearer\s+)?)("[^"]*"|'[^']*'|[^\s&,;]+)/gi, '$1$2<redacted>');
    s = s.replace(/([?&](?:user|username|u|p|key|auth|sig)=)[^\s&"']+/gi, '$1<redacted>');
    // testo delle notifiche Eufy: può contenere nomi
    s = s.replace(/(\[eufy-push\] «[^»]*»: ).*?( \(evento|$)/g, '$1<text>$2');
    if (knownRe) s = s.replace(knownRe, (m) => subs.get(m.toLowerCase()) ?? '<redacted>');
    s = s.replace(/«(?!camera-|subject-|user-)[^»]*»/g, '«<name>»');
    s = s.replace(/\b(amministratore|da) "(?!user-)[^"]*"/g, '$1 "<user>"');
    s = s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>');
    s = s.replace(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, '<mac>');
    s = s.replace(/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b|\b(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?/gi, '<ipv6>');
    s = s.replace(/(?<![\d.]|(?:Chrome|Safari|Firefox|Edg|OPR)\/)(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g, ip);
    s = s.replace(/\b[A-Z]{4,8}-\d{6}-[A-Z]{5}\b/g, '<p2p-id>');
    s = s.replace(/\bT\d[0-9A-Z]{12,}\b/g, '<serial>');
    s = s.replace(/\b(?=[0-9A-Z]*\d)(?=[0-9A-Z]*[A-Z])[0-9A-Z]{15,}\b/g, '<serial>');
    s = s.replace(/(?<![\w+=-])(?=[\w+=-]*\d)[A-Za-z0-9_+=-]{24,}(?![\w+=-])/g, '<token>');
    s = s.replace(/([\\/]+(?:Users|home)[\\/]+)[^\\/\s"']+/gi, '$1<user>'); // anche con le barre raddoppiate
    return s;
  };
}
