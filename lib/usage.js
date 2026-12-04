// Consumo di CPU e memoria di tutto ciò che fa girare Argo. In un contenitore (LXC o simili) si leggono i contatori del
// contenitore (cgroup v2), che comprendono server, go2rtc, ffmpeg e riconoscimento; altrove quelli dell'intera macchina.
import fs from 'node:fs';
import os from 'node:os';

const CG = '/sys/fs/cgroup';
const read = (file) => { try { return fs.readFileSync(`${CG}/${file}`, 'utf8'); } catch { return null; } };
const field = (text, name) => Number(new RegExp(`^${name} (\\d+)`, 'm').exec(text || '')?.[1] ?? NaN);

/** CPU consumata finora, con il riferimento per calcolare la percentuale. */
function cpuSample() {
  const usec = field(read('cpu.stat'), 'usage_usec');
  if (Number.isFinite(usec)) return { busy: usec, total: Number(process.hrtime.bigint() / 1000n) * os.availableParallelism(), container: true };
  let busy = 0, total = 0;
  for (const { times: t } of os.cpus()) {
    busy += t.user + t.nice + t.sys + t.irq;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { busy, total, container: false };
}

function memory() {
  const total = os.totalmem();
  const current = Number(read('memory.current'));
  if (!(current > 0)) return { used: total - os.freemem(), total };
  // La cache dei file che il sistema può liberare subito non conta come memoria occupata.
  const cache = field(read('memory.stat'), 'inactive_file') || 0;
  const max = Number(read('memory.max'));
  return { used: Math.max(0, current - cache), total: max > 0 && max < total ? max : total };
}

let last = cpuSample();
let percent = null;

/** { cpu: 0..100 (media dall'ultima lettura) o null, cores, memUsed, memTotal, container } */
export function usage() {
  const now = cpuSample();
  const cores = os.availableParallelism();
  const span = now.total - last.total;
  // Letture troppo ravvicinate (mezzo secondo): si tiene il valore di prima.
  if (span >= (now.container ? 500_000 * cores : 1)) {
    percent = Math.max(0, Math.min(100, Math.round(((now.busy - last.busy) / span) * 100)));
    last = now;
  }
  const m = memory();
  return { cpu: percent, cores, memUsed: m.used, memTotal: m.total, container: now.container };
}
