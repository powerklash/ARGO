// Indirizzo di riserva (Wi-Fi) per le telecamere che hanno anche la rete cablata (es. Reolink E1):
// `params.host` è l'indirizzo principale (cavo), `params.host2` quello di riserva. Si usa sempre
// il principale finché risponde; se non risponde si passa al secondario, e si torna al principale
// appena è di nuovo raggiungibile. La scelta vale solo in memoria: il file delle telecamere non cambia.

import net from 'node:net';

const active = new Map(); // id telecamera -> indirizzo in uso

/** Porta su cui verificare che la telecamera risponda. */
export function probePort(cam) {
  const p = cam.params || {};
  if (p.port) return Number(p.port);
  if (cam.brand === 'onvif') return 80;
  if (cam.brand === 'reolink' && p.protocol === 'flv') return 80;
  return 554;
}

/** Indirizzo da usare ora per la telecamera. */
export function hostOf(cam) {
  const p = cam?.params;
  if (!p) return undefined;
  if (!p.host2 || cam.id == null) return p.host;
  const h = active.get(cam.id);
  return h === p.host || h === p.host2 ? h : p.host;
}

/** Copia dei parametri con l'indirizzo in uso al posto di `host`. */
export const effectiveParams = (cam) => (cam.params?.host2 ? { ...cam.params, host: hostOf(cam) } : cam.params);

export function tcpProbe(host, port, ms = 1500) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(ms, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

/** Sceglie l'indirizzo: principale se risponde, altrimenti il secondario se risponde, altrimenti resta com'è. Dice se è cambiato. */
export async function check(cam, probe = tcpProbe) {
  const p = cam.params || {};
  if (!p.host2 || cam.id == null) return false;
  const before = hostOf(cam);
  const port = probePort(cam);
  let next = before;
  if (await probe(p.host, port)) next = p.host;
  else if (await probe(p.host2, port)) next = p.host2;
  if (next === before) return false;
  active.set(cam.id, next);
  return true;
}

export function forget(camId) { active.delete(camId); }

/** Controlla tutte le telecamere con indirizzo di riserva; chiama `onChange(cam)` per ogni cambio. */
export async function checkAll(cams, onChange, probe = tcpProbe) {
  const changed = [];
  await Promise.all(cams.filter((c) => c.params?.host2).map(async (c) => { if (await check(c, probe)) changed.push(c); }));
  if (changed.length) onChange?.(changed);
  return changed;
}

/** Controllo periodico. Restituisce la funzione che lo ferma. */
export function monitor(getCameras, onChange, { everyMs = 30_000, probe = tcpProbe } = {}) {
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await checkAll(getCameras(), onChange, probe); } catch { /* al prossimo giro */ } finally { busy = false; }
  }, everyMs);
  t.unref?.();
  return () => clearInterval(t);
}
