// Impostazioni di rete (indirizzo IP) cambiabili dall'amministrazione. Regole di convalida condivise dal server (che riceve
// la richiesta dall'interfaccia) e da deploy/argo-netconfig-helper.mjs (che gira come root e le riapplica prima di toccare
// la rete): chi scrive la richiesta non è fidato, quindi la convalida vale due volte.
//
// Solo IPv4 e solo indirizzi privati (10/8, 172.16/12, 192.168/16): l'autorità locale che firma il certificato HTTPS di
// Argo ha vincoli sui nomi e non può emettere certificati per altri indirizzi, quindi un IP pubblico romperebbe l'HTTPS.

const IFACE_RE = /^[a-z][a-z0-9._-]{0,14}$/;

/** "192.168.1.5" → numero a 32 bit, oppure null se non è un IPv4 scritto in modo canonico. */
export function parseIPv4(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  let n = 0;
  for (let i = 1; i <= 4; i++) {
    const part = m[i];
    if ((part.length > 1 && part[0] === '0') || Number(part) > 255) return null; // niente zeri iniziali (ambigui: ottale)
    n = n * 256 + Number(part);
  }
  return n;
}

export const formatIPv4 = (n) => [24, 16, 8, 0].map((sh) => Math.floor(n / 2 ** sh) % 256).join('.');

export const isPrivateIPv4 = (n) =>
  (n >= 0x0a000000 && n <= 0x0affffff) || (n >= 0xac100000 && n <= 0xac1fffff) || (n >= 0xc0a80000 && n <= 0xc0a8ffff);

const maskOf = (prefix) => (prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);

/**
 * Convalida una richiesta di cambio rete. `ifaces` (facoltativo) è l'elenco dei nomi di scheda esistenti.
 * Restituisce il valore ripulito: { iface, mode: 'dhcp' } oppure { iface, mode: 'static', address, prefix, gateway, dns[] }.
 * Lancia Error con messaggio in italiano (tradotto in lib/errors-i18n.js).
 */
export function validateNetwork(input, ifaces) {
  const b = input && typeof input === 'object' ? input : {};
  if (typeof b.iface !== 'string' || !IFACE_RE.test(b.iface) || (ifaces && !ifaces.includes(b.iface))) throw new Error('Scheda di rete non valida');
  if (b.mode === 'dhcp') return { iface: b.iface, mode: 'dhcp' };
  if (b.mode !== 'static') throw new Error('Modalità di rete non valida');

  const addr = parseIPv4(b.address);
  if (addr === null || !isPrivateIPv4(addr)) throw new Error('Indirizzo IP non valido: usa un indirizzo privato (10.x.x.x, 172.16–31.x.x o 192.168.x.x)');
  const prefix = Number(b.prefix);
  if (!Number.isInteger(prefix) || prefix < 8 || prefix > 30) throw new Error('Lunghezza della maschera non valida (da 8 a 30)');
  const mask = maskOf(prefix);
  const network = (addr & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  if (addr === network || addr === broadcast) throw new Error('L\'indirizzo coincide con quello di rete o di broadcast');

  const gw = parseIPv4(b.gateway);
  if (gw === null || gw === addr || ((gw & mask) >>> 0) !== network || gw === network || gw === broadcast) {
    throw new Error('Gateway non valido: deve stare nella stessa rete e non coincidere con l\'indirizzo');
  }

  const rawDns = b.dns === undefined || b.dns === null || b.dns === '' ? [] : b.dns;
  if (!Array.isArray(rawDns) || rawDns.length > 3) throw new Error('Server DNS non validi (al massimo 3 indirizzi IPv4)');
  const dns = [];
  for (const d of rawDns) {
    const n = parseIPv4(d);
    if (n === null || n === 0 || n >= 0xe0000000 || (n >>> 24) === 127) throw new Error('Server DNS non validi (al massimo 3 indirizzi IPv4)');
    if (!dns.includes(d)) dns.push(d);
  }
  return { iface: b.iface, mode: 'static', address: formatIPv4(addr), prefix, gateway: formatIPv4(gw), dns };
}
