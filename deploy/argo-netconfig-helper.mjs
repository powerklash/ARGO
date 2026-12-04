// Argo — aiuto di argo-netconfig (gira come root dentro argo-netconfig; non è un comando da lanciare a mano).
//
//   request <file-richiesta>            convalida la richiesta dell'app e stampa righe CHIAVE=valore (mai interpretate come codice)
//   check-ifupdown <file> <iface>        errore se la scheda usa opzioni (ponti, VLAN, up/down…) che non si sanno riscrivere
//   render-ifupdown <prec> <iface> ...   testo di /etc/network/interfaces con la scheda indicata riscritta (le altre restano)
//   render-networkd <iface> ...          testo del file .network di systemd-networkd
//   env-ip <file> <nuovo> <vecchio>...   aggiorna WEBRTC_CANDIDATES: gli indirizzi vecchi diventano quello nuovo
//   status                               scrive $ST_FILE (network-status.json) dalle variabili d'ambiente ST_*
//
// Le regole di convalida sono quelle di lib/netconfig.js (le stesse del server): destinazione solo IPv4 privati.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateNetwork, parseIPv4 } from '../lib/netconfig.js';

const fail = (msg) => { process.stderr.write(`${msg}\n`); process.exit(1); };

/** Richiesta dell'app → campi sicuri. `ifaces` = schede che esistono sul sistema. */
export function parseRequest(text, ifaces) {
  let req;
  try { req = JSON.parse(text); } catch { throw new Error('richiesta illeggibile'); }
  if (!req || typeof req !== 'object') throw new Error('richiesta non valida');
  if (req.action === 'confirm' || req.action === 'revert') return { ACTION: req.action };
  if (req.action !== 'apply') throw new Error('azione sconosciuta');
  const v = validateNetwork(req, ifaces);
  const out = { ACTION: 'apply', IFACE: v.iface, MODE: v.mode };
  if (v.mode === 'static') Object.assign(out, { ADDRESS: v.address, PREFIX: String(v.prefix), GATEWAY: v.gateway, DNS: v.dns.join(' ') });
  return out;
}

const MARK = '# Gestito da Argo (argo-netconfig): modificalo dalle Impostazioni di Argo o con argo-netconfig';

const IFUPDOWN_OK = new Set(['address', 'netmask', 'gateway', 'broadcast', 'network', 'dns-nameservers', 'dns-search', 'dns-domain']);

/**
 * Prima di riscrivere la scheda: se la sua configurazione usa qualcosa che qui non sappiamo riprodurre (ponti, VLAN, bond,
 * Wi-Fi, comandi up/down, scheda "manual"…) non si tocca, perché riscriverla toglierebbe quelle opzioni e la rete si romperebbe.
 */
