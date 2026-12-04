// Dischi USB (chiavette, dischi esterni) collegati al computer che Argo può montare per la copia di sicurezza e l'archivio.
// L'elenco si legge con lsblk. Le regole stanno qui perché le usano sia il server (che mostra i dischi) sia l'helper di root
// deploy/argo-usb (che le riapplica prima di montare o smontare): chi scrive la richiesta non è fidato.
//
// Si propongono solo partizioni di dischi USB (o rimovibili), con un file system noto, che non siano il disco di sistema.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { cleanEnv } from './child-env.js';

export const FS_OK = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'exfat', 'ntfs', 'ntfs3', 'vfat']);
export const MOUNT_PREFIX = '/mnt/usb-';
export const OURS_RE = /^\/mnt\/usb-[A-Za-z0-9._-]+$/; // cartelle create da Argo (mai altre)
export const DEVICE_RE = /^[a-z][a-z0-9]{1,15}$/; // sdb1, nvme1n1p1, mmcblk0p1…

const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true';
const COLUMNS = 'NAME,PATH,TYPE,SIZE,FSTYPE,LABEL,UUID,MODEL,TRAN,RM,HOTPLUG';

/** Risposta di `lsblk -J -b` (con MOUNTPOINTS o, nelle versioni vecchie, MOUNTPOINT) → partizioni montabili. */
export function parseLsblk(json) {
  const out = [];
  const visit = (node, disk) => {
    const d = node.type === 'disk' ? node : disk;
    const kids = Array.isArray(node.children) ? node.children : [];
    const removable = !!d && (d.tran === 'usb' || (truthy(d.rm) && truthy(d.hotplug)));
    const isPart = node.type === 'part' || (node.type === 'disk' && kids.length === 0); // disco senza partizioni: il file system è sul disco
    if (isPart && removable && FS_OK.has(String(node.fstype || '').toLowerCase())) {
      const points = (Array.isArray(node.mountpoints) ? node.mountpoints : [node.mountpoint]).filter(Boolean);
      const system = points.some((p) => p === '/' || p === '/boot' || p.startsWith('/boot/') || p === '/usr' || p === '/var');
      if (!system && DEVICE_RE.test(String(node.name || ''))) {
        const mountpoint = points[0] || null;
        out.push({
          name: node.name,
          path: `/dev/${node.name}`,
          size: Number(node.size) || 0,
          fstype: String(node.fstype).toLowerCase(),
          label: node.label || '',
          uuid: node.uuid || '',
          model: String(d?.model || '').trim(),
          mountpoint,
          ours: !!mountpoint && OURS_RE.test(mountpoint), // montato da Argo: si può smontare da qui
        });
      }
    }
    for (const k of kids) visit(k, d);
  };
  for (const n of Array.isArray(json?.blockdevices) ? json.blockdevices : []) visit(n, null);
  return out;
}

/** Esegue lsblk (senza privilegi basta) e restituisce il JSON; `null` se non c'è o non risponde. */
export function readLsblk() {
  if (process.env.ARGO_LSBLK_JSON) { // solo per le prove: un elenco finto al posto di lsblk
    try { return JSON.parse(fs.readFileSync(process.env.ARGO_LSBLK_JSON, 'utf8')); } catch { return null; }
  }
  for (const cols of [`${COLUMNS},MOUNTPOINTS`, `${COLUMNS},MOUNTPOINT`]) {
    const r = spawnSync('lsblk', ['-J', '-b', '-o', cols], { encoding: 'utf8', timeout: 5000, env: cleanEnv({ LC_ALL: 'C' }) });
    if (r.status === 0 && r.stdout) { try { return JSON.parse(r.stdout); } catch { /* si prova l'altra forma */ } }
  }
  return null;
}

export const listUsb = (json = readLsblk()) => (json ? parseLsblk(json) : []);

/** Cartella di montaggio: /mnt/usb-<etichetta> (solo lettere, numeri, punto, trattini), mai uguale a una già usata. */
export function mountPoint(part, taken = []) {
  const base = String(part.label || part.uuid || part.name).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[._-]+/, '').slice(0, 24) || part.name;
  let mp = `${MOUNT_PREFIX}${base}`;
  for (let n = 2; taken.includes(mp); n++) mp = `${MOUNT_PREFIX}${base}-${n}`;
  return mp;
}

/** Il disco si monta senza permessi speciali né programmi; per i file system senza proprietari, con l'utente dell'app. */
export function mountOptions(fstype, uid, gid) {
  const base = 'nosuid,nodev,noexec,noatime';
  return ['vfat', 'exfat', 'ntfs', 'ntfs3'].includes(fstype) ? `${base},uid=${Number(uid) || 0},gid=${Number(gid) || 0},umask=007` : base;
}
export const mountType = (fstype) => (fstype === 'ntfs' ? 'ntfs3' : fstype); // driver del kernel

/** Convalida una richiesta { action: 'mount' | 'umount', device } contro l'elenco attuale. Restituisce { action, part }. */
export function validateUsb(input, parts) {
  const b = input && typeof input === 'object' ? input : {};
  if (b.action !== 'mount' && b.action !== 'umount') throw new Error('azione sconosciuta');
  if (typeof b.device !== 'string' || !DEVICE_RE.test(b.device)) throw new Error('Disco USB non trovato');
  const part = parts.find((p) => p.name === b.device);
  if (!part) throw new Error('Disco USB non trovato');
  if (b.action === 'mount' && part.mountpoint) throw new Error('Il disco è già montato');
  if (b.action === 'umount' && !part.ours) throw new Error('Il disco non è stato montato da Argo');
  return { action: b.action, part };
}
