// CPU e memoria di Argo nella barra in alto (solo amministratore), aggiornate ogni 5 secondi quando la pagina è visibile.
import { t } from './i18n.js';
import { api, el, $, isAdmin } from './state.js';

const EVERY_MS = 5000;
const gb = (bytes) => (bytes / 1024 ** 3).toFixed(1);
const level = (pct) => (pct >= 90 ? 'high' : pct >= 70 ? 'mid' : '');

export function initUsage() {
  const spot = $('#usage');
  if (!spot || !isAdmin()) return;
  const cpu = el('span');
  const ram = el('span');
  const tick = async () => {
    if (document.hidden) return;
    let u;
    try { u = await api('GET', '/api/admin/usage'); } catch { return; }
    if (!spot.children.length) spot.append(cpu, ram);
    const mem = Math.round((u.memUsed / u.memTotal) * 100);
    cpu.textContent = u.cpu === null ? 'CPU …' : `CPU ${u.cpu}%`;
    cpu.className = level(u.cpu ?? 0);
    ram.textContent = `RAM ${gb(u.memUsed)}/${gb(u.memTotal)} GB`;
    ram.className = level(mem);
    spot.title = t('usage.title', { cores: u.cores, mem });
  };
  setInterval(tick, EVERY_MS);
  document.addEventListener('visibilitychange', tick);
  tick();
}