export function checkIfupdown(prev, iface) {
  const lines = String(prev || '').split('\n');
  const bad = () => new Error('La scheda ha una configurazione che Argo non gestisce: cambiala a mano in /etc/network/interfaces');
  if (iface.includes('.')) throw bad(); // VLAN (eth0.10)
  let inStanza = false, found = false;
  for (const line of lines) {
    const t = line.trim();
    if (t === '' || t.startsWith('#')) continue;
    const m = /^(auto|allow-[\w-]+|iface|mapping|source|source-directory|no-auto-down|no-scripts)\b\s*(\S+)?\s*(\S+)?\s*(\S+)?/.exec(t);
    if (m) {
      const kind = m[1];
      if (kind === 'iface') {
        inStanza = m[2] === iface && m[3] === 'inet';
        if (inStanza) { found = true; if (m[4] !== 'dhcp' && m[4] !== 'static') throw bad(); }
      } else {
        inStanza = false;
      }
      continue;
    }
    const key = t.split(/\s+/)[0];
    if (/^bridge[_-]ports$/.test(key) && new RegExp(`(^|\\s)${iface.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(t.replace(/^\S+\s+/, ''))) throw bad(); // è membro di un ponte
    if (inStanza && !IFUPDOWN_OK.has(key)) throw bad();
  }
  if (!found) throw new Error('La scheda ha una configurazione che Argo non gestisce: cambiala a mano in /etc/network/interfaces');
}

/** Riscrive la scheda `iface` in un file /etc/network/interfaces; le altre schede e il loopback restano come sono. */
export function renderIfupdown(prev, iface, p) {
  const lines = String(prev || '').split('\n');
  const kept = [];
  let skipping = false;
  for (const line of lines) {
    const m = /^\s*(auto|allow-hotplug|iface|mapping)\s+(\S+)(?:\s+(\S+))?/.exec(line);
    if (m) {
      // si toglie ciò che riguarda questa scheda in IPv4; l'eventuale "inet6" resta
      skipping = m[2] === iface && !(m[1] === 'iface' && m[3] === 'inet6');
      if (m[1] === 'auto' || m[1] === 'allow-hotplug') skipping = m[2] === iface;
    } else if (/^\S/.test(line) && !/^\s*(#|$)/.test(line)) {
      skipping = false; // altra direttiva (source…, ecc.)
    }
    if (!skipping && line !== MARK) kept.push(line);
  }
  while (kept.length && kept[kept.length - 1].trim() === '') kept.pop();
  const block = [MARK, `allow-hotplug ${iface}`];
  if (p.mode === 'dhcp') {
    block.push(`iface ${iface} inet dhcp`);
  } else {
    block.push(`iface ${iface} inet static`, `    address ${p.address}/${p.prefix}`, `    gateway ${p.gateway}`);
    if (p.dns?.length) block.push(`    dns-nameservers ${p.dns.join(' ')}`);
  }
  return `${kept.join('\n')}\n\n${block.join('\n')}\n`;
}

/** File .network di systemd-networkd (il prefisso 10- lo fa vincere su quelli dell'installazione). */
export function renderNetworkd(iface, p) {
  const out = [MARK.replace(/^#/, '#'), '[Match]', `Name=${iface}`, '', '[Network]'];
  if (p.mode === 'dhcp') {
    out.push('DHCP=ipv4');
  } else {
    out.push(`Address=${p.address}/${p.prefix}`, `Gateway=${p.gateway}`);
    for (const d of p.dns || []) out.push(`DNS=${d}`);
  }
  return `${out.join('\n')}\n`;
}

/** WEBRTC_CANDIDATES: gli indirizzi vecchi diventano `nuovo`; le altre voci (altri indirizzi, porte diverse) restano. */
export function updateEnvText(text, newIp, oldIps) {
  const olds = new Set(oldIps.filter(Boolean));
  return String(text).split('\n').map((line) => {
    const m = /^(WEBRTC_CANDIDATES=)(.*)$/.exec(line);
    if (!m) return line;
    const items = m[2].split(',').map((s) => s.trim()).filter(Boolean).map((item) => {
      const mm = /^(\d{1,3}(?:\.\d{1,3}){3})(:\d+)?$/.exec(item);
      return mm && olds.has(mm[1]) ? `${newIp}${mm[2] || ''}` : item;
    });
    if (!items.some((i) => i.startsWith(`${newIp}:`) || i === newIp)) items.unshift(`${newIp}:8555`);
    return `${m[1]}${[...new Set(items)].join(',')}`;
  }).join('\n');
}

function statusJson(e) {
  const file = e.ST_FILE;
  const st = {
    backend: e.ST_BACKEND || null,
    iface: e.ST_IFACE || null,
    mode: e.ST_MODE || null, // dhcp | static | null (non noto)
    pending: e.ST_PENDING_DEADLINE ? { deadline: Number(e.ST_PENDING_DEADLINE), iface: e.ST_IFACE || null, mode: e.ST_PENDING_MODE || null, address: e.ST_PENDING_ADDRESS || null } : null,
    last: e.ST_LAST_ACTION ? { action: e.ST_LAST_ACTION, ok: e.ST_LAST_OK === '1', at: e.ST_AT, error: e.ST_LAST_ERROR || null } : null,
  };
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(st), { mode: 0o644 });
  fs.renameSync(`${file}.tmp`, file);
}

function main() {
  const [cmd, ...a] = process.argv.slice(2);
  try {
    if (cmd === 'request') {
      const ifaces = (process.env.ARGO_SYS_NET_LIST || '').split(',').filter(Boolean);
      const out = parseRequest(fs.readFileSync(a[0], 'utf8'), ifaces.length ? ifaces : undefined);
      for (const [k, v] of Object.entries(out)) process.stdout.write(`${k}=${v}\n`);
    } else if (cmd === 'check-ifupdown') {
      checkIfupdown(fs.existsSync(a[0]) ? fs.readFileSync(a[0], 'utf8') : '', a[1]);
    } else if (cmd === 'render-ifupdown') {
      const [prevFile, iface, mode, address, prefix, gateway, ...dns] = a;
      const p = mode === 'dhcp' ? { mode } : { mode, address, prefix, gateway, dns };
      process.stdout.write(renderIfupdown(fs.existsSync(prevFile) ? fs.readFileSync(prevFile, 'utf8') : '', iface, p));
    } else if (cmd === 'render-networkd') {
      const [iface, mode, address, prefix, gateway, ...dns] = a;
      process.stdout.write(renderNetworkd(iface, mode === 'dhcp' ? { mode } : { mode, address, prefix, gateway, dns }));
    } else if (cmd === 'env-ip') {
      const [file, newIp, ...olds] = a;
      if (parseIPv4(newIp) === null) fail('indirizzo non valido');
      const cur = fs.readFileSync(file, 'utf8');
      const next = updateEnvText(cur, newIp, olds);
      if (next !== cur) { fs.writeFileSync(`${file}.tmp`, next, { mode: fs.statSync(file).mode & 0o777 }); fs.renameSync(`${file}.tmp`, file); }
    } else if (cmd === 'status') {
      statusJson(process.env);
    } else {
      fail('uso: request|render-ifupdown|render-networkd|env-ip|status');
    }
  } catch (err) {
    fail(err.message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
