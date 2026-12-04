// Argo — aiuto di argo-usb (gira come root dentro argo-usb; non è un comando da lanciare a mano).
//
//   plan <file-richiesta>     convalida la richiesta dell'app contro i dischi che il sistema vede adesso e stampa righe
//                             CHIAVE=valore (mai interpretate come codice): cosa montare/smontare, dove e con quali opzioni
//   list                      elenco leggibile dei dischi USB e di dove sono montati
//   status                    scrive $ST_FILE (usb-status.json) dalle variabili d'ambiente ST_*
//
// Le regole sono quelle di lib/usbdisks.js (le stesse del server): solo partizioni di dischi USB con un file system noto,
// mai il disco di sistema; lo smontaggio solo di ciò che Argo ha montato in /mnt/usb-…; il nome del disco si sceglie tra
// quelli visti da lsblk, mai da un percorso scritto nella richiesta.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MOUNT_PREFIX, listUsb, mountOptions, mountPoint, mountType, validateUsb } from '../lib/usbdisks.js';

const fail = (msg) => { process.stderr.write(`${msg}\n`); process.exit(1); };

/** Legge la richiesta senza seguire collegamenti simbolici (la cartella è dell'app: root non deve leggere altro) e con un limite. */
export function readRequest(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const buf = Buffer.alloc(4097);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (n > 4096) throw new Error('richiesta non valida');
    return buf.toString('utf8', 0, n);
  } catch (err) {
    throw err.message === 'richiesta non valida' ? err : new Error('richiesta illeggibile');
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Richiesta dell'app + dischi attuali → campi sicuri. `taken` = cartelle /mnt/usb-… già esistenti. */
export function planRequest(text, parts, { uid = 0, gid = 0, taken = [] } = {}) {
  let req;
  try { req = JSON.parse(text); } catch { throw new Error('richiesta illeggibile'); }
  if (!req || typeof req !== 'object') throw new Error('richiesta non valida');
  const { action, part } = validateUsb(req, parts);
  const out = { ACTION: action, DEVICE: part.name, DEVPATH: part.path };
  if (action === 'mount') {
    Object.assign(out, {
      FSTYPE: part.fstype,
      TYPE: mountType(part.fstype),
      OPTIONS: mountOptions(part.fstype, uid, gid),
      MOUNTPOINT: mountPoint(part, [...taken, ...parts.map((p) => p.mountpoint).filter(Boolean)]),
    });
  } else {
    out.MOUNTPOINT = part.mountpoint;
  }
  return out;
}

/** Cartelle già presenti in /mnt con il prefisso di Argo (anche vuote o rimaste da un montaggio interrotto). */
export function existingMountDirs(dir = path.dirname(MOUNT_PREFIX)) {
  try {
    return fs.readdirSync(dir).map((n) => path.join(dir, n)).filter((p) => p.startsWith(MOUNT_PREFIX));
  } catch { return []; }
}

const size = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

function statusJson(e) {
  const st = {
    last: e.ST_ACTION ? {
      action: e.ST_ACTION, device: e.ST_DEVICE || null, ok: e.ST_OK === '1', at: e.ST_AT,
      mountpoint: e.ST_MOUNTPOINT || null, error: e.ST_ERROR || null,
    } : null,
  };
  fs.writeFileSync(`${e.ST_FILE}.tmp`, JSON.stringify(st), { mode: 0o644 });
  fs.chmodSync(`${e.ST_FILE}.tmp`, 0o644); // lo legge l'app (senza privilegi): il umask di root lo toglierebbe
  fs.renameSync(`${e.ST_FILE}.tmp`, e.ST_FILE);
}

function main() {
  const [cmd, ...a] = process.argv.slice(2);
  try {
    if (cmd === 'plan') {
      const out = planRequest(readRequest(a[0]), listUsb(), {
        uid: Number(process.env.ARGO_USB_UID) || 0, gid: Number(process.env.ARGO_USB_GID) || 0, taken: existingMountDirs(),
      });
      for (const [k, v] of Object.entries(out)) process.stdout.write(`${k}=${v}\n`);
    } else if (cmd === 'list') {
      const parts = listUsb();
      if (!parts.length) process.stdout.write('Nessun disco USB con un file system noto.\n');
      for (const p of parts) {
        const name = [p.label, p.model].filter(Boolean).join(' · ') || '—';
        process.stdout.write(`${p.name.padEnd(10)} ${size(p.size).padStart(9)}  ${p.fstype.padEnd(6)} ${name}   ${p.mountpoint ? `montato in ${p.mountpoint}` : 'non montato'}\n`);
      }
    } else if (cmd === 'status') {
      statusJson(process.env);
    } else {
      fail('uso: plan|list|status');
    }
  } catch (err) {
    fail(err.message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
